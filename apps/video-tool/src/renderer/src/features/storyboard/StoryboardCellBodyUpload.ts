import type { StoryboardApi, StoryboardCell, StoryboardColumn } from '../../../../shared/workbench/storyboardContracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { registerStoryboardHost, storyboardCellSession } from './storyboardHostSessions'

/** Keep the original command across virtual row unmounts, lost replies and retry clicks. */
export async function uploadStoryboardCellBody(api: StoryboardApi, controller: StoryboardEditorController, cell: StoryboardCell, column: StoryboardColumn): Promise<void> {
  const session = storyboardCellSession(cell.bookId, controller.clientId, cell.cellId + ':body-upload', () => ({
    pending: undefined as Parameters<StoryboardApi['importStoryboardCellMedia']>[0] | undefined,
    busy: false, release: undefined as (() => void) | undefined,
  }))
  if (session.busy) return
  session.busy = true
  if (!session.release) {
    const prepare = Object.assign(async () => { if (session.pending || session.busy) throw new Error('storyboard_operation_unconfirmed') }, { getRevision: () => JSON.stringify([session.busy, session.pending?.commandId]) })
    const host = registerStoryboardHost(cell.bookId, controller.clientId, prepare)
    const leave = workspaceLeaveBarrier.register({ id: 'storyboard-body-upload:' + controller.clientId + ':' + cell.cellId, prepare })
    session.release = () => { host(); leave() }
  }
  try {
    await controller.flush()
    const current = controller.getCell(cell.cellId) ?? cell
    session.pending ??= { commandId: crypto.randomUUID(), target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }, expectedValueRevision: current.valueRevision, role: column.binding.kind === 'reference' ? column.binding.role : column.kind === 'audio' ? 'reference_audio' : column.kind === 'motion' || column.kind === 'video' ? 'reference_video' : 'reference_image' }
    await api.importStoryboardCellMedia(session.pending)
    session.pending = undefined
    await controller.load()
  } catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
    if (['storyboard_input_invalid', 'storyboard_revision_conflict', 'storyboard_owner_invalid', 'storyboard_book_unavailable'].includes(code)) session.pending = undefined
    throw error
  } finally {
    session.busy = false
    if (!session.pending) { session.release?.(); session.release = undefined }
  }
}
