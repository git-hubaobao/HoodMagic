import type { CanvasCommandEnvelope, CanvasTextDocumentSelection, WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasCommandIpcResponse } from '../../../../../shared/ipc/canvasCommands'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'

const historyJournal = (history: WorkflowHistory): string =>
  JSON.stringify([history.past, history.pastOperations, history.future, history.futureOperations])

/** Keep draft text outside Canvas history/autosave until Main confirms both durable stores. */
export async function saveCanvasTextDocument(options: {
  nodeId: string
  documentText: string
  visibleDocument?: string
  selection?: CanvasTextDocumentSelection
  importedSelection?: import('@hoodmagic/video-core').WorkflowImportedSelection | null
  createCommandId(): string
  flush(): Promise<WorkflowDocument>
  apply(command: CanvasCommandEnvelope): Promise<CanvasCommandIpcResponse>
  readHistory(): WorkflowHistory
  accept(workflow: WorkflowDocument, history: WorkflowHistory): void
}): Promise<void> {
  const base = await options.flush()
  const operation = { type: 'edit_text_document' as const, nodeId: options.nodeId, documentText: options.documentText }
  const historyBeforeApply = options.readHistory()
  const currentBeforeApply = JSON.stringify(historyBeforeApply.present)
  const journalBeforeApply = historyJournal(historyBeforeApply)
  const commandId = options.createCommandId()
  const response = await options.apply({
    commandId,
    workflowId: base.id,
    expectedGraphRevision: base.revision,
    operations: [
      {
        ...operation,
        ...(options.selection ? { selection: options.selection } : {}),
        ...(options.importedSelection === undefined ? {} : { importedSelection: options.importedSelection }),
      },
    ],
  })
  if (!response.ok) throw new Error('Document revision conflict')
  const workflow = response.result.workflow
  const history = options.readHistory()
  const current = JSON.stringify(history.present)
  // Main publishes document_updated before returning its IPC reply. The event
  // may already have adopted this exact successful result without adding a user
  // history transaction. That is our acknowledgement, not a concurrent edit.
  // Compare the entire result and the journal, not just documentText/revision:
  // another edit, undo/redo or newer event must still retain the current Canvas.
  const adoptedOwnAcknowledgement = response.result.commandId === commandId && current === JSON.stringify(workflow)
  if (
    history.present.id !== base.id ||
    historyJournal(history) !== journalBeforeApply ||
    (current !== currentBeforeApply && !adoptedOwnAcknowledgement)
  ) {
    throw new Error('Canvas changed while saving document; current edits were preserved.')
  }
  const beforeVisible =
    options.visibleDocument === undefined || Boolean(options.importedSelection)
      ? base
      : {
          ...base,
          nodes: base.nodes.map((node) =>
            node.id === options.nodeId && node.type === 'text_generation'
              ? { ...node, data: { ...node.data, documentText: options.visibleDocument as string } }
              : node,
          ),
        }
  // History is a fresh user intent: omit the original selection CAS from redo.
  const committed = commitHistory({ ...history, present: beforeVisible }, workflow, [operation])
  options.accept(workflow, committed)
}
