import { generationCommandFingerprint, type GenerationSelection, type GenerationUnitOfWorkFactory, type PersistedGenerationRunEvent, type PinGenerationArtifactCommand, type ResumeAutoGenerationSelectionCommand } from '@hoodmagic/generation-core'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'

export type NativeCanvasSelectionProof = Readonly<{
  selection: GenerationSelection
  adoption?: Readonly<{ operationId: string; eventId: string; kind: 'generation' | 'pin' | 'resume'; runId: string; artifactId: string }>
}>

const invalid = (): never => { throw new WorkbenchInputError('generation_selection_proof_invalid', 'The exact native selection event and command receipt are unavailable or changed.') }
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** Read the existing generation journal and command claims in ONE SQLite
 * transaction. This proves the actual adoption command; a producer operation
 * cannot impersonate a later human pin. It introduces no parallel receipt. */
export function readNativeCanvasSelectionProof(store: GenerationUnitOfWorkFactory, workflowId: string, nodeId: string): Promise<NativeCanvasSelectionProof | undefined> {
  return store.transact(workflowId, async uow => {
    const selection = await uow.getSelection(workflowId, nodeId)
    if (!selection) return undefined
    if (selection.workflowId !== workflowId || selection.nodeId !== nodeId) invalid()
    if (selection.availability !== 'available' || !selection.runId || !selection.artifactId) return { selection }
    const run = await uow.getRun(selection.runId), artifact = await uow.getArtifact(selection.artifactId)
    if (!run || run.workflowId !== workflowId || run.nodeId !== nodeId || !artifact || artifact.runId !== run.id || artifact.workflowId !== workflowId || artifact.nodeId !== nodeId) return invalid()
    const events: PersistedGenerationRunEvent[] = []
    const watermark = await uow.getEventWatermark(workflowId)
    let after = 0
    while (after < watermark) {
      const page = await uow.readEvents(workflowId, after, 1000)
      if (!page.length) invalid()
      for (const event of page) {
        if (event.workflowId !== workflowId || event.workflowSequence <= after || event.workflowSequence > watermark) invalid()
        events.push(event); after = event.workflowSequence
      }
    }
    const matches = (event: PersistedGenerationRunEvent) => event.type === 'selection.updated' && event.nodeId === nodeId && event.payload.runId === selection.runId && event.payload.artifactId === selection.artifactId && event.payload.policy === selection.policy
    const latest = [...events].reverse().find(event => event.type === 'selection.updated' && event.nodeId === nodeId)
    if (!latest || !matches(latest)) invalid()
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]!
      if (!matches(event)) continue
      const previous = events[index - 1]
      if (!previous || previous.workflowSequence + 1 !== event.workflowSequence || previous.workflowId !== workflowId || previous.nodeId !== nodeId) continue
      if (previous.type === 'command.claimed' && typeof previous.payload.commandId === 'string') {
        const operationId = previous.payload.commandId, claim = await uow.getCommandClaim(operationId)
        if (!claim || claim.commandId !== operationId || claim.runId !== previous.runId) invalid()
        let command: Record<string, unknown> | undefined
        try { command = object(JSON.parse(claim!.fingerprint)) } catch { invalid() }
        if (!command || command.workflowId !== workflowId || command.nodeId !== nodeId || !Number.isSafeInteger(command.expectedSelectionRevision) || Number(command.expectedSelectionRevision) < 0 || Number(command.expectedSelectionRevision) >= selection.revision) invalid()
        const kind = command!.type === 'pin_generation_artifact' ? 'pin' : command!.type === 'resume_auto_generation_selection' ? 'resume' : undefined
        if (!kind || event.runId !== run.id || kind === 'pin' && (selection.policy !== 'pinned' || command!.runId !== run.id || command!.artifactId !== artifact.id || claim!.runId !== run.id) || kind === 'resume' && selection.policy !== 'auto_latest_success') invalid()
        const exactCommand = { ...command, commandId: operationId } as unknown as PinGenerationArtifactCommand | ResumeAutoGenerationSelectionCommand
        if (generationCommandFingerprint(exactCommand) !== claim!.fingerprint) invalid()
        const anchor = await uow.getRun(claim!.runId)
        if (!anchor || anchor.workflowId !== workflowId || anchor.nodeId !== nodeId) invalid()
        return { selection, adoption: { operationId, eventId: event.eventId, kind: kind!, runId: run.id, artifactId: artifact.id } }
      }
      // A pinned selection can receive a newer-output metadata event. That
      // event names the newer run but keeps the old payload, and is skipped.
      if (previous.type === 'run.succeeded' && previous.runId === run.id && event.runId === run.id && selection.policy === 'auto_latest_success') {
        const claim = await uow.getCommandClaim(run.commandId)
        if (!claim || claim.commandId !== run.commandId || claim.runId !== run.id || claim.fingerprint !== run.commandFingerprint) invalid()
        return { selection, adoption: { operationId: run.commandId, eventId: event.eventId, kind: 'generation', runId: run.id, artifactId: artifact.id } }
      }
    }
    return invalid()
  })
}
