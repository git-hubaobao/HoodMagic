import type { CreativeCanvasSelectionReference, CreativeInputReferencePreview } from '../../../../shared/creative/contracts'
import { canvasAgentOwner, currentReferences, request, type Props } from './canvasAgentScope'

export type CanvasAssistantHandoff = Readonly<{
  taskId: string
  references: readonly CreativeCanvasSelectionReference[]
}>

/** Only the committed board creator may receive this explicit selection. Never reuse a private reference ID. */
export async function prepareCanvasAssistantHandoff(
  source: Pick<Props, 'api' | 'task' | 'projectId' | 'sessionId' | 'references'>,
  ownerSessionId: string,
  isCurrent: () => boolean,
) {
  const { api, task, projectId, references } = source
  const boardId = task.value.workspaceItemId
  const first = references[0]
  if (!isCurrent() || !first || references.length > 50 || !currentReferences(source, first.sourceGraphRevision) ||
      task.projectId !== projectId || task.value.sessionId !== source.sessionId || projectId.startsWith('home-canvas-'))
    throw new Error('Invalid canvas selection')

  const response = await api.creative({ type: 'snapshot', projectId })
  const owner = canvasAgentOwner(response.snapshot, boardId)
  if (response.error || !owner || owner.projectId !== projectId || owner.task.id !== task.id ||
      owner.session.id !== ownerSessionId) throw new Error('Canvas owner changed')

  const scope = { projectId, sessionId: owner.session.id }
  const issued: CreativeCanvasSelectionReference[] = []
  for (const ref of references) {
    if (!isCurrent()) throw new Error('Canvas selection changed')
    const { workflowId, nodeId, target, sourceGraphRevision } = ref
    const preview = await request(api, {
      type: 'inputReferencePreview', ...scope,
      reference: { kind: 'canvas_selection', schemaVersion: 1, id: '', ...scope, workItemId: boardId,
        workflowId, nodeId, target, sourceGraphRevision },
    }) as CreativeInputReferencePreview | undefined
    const signed = preview?.reference
    if (!isCurrent() || preview?.state !== 'available' || signed?.kind !== 'canvas_selection' ||
        signed.schemaVersion !== 1 || !signed.id || signed.inputSupport === 'unsupported' ||
        signed.projectId !== projectId || signed.sessionId !== scope.sessionId || signed.workItemId !== boardId ||
        signed.workflowId !== workflowId || signed.nodeId !== nodeId || signed.sourceGraphRevision !== sourceGraphRevision ||
        JSON.stringify(signed.target) !== JSON.stringify(target) ||
        (source.sessionId !== scope.sessionId && signed.id === ref.id)) throw new Error('Canvas selection changed')
    issued.push(signed)
  }
  return { ...scope, canvasAttachment: { taskId: task.id, references: issued } }
}
