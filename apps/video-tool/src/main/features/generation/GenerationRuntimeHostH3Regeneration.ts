import {
  canonicalJson, createAcceptedGenerationRun, createGenerationRunEvent, immutableJsonSnapshot,
  GenerationOwnerError, generationOwnerIdentity,
  type GenerationRun, type JsonObject, type NodeRunCursor, type StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { createHash } from 'node:crypto'
import { decodeVideoProviderTaskRoutingSnapshot } from './video/VideoProviderTaskRoutingSnapshot'
import type { CanvasAssetAdoptionDependencies } from './GenerationRuntimeHostAssetAdoption'

/** Main-only accepted receipt. No renderer API accepts providerTaskId or routing snapshots. */
export type RegisterAcceptedH3RegenerationInput = Readonly<{
  sourceRunId: string
  commandId: string
  providerTaskId: string
  providerConnectionId: string
  modelConfigId: string
  upstreamModel: 'MiniMax-H3'
  method: 'source_task' | 'base_video'
  watermark: boolean
}>

export const registerAcceptedH3Regeneration = async (
  input: RegisterAcceptedH3RegenerationInput,
  dependencies: CanvasAssetAdoptionDependencies,
): Promise<GenerationRun> => {
  dependencies.assertAccepting()
  for (const [key,value] of Object.entries(input)) {
    if(key==='watermark'){if(typeof value!=='boolean')throw new Error('Invalid watermark.');continue}
    if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\r\n\0]/u.test(value))
      throw new Error('Regeneration receipt identity is invalid.')
  }
  if(!/^[A-Za-z0-9._:-]{1,256}$/u.test(input.providerTaskId)||input.upstreamModel!=='MiniMax-H3'||!['source_task','base_video'].includes(input.method))throw new Error('Invalid regeneration receipt.')
  const workflowId = await dependencies.store.findWorkflowId(input.sourceRunId)
  if (!workflowId) throw new Error('The captured Canvas H3 original is unavailable.')
  const workflow = await dependencies.getWorkflow(workflowId)
  if (workflow.id !== workflowId) throw new GenerationOwnerError('The Canvas workflow identity differs.')
  const workspaceItemId = dependencies.resolveCanvasWorkspaceItemId
    ? await dependencies.resolveCanvasWorkspaceItemId(workflow.projectId)
    : workflow.projectId
  if (workspaceItemId === undefined) throw new GenerationOwnerError('The Canvas task owner is unavailable.')
  generationOwnerIdentity(workspaceItemId, 'workspaceItemId')
  const result = await dependencies.store.transact(workflowId, async uow => {
    const source = await uow.getRun(input.sourceRunId)
    if (!source || source.mediaKind !== 'video' || source.status !== 'succeeded' ||
        source.configurationSnapshot.resolution !== '768p' || !source.providerBinding ||
        source.providerBinding.provider !== 'minimax' || source.providerBinding.accountScope !== input.providerConnectionId ||
        source.configurationSnapshot.modelConfigId !== input.modelConfigId ||
        source.configurationSnapshot.modelId !== input.upstreamModel ||
        !['text_only','first_frame','last_frame','first_last_frame','reference'].includes(String(source.configurationSnapshot.generationMode)) ||
        (source.owner !== undefined && (source.owner.kind !== 'canvas' || source.owner.workspaceItemId !== workspaceItemId ||
        source.owner.workflowId !== workflow.id || source.owner.nodeId !== source.nodeId)) || !workflow.nodes.some(n => n.id === source.nodeId && n.type === 'video_generation'))
      throw new Error('The original successful Canvas H3 original binding is unavailable.')
    const routeJson = await uow.getProviderTaskRoutingSnapshot(source.id)
    const route = decodeVideoProviderTaskRoutingSnapshot(routeJson)
    if (route.provider !== 'minimax' || route.adapterId !== 'minimax.h3' || route.contract !== 'minimax.h3.v1' ||
        route.providerConnectionId !== input.providerConnectionId || route.modelConfigId !== input.modelConfigId ||
        route.upstreamModel !== input.upstreamModel || route.providerProfileId !== source.configurationSnapshot.providerId)
      throw new Error('The original Canvas H3 original contract differs.')
    const command: StartGenerationCommand = {
      type: 'start_generation', commandId: input.commandId, workflowId: source.workflowId, nodeId: source.nodeId,
      mediaKind: 'video', owner: source.owner ?? {kind: 'canvas', workspaceItemId, workflowId: source.workflowId, nodeId: source.nodeId}, inputSnapshot: source.inputSnapshot,
      configurationSnapshot: immutableJsonSnapshot({...source.configurationSnapshot, resolution:'2k',watermark:input.watermark, providerRegenerationSourceRunId: source.id,providerRegenerationMethod:input.method}),
      ...(source.graphSnapshot ? {graphSnapshot: source.graphSnapshot} : {}),
      submittedBy: 'user', expectedNodeRevision: source.expectedNodeRevision,
    }
    let cursor: NodeRunCursor | undefined, maximum = -1
    const cursors = new Set<string>()
    do {
      const page = await uow.listNodeRuns(source.workflowId, source.nodeId, cursor)
      for (const run of page.items) maximum = Math.max(maximum, run.submissionSequence)
      cursor = page.nextCursor
      if (cursor) {
        const key = canonicalJson(cursor)
        if (cursors.has(key)) throw new Error('Canvas history cursor repeated.')
        cursors.add(key)
      }
    } while (cursor)
    const fingerprint = createHash('sha256').update(canonicalJson({command, providerTaskId: input.providerTaskId})).digest('hex')
    const candidate = {...createAcceptedGenerationRun(command, maximum + 1, dependencies), commandFingerprint: fingerprint}
    const claimed = await uow.claimCommand({commandId: input.commandId, fingerprint, runId: candidate.id, claimedAt: candidate.acceptedAt})
    if (claimed.kind === 'conflict') throw claimed.error
    if (claimed.kind === 'replay') {
      const existing = await uow.getRun(claimed.runId)
      if (!existing || existing.providerBinding?.providerTaskId !== input.providerTaskId ||
          existing.configurationSnapshot.providerRegenerationSourceRunId !== source.id)
        throw new Error('The regeneration receipt conflicts with persisted history.')
      return existing
    }
    const binding = {provider: 'minimax', accountScope: input.providerConnectionId, providerTaskId: input.providerTaskId, boundAt: dependencies.clock.now()}
    if (await uow.findByProviderBinding(binding)) throw new Error('The final provider task already belongs to another invocation.')
    await uow.insertRun(candidate)
    const event = (run: GenerationRun, type: Parameters<typeof createGenerationRunEvent>[0]['type'], payload: JsonObject) =>
      createGenerationRunEvent({workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type, revision: run.revision, payload}, dependencies)
    const events = [event(candidate, 'command.claimed', {commandId: input.commandId}),
      event(candidate, 'run.accepted', {mediaKind: 'video', submittedBy: 'user', providerRegenerationSourceRunId: source.id})]
    let current: GenerationRun = candidate
    for (const status of ['preparing', 'prepared', 'submitting'] as const) {
      current = await uow.transitionRun(current.id, current.revision, {type: 'advance', status, at: dependencies.clock.now()})
      events.push(event(current, 'run.status_changed', {status}))
    }
    current = await uow.transitionRun(current.id, current.revision, {type: 'bind_provider', binding, at: binding.boundAt})
    await uow.putProviderTaskRoutingSnapshot(current.id, routeJson!)
    events.push(event(current, 'provider.bound', {provider: binding.provider, accountScope: binding.accountScope, providerTaskId: binding.providerTaskId}))
    current = await uow.transitionRun(current.id, current.revision, {type: 'advance', status: 'queued', at: dependencies.clock.now()})
    events.push(event(current, 'run.status_changed', {status: 'queued'}))
    await uow.appendEvents(events)
    return current
  })
  dependencies.notifyRunUpdated(result)
  return result
}
