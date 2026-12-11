import type { ChatResultCanvasReceipt } from '../../../../shared/ipc/chatResultCanvasTransfer'
import type { VideoToolApi, VideoToolSessionState } from '../../../../shared/video'
import { navigateWorkspace } from '../../app/workspaceNavigation'
import { generationSourceFocus } from '../usage/GenerationSourceFocus'

/** Publication and navigation are separate. The leave barrier runs only after an explicit Open. */
export async function openTransferredCanvas(receipt: ChatResultCanvasReceipt, options: Readonly<{
  api: Pick<VideoToolApi, 'setActiveWorkspaceItem'>
  onSession(session: VideoToolSessionState): void
  onWorkspace(): void
}>): Promise<void> {
  await navigateWorkspace(async () => {
    const session = await options.api.setActiveWorkspaceItem(receipt.targetWorkspaceItemId)
    if (session.activeWorkspaceItem?.kind !== 'canvas' || session.activeWorkspaceItem.id !== receipt.targetWorkspaceItemId)
      throw new Error('Canvas target unavailable')
    options.onSession(session)
    options.onWorkspace()
    generationSourceFocus.requestFocus({
      available: true,
      owner: { kind: 'canvas', workspaceItemId: receipt.targetWorkspaceItemId, workflowId: receipt.workflowId, nodeId: receipt.nodeId },
      runId: receipt.runId,
    })
  })
}
