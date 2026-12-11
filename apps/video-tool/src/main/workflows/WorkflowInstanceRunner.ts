import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type CanvasCommandEnvelope, type CanvasCommandResult, type WorkflowDocument } from '@hoodmagic/video-core'
import type { WorkflowInstance, WorkflowInstanceRun, WorkflowInstanceStart, WorkflowInstanceView } from '../../shared/ipc/workflowInstance'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { CanvasAvFilm, CanvasLocalMediaIdentity, CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import { materializeAvSequence } from './CanvasAvOutput'
import { avReceipt, checkedAvChild, freezeAvEntry, locateAvEntry, type AvEntry, type AvJournal, type AvLineage, type AvStartRequest } from './CanvasAvRunJournal'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { avPlanClipId, checkAvTemplateRoutes, instanceAvPlan, preflightAvTemplate } from './SequenceAvTemplate'
import { canvasFilmName, freezeAvRender } from './CanvasAvOutput'
import type { CanvasLocalMediaService } from './CanvasLocalMediaService'

const actor = 'workflow-instance:human'
const defaultRenderSpec = { width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } } as const
const outputSequence = (document: WorkflowDocument, instance: WorkflowInstance) => {
  const node = document.nodes.find(node => node.id === instance.outputNodeId)
  if (document.projectId === instance.workspaceItemId && node?.type === 'edit_sequence' && !node.data.editProjectId && node.data.sequence.id === instance.sequenceId)
    return node.data.sequence
}
const outputSpec = (document: WorkflowDocument, instance: WorkflowInstance) => {
  if (!instance.renderNodeId) return defaultRenderSpec
  const renderer = document.nodes.find(node => node.id === instance.renderNodeId)
  if (renderer?.type !== 'local_media_recipe' || renderer.data.recipe.kind !== 'render_sequence' ||
      !document.edges.some(edge => edge.sourceNodeId === instance.outputNodeId && edge.sourceHandle === 'sequence' &&
        edge.targetNodeId === renderer.id && edge.targetHandle === 'localMedia')) return undefined
  const { width, height, frameRate } = renderer.data.recipe
  return { width, height, frameRate }
}
type FrozenRun = Omit<WorkflowInstanceRun, 'state' | 'receipt' | 'errorCode'>
type Entry = { run: FrozenRun; rejection?: string }
type Journal = { version: 1; entries: Entry[] }
type Authorize = () => Promise<void>
type Dependencies = {
  dataDirectory: string
  resolveInstance(workspaceItemId: string): Promise<WorkflowInstance | undefined>
  readWorkflow(workflowId: string): Promise<WorkflowDocument>
  assertOwner(instance: WorkflowInstance): Promise<void>
  media: Pick<CanvasLocalMediaService, 'start' | 'get'>
  applyCanvasCommand?(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
  resolveTemplateMedia?: Parameters<typeof preflightAvTemplate>[4]
  avMedia?: Pick<CanvasLocalMediaService, 'start' | 'get' | 'cancel' | 'renderPrepared' | 'resolveManagedArtifact'>
}
const knownRejection = (error: unknown) => error instanceof Error &&
  ['local_media_busy', 'graph_revision_conflict', 'sequence_revision_conflict'].includes(error.message) ? error.message : undefined

/** Durable intent precedes the only call to start. Every subsequent observation uses the same receipt. */
export class WorkflowInstanceRunner {
  private readonly directory: string
  constructor(private readonly d: Dependencies) { this.directory = join(d.dataDirectory, 'workflow-instance-runs') }

  private path(instance: WorkflowInstance) {
    return join(this.directory, createHash('sha256').update(instance.instanceId).digest('hex') + '.json')
  }
  private async journal(instance: WorkflowInstance): Promise<Journal> {
    let text: string
    try { text = await readFile(this.path(instance), 'utf8') }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: [] }; throw error }
    const journal = JSON.parse(text) as Journal
    if (journal.version !== 1 || !Array.isArray(journal.entries) || journal.entries.some(({ run }) =>
      JSON.stringify(run.instance) !== JSON.stringify(instance) || run.render.workflowId !== instance.workflowId ||
      run.render.nodeId !== instance.outputNodeId || run.render.action.kind !== 'render_sequence')) throw new Error('workflow_instance_journal_invalid')
    return journal
  }
  private authorization(instance: WorkflowInstance, authorize: Authorize): Authorize {
    return async () => { await authorize(); await this.d.assertOwner(instance); await authorize() }
  }
  private async observe(entry: Entry, authorize: Authorize): Promise<WorkflowInstanceRun> {
    if (entry.rejection) {
      await authorize()
      return { ...entry.run, state: 'failed', errorCode: entry.rejection }
    }
    const { workflowId, operationId } = entry.run.render
    const receipt = await this.d.media.get({ workflowId, operationId }, actor, authorize)
    await authorize()
    if (!receipt) return { ...entry.run, state: 'unknown', errorCode: 'workflow_instance_receipt_unknown' }
    return this.attach(entry.run, receipt)
  }
  private attach(run: FrozenRun, receipt: NonNullable<WorkflowInstanceRun['receipt']>): WorkflowInstanceRun {
    if (receipt.workflowId !== run.render.workflowId || receipt.operationId !== run.render.operationId ||
        receipt.nodeId !== run.render.nodeId || receipt.sequenceRevision !== run.render.action.expectedSequenceRevision)
      throw new Error('workflow_instance_receipt_mismatch')
    return { ...run, state: receipt.state, receipt }
  }
  async get(workspaceItemId: string, authorize: Authorize): Promise<WorkflowInstanceView | undefined> {
    await authorize()
    const instance = await this.d.resolveInstance(workspaceItemId)
    if (!instance) return undefined
    const check = this.authorization(instance, authorize)
    const document = await this.d.readWorkflow(instance.workflowId)
    const latest = (await this.journal(instance)).entries.at(-1)
    const latestRun = latest ? await this.observe(latest, check) : undefined
    await check()
    return { instance, outputAvailable: Boolean(outputSequence(document, instance) && outputSpec(document, instance)), ...(latestRun ? { latestRun } : {}) }
  }
  async getRun(workspaceItemId: string, operationId: string, authorize: Authorize): Promise<WorkflowInstanceRun | undefined> {
    await authorize()
    const instance = await this.d.resolveInstance(workspaceItemId)
    if (!instance) return undefined
    const entry = (await this.journal(instance)).entries.find(entry => entry.run.operationId === operationId)
    if (entry) return this.observe(entry, this.authorization(instance, authorize))
  }
  async start(request: WorkflowInstanceStart, authorize: Authorize): Promise<WorkflowInstanceRun> {
    await authorize()
    const instance = await this.d.resolveInstance(request.workspaceItemId)
    if (!instance) throw new Error('workflow_instance_unavailable')
    if (instance.sequenceAv) throw new Error('workflow_instance_use_named_output')
    const check = this.authorization(instance, authorize)
    const path = this.path(instance)
    return serializeJsonPathOperation(path, async () => {
      await check()
      const journal = await this.journal(instance)
      const previous = journal.entries.find(entry => entry.run.operationId === request.operationId)
      if (previous) {
        if (previous.run.name !== request.name || previous.run.render.expectedGraphRevision !== request.expectedGraphRevision ||
            previous.run.render.action.expectedSequenceRevision !== request.expectedSequenceRevision) throw new Error('workflow_instance_operation_conflict')
        return this.observe(previous, check)
      }
      const last = journal.entries.at(-1)
      if (last) {
        const { state } = await this.observe(last, check)
        if (state === 'running' || state === 'unknown') throw new Error('workflow_instance_receipt_pending')
      }
      const document = await this.d.readWorkflow(instance.workflowId)
      if (document.revision !== request.expectedGraphRevision) throw new Error('graph_revision_conflict')
      const sequence = outputSequence(document, instance)
      if (!sequence || sequence.revision !== request.expectedSequenceRevision) throw new Error('sequence_revision_conflict')
      const renderSpec = outputSpec(document, instance)
      if (!renderSpec) throw new Error('workflow_instance_render_unavailable')
      const run: FrozenRun = { instance, operationId: request.operationId, name: request.name, acceptedAt: new Date().toISOString(), render: {
        workflowId: instance.workflowId, nodeId: instance.outputNodeId, operationId: randomUUID(), expectedGraphRevision: document.revision,
        action: { kind: 'render_sequence', expectedSequenceRevision: sequence.revision, ...renderSpec },
      } }
      const entry: Entry = { run }
      journal.entries.push(entry)
      await mkdir(this.directory, { recursive: true })
      await check()
      await atomicWriteJson(path, journal)
      let receipt: Awaited<ReturnType<CanvasLocalMediaService['start']>>
      try { receipt = await this.d.media.start(run.render, actor, check) }
      catch (error) {
        const rejection = knownRejection(error)
        if (rejection) { entry.rejection = rejection; await atomicWriteJson(path, journal) }
        return this.observe(entry, check)
      }
      await check()
      return this.attach(run, receipt)
    })
  }

  private avPath(workflowId: string) {
    return join(this.directory, `av-${createHash('sha256').update(workflowId).digest('hex')}.json`)
  }
  private async avJournal(workflowId: string): Promise<AvJournal> {
    let value: AvJournal
    try { value = JSON.parse(await readFile(this.avPath(workflowId), 'utf8')) as AvJournal }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, entries: [] }; throw error }
    if (value.version !== 1 || !Array.isArray(value.entries) || value.entries.some(entry =>
      entry.request.workflowId !== workflowId || entry.request.action.kind !== 'run_recipe')) throw new Error('workflow_av_journal_invalid')
    return value
  }
  private async writeAv(workflowId: string, journal: AvJournal) {
    await mkdir(this.directory, { recursive: true })
    await atomicWriteJson(this.avPath(workflowId), journal)
  }
  private avActor(entry: AvEntry) { return `workflow-av:${entry.actor}` }

  async hasCanvasAv(id: CanvasLocalMediaIdentity): Promise<boolean> {
    return Boolean(locateAvEntry(await this.avJournal(id.workflowId), id))
  }

  async startCanvasAv(request: AvStartRequest, actorId: string, authorize: Authorize): Promise<CanvasLocalMediaReceipt | undefined> {
    await authorize()
    return serializeJsonPathOperation(this.avPath(request.workflowId), async () => {
      await authorize()
      const document = await this.d.readWorkflow(request.workflowId)
      const journal = await this.avJournal(request.workflowId)
      const previous = locateAvEntry(journal, request)
      if (previous) {
        if (previous.actor !== actorId || JSON.stringify(previous.request) !== JSON.stringify(request)) throw new Error('local_media_identity_conflict')
        return this.advanceAv(previous, journal, document, authorize, false)
      }
      if (document.revision !== request.expectedGraphRevision) throw new Error('graph_revision_conflict')
      const outputNode = document.nodes.find(node => node.id === request.nodeId)
      const instance = outputNode?.type === 'local_media_recipe' && outputNode.data.recipe.kind === 'render_sequence'
        ? await this.d.resolveInstance(document.projectId) : undefined
      if (document.edges.some(edge => edge.targetNodeId === request.nodeId && edge.sourceHandle === 'sequence' &&
        document.nodes.some(node => node.id === edge.sourceNodeId && node.type === 'edit_sequence' && node.data.editProjectId)))
        throw new Error('sequence_owned_by_edit_project')
      const template = instance?.sequenceAv && instance.renderNodeId === request.nodeId ? instance : undefined
      let entry: AvEntry | undefined
      if (template?.sequenceAv && template.renderNodeId) {
        const check = this.authorization(template, authorize)
        const timeline = document.nodes.find(node => node.id === template.outputNodeId)
        if (timeline?.type !== 'edit_sequence' || timeline.data.sequence.id !== template.sequenceId || !this.d.resolveTemplateMedia || !this.d.applyCanvasCommand)
          throw new Error('workflow_instance_render_unavailable')
        const name = canvasFilmName(request.action.name ?? (outputNode?.type === 'local_media_recipe' ? outputNode.data.name : undefined) ?? 'Film')
        entry = { request, actor: actorId, name }
        try {
          const plan = instanceAvPlan(timeline, template.sequenceAv)
          const { routes } = await preflightAvTemplate(document, timeline, plan, template.renderNodeId, this.d.resolveTemplateMedia)
          await check()
          entry = { ...entry, templateInstance: template, templateAdoptionId: randomUUID(), routes, sequenceId: template.sequenceId,
            upstream: { workflowId: document.id, operationId: randomUUID(), nodeId: plan.splitterNodeId, expectedGraphRevision: document.revision, action: { kind: 'run_recipe' } },
            render: freezeAvRender(document, timeline.id, template.renderNodeId, randomUUID()) }
        } catch (error) {
          if (!(error instanceof WorkbenchInputError)) throw error
          entry.failure = error.code
        }
      } else entry = freezeAvEntry(document, request, actorId)
      if (!entry) return undefined
      const pending = journal.entries.filter(item => item.request.nodeId === request.nodeId && !item.failure).at(-1)
      if (pending) {
        const status = await this.advanceAv(pending, journal, document, authorize, false)
        if (status.state === 'running' || status.state === 'unknown') throw new Error('workflow_av_receipt_pending')
      }
      await authorize()
      journal.entries.push(entry)
      await this.writeAv(document.id, journal)
      return this.advanceAv(entry, journal, document, authorize, true)
    })
  }

  async getCanvasAv(id: CanvasLocalMediaIdentity, actorId: string, authorize: Authorize, advance: boolean,
    resumeTarget?: { nodeId: string; expectedGraphRevision: number }): Promise<CanvasLocalMediaReceipt | undefined> {
    await authorize()
    return serializeJsonPathOperation(this.avPath(id.workflowId), async () => {
      const journal = await this.avJournal(id.workflowId)
      const entry = locateAvEntry(journal, id)
      if (!entry || entry.actor !== actorId) return undefined
      if (resumeTarget && (entry.request.nodeId !== resumeTarget.nodeId || entry.request.expectedGraphRevision !== resumeTarget.expectedGraphRevision))
        throw new Error('local_media_identity_conflict')
      const document = await this.d.readWorkflow(id.workflowId)
      return this.advanceAv(entry, journal, document, authorize, advance)
    })
  }

  async listCanvasAvFilms(target: { workflowId: string; nodeId: string }, humanActor: string, authorize: Authorize): Promise<readonly CanvasAvFilm[]> {
    await authorize()
    const document = await this.d.readWorkflow(target.workflowId)
    const node = document.nodes.find(candidate => candidate.id === target.nodeId)
    if (node?.type !== 'local_media_recipe' || node.data.recipe.kind !== 'render_sequence') return []
    const journal = await this.avJournal(target.workflowId)
    const items = journal.entries.filter(entry => entry.request.nodeId === target.nodeId).slice(-30).reverse()
    const results = await Promise.all(items.map(async (entry): Promise<CanvasAvFilm> => {
      const receipt = await this.advanceAv(entry, journal, document, authorize, false)
      return { ...receipt, ...(entry.actor === humanActor ? { ownedByHuman: true } : {}) }
    }))
    await authorize()
    return results
  }

  async readCanvasAvFilm(target: CanvasLocalMediaIdentity & { nodeId: string }, authorize: Authorize) {
    await authorize()
    const document = await this.d.readWorkflow(target.workflowId)
    const node = document.nodes.find(candidate => candidate.id === target.nodeId)
    const journal = await this.avJournal(target.workflowId)
    const entry = locateAvEntry(journal, target)
    if (node?.type !== 'local_media_recipe' || node.data.recipe.kind !== 'render_sequence' || entry?.request.nodeId !== node.id)
      throw new Error('local_media_original_unavailable')
    const receipt = await this.advanceAv(entry, journal, document, authorize, false)
    await authorize()
    if (receipt.state !== 'succeeded') throw new Error('local_media_original_unavailable')
    return { name: entry.name, receipt }
  }

  async canvasAvOriginal(id: CanvasLocalMediaIdentity, actorId: string, authorize: Authorize) {
    const receipt = await this.getCanvasAv(id, actorId, authorize, false)
    if (!receipt) return undefined
    if (receipt.state !== 'succeeded') throw new Error('local_media_original_unavailable')
    const entry = locateAvEntry(await this.avJournal(id.workflowId), id)
    if (!entry?.render || entry.actor !== actorId) throw new Error('local_media_original_unavailable')
    return { receipt, render: entry.render, actor: this.avActor(entry) }
  }

  async cancelCanvasAv(id: CanvasLocalMediaIdentity, actorId: string, authorize: Authorize): Promise<boolean> {
    await authorize()
    const media = this.d.avMedia
    return serializeJsonPathOperation(this.avPath(id.workflowId), async () => {
      const journal = await this.avJournal(id.workflowId)
      const entry = locateAvEntry(journal, id)
      if (!media || !entry || entry.actor !== actorId) return false
      await this.d.readWorkflow(id.workflowId)
      const child = entry.renderDispatched ? entry.render : entry.upstreamDispatched ? entry.upstream : undefined
      await authorize()
      const observed = child && checkedAvChild(child, await media.get({ workflowId: child.workflowId, operationId: child.operationId }, this.avActor(entry), authorize))
      if (child && (!observed || observed.state === 'unknown')) return true
      if (observed?.state === 'running' && child) await media.cancel(child, this.avActor(entry), authorize)
      // Do not mark any uncertain dispatch as cancelled or permit an unknown job to be replaced.
      if (!entry.failure && !entry.renderDispatched && observed?.state !== 'running') {
        entry.failure = 'cancelled'
        await this.writeAv(id.workflowId, journal)
      }
      return true
    })
  }

  private async advanceAv(entry: AvEntry, journal: AvJournal, document: WorkflowDocument, authorize: Authorize,
    advance: boolean): Promise<CanvasLocalMediaReceipt> {
    await authorize()
    if (entry.templateInstance) await this.authorization(entry.templateInstance, authorize)()
    const adoptionId = entry.templateAdoptionId
    const alreadyAdopted = adoptionId ? document.appliedCanvasCommands?.find(receipt => receipt.commandId === adoptionId &&
      receipt.graphRevision === entry.request.expectedGraphRevision + 1) : undefined
    const current = document.revision === (entry.templateAdoption?.graphRevision ?? alreadyAdopted?.graphRevision ?? entry.request.expectedGraphRevision)
    const result = (state: CanvasLocalMediaReceipt['state'], code?: string, receipt?: CanvasLocalMediaReceipt) =>
      avReceipt(entry, state, current, code, receipt)
    const write = () => this.writeAv(document.id, journal)
    const fail = async (code: string) => {
      if (advance) { await authorize(); entry.failure = code; await write() }
      return result('failed', code)
    }
    if (entry.failure) return result(entry.failure === 'cancelled' ? 'cancelled' : 'failed', entry.failure)
    const { render, upstream, sequenceId, routes } = entry
    const media = this.d.avMedia
    if (!media || !render || !upstream || !sequenceId || !routes) throw new Error('workflow_av_journal_invalid')
    const childActor = this.avActor(entry)
    const read = async (request: CanvasLocalMediaRequest) => checkedAvChild(request,
      await media.get({ workflowId: request.workflowId, operationId: request.operationId }, childActor, authorize))
    const upstreamOutcome = (receipt?: CanvasLocalMediaReceipt) => !receipt
      ? result('unknown', 'workflow_av_upstream_receipt_unknown')
      : result(receipt.state === 'succeeded' ? 'running' : receipt.state, receipt.state === 'succeeded' ? 'workflow_av_resume_required' : receipt.errorCode)
    const renderOutcome = (receipt?: CanvasLocalMediaReceipt) => !receipt
      ? result('unknown', 'workflow_av_render_receipt_unknown')
      : result(receipt.state, receipt.errorCode === 'local_media_artifact_unavailable' ? 'workflow_av_artifact_missing' : receipt.errorCode, receipt)
    const dispatch = async (start: () => Promise<CanvasLocalMediaReceipt>, request: CanvasLocalMediaRequest) => {
      try { return checkedAvChild(request, await start()) }
      catch (error) {
        const rejection = knownRejection(error) ?? (error instanceof Error && ['local_media_source_invalid', 'local_media_artifact_unavailable', 'workflow_av_artifact_missing', 'workflow_av_revision_outdated'].includes(error.message) ? error.message : undefined)
        if (rejection) {
          entry.failure = ['graph_revision_conflict', 'sequence_revision_conflict'].includes(rejection) ? 'workflow_av_revision_outdated' :
            rejection === 'local_media_artifact_unavailable' ? 'workflow_av_artifact_missing' : rejection
          await write()
        }
        // After the dispatch marker, no retry: only the original child operation can settle it.
        return read(request)
      }
    }
    if (entry.renderDispatched) return renderOutcome(await read(render))
    if (!entry.upstreamDispatched) {
      if (!current) return fail('workflow_av_revision_outdated')
      if (!advance) return result('running', 'workflow_av_resume_required')
      await authorize()
      entry.upstreamDispatched = true
      await write()
      const receipt = await dispatch(() => media.start(upstream, childActor, authorize), upstream)
      return entry.failure ? result('failed', entry.failure) : upstreamOutcome(receipt)
    }
    const upstreamReceipt = await read(upstream)
    if (upstreamReceipt?.state !== 'succeeded') return upstreamOutcome(upstreamReceipt)
    if (!current || upstreamReceipt.current === false) return fail('workflow_av_revision_outdated')
    if (upstreamReceipt.audioStatus === 'no_track') return fail('workflow_av_no_audio_track')
    if (!advance) return result('running', 'workflow_av_resume_required')
    let inputs: AvLineage['inputs']
    try {
      inputs = await Promise.all(routes.map(async route => {
        const role = route.sourcePort === 'silentVideo' ? 'video' : 'audio'
        const matches = upstreamReceipt.artifacts?.filter(artifact => artifact.role === role)
        if (matches?.length !== 1) throw new Error('workflow_av_artifact_missing')
        const contentId = matches[0]!.contentId
        const { contentHash, durationMs } = await media.resolveManagedArtifact(contentId, role)
        return { ...route, contentId, contentHash, durationMs }
      }))
    } catch { return fail('workflow_av_artifact_missing') }
    if (entry.lineage && JSON.stringify(entry.lineage.inputs) !== JSON.stringify(inputs)) return fail('workflow_av_artifact_missing')
    await authorize()
    if ((await this.d.readWorkflow(document.id)).revision !== document.revision) return fail('workflow_av_revision_outdated')
    // Journal exact port->artifact bindings before publishing the downstream dispatch marker.
    if (!entry.lineage) {
      entry.lineage = { graphRevision: entry.request.expectedGraphRevision,
        sequenceRevision: render.action.expectedSequenceRevision, upstreamOperationId: upstream.operationId, inputs }
      await write()
    }
    let boundRender = render
    if (entry.templateInstance?.sequenceAv) {
      const template = entry.templateInstance
      const plan = template.sequenceAv
      const timeline = document.nodes.find(node => node.id === template.outputNodeId)
      if (!plan || !adoptionId || timeline?.type !== 'edit_sequence' || timeline.data.sequence.id !== sequenceId || !this.d.applyCanvasCommand)
        return fail('workflow_av_track_routes_invalid')
      let next = document
      if (!alreadyAdopted && !entry.templateAdoption) {
        try {
          const currentPlan = instanceAvPlan(timeline, plan)
          const adopted = timeline.data.sequence.tracks.flatMap(track => track.clips.filter(clip => clip.source.output))
          const edits = adopted.length ? [{ outputAdopt: adopted.map(clip => ({ clipId: clip.id, operationId: upstream.operationId })) }] :
            [{ outputInsert: currentPlan.clips.map(clip => ({ nodeId: plan.splitterNodeId, port: clip.port, operationId: upstream.operationId,
              trackId: timeline.data.sequence.tracks[clip.trackIndex]!.id, clipId: avPlanClipId(timeline.id, clip.port),
              startMs: clip.startMs, inMs: clip.inMs, outMs: clip.outMs })) }]
          await this.authorization(template, authorize)()
          next = (await this.d.applyCanvasCommand({ workflowId: document.id, commandId: adoptionId,
            expectedGraphRevision: document.revision, operations: [{ type: 'sequence_patch', nodeId: timeline.id,
              expectedSequenceRevision: timeline.data.sequence.revision, edits }] })).workflow
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('sequence_output_too_short:')) return fail('sequence_recipe_trim_out_of_range')
          if (error instanceof Error && ['graph_revision_conflict', 'sequence_revision_conflict'].includes(error.message)) return fail('workflow_av_revision_outdated')
          throw error // Read the original command on recovery; never dispatch a second separation.
        }
      }
      const adopted = next.nodes.find(node => node.id === template.outputNodeId)
      const expectedSequenceRevision = render.action.expectedSequenceRevision + (entry.templateAdoption ? 0 : 1)
      if (adopted?.type !== 'edit_sequence' || next.revision !== entry.request.expectedGraphRevision + 1 ||
          adopted.data.sequence.revision !== expectedSequenceRevision) return fail('workflow_av_revision_outdated')
      const clips = adopted.data.sequence.tracks.flatMap(track => track.clips)
      if (!inputs.every(input => clips.some(clip => clip.id === avPlanClipId(adopted.id, input.sourcePort) &&
          clip.source.nodeId === plan.splitterNodeId && clip.source.output?.port === input.sourcePort &&
          clip.source.output.operationId === upstream.operationId && clip.source.assetId === input.contentId && clip.source.contentHash === input.contentHash)))
        return fail('workflow_av_artifact_missing')
      boundRender = { ...render, expectedGraphRevision: next.revision, action: { ...render.action, expectedSequenceRevision: adopted.data.sequence.revision } }
      entry.render = boundRender
      entry.templateAdoption = { commandId: adoptionId, graphRevision: next.revision }
      entry.lineage = { ...entry.lineage, sequenceRevision: adopted.data.sequence.revision }
    }
    await authorize()
    entry.renderDispatched = true
    await write()
    const receipt = await dispatch(() => entry.templateInstance ? media.start(boundRender, childActor, authorize) :
      media.renderPrepared(boundRender, childActor, authorize, materializeAvSequence(sequenceId, boundRender.action.expectedSequenceRevision, entry.lineage!.inputs)), boundRender)
    return entry.failure ? result('failed', entry.failure) : renderOutcome(receipt)
  }
}
