import type { WorkspaceItem } from '@hoodmagic/storage'
import type { ActionMenuItem } from '../ActionMenu'
import type { VideoToolSessionState } from '../../../../shared/video'
import { canMoveWorkspaceItem } from '../../workspace/workspaceModel'
import type { WorkspaceSidebarProps, WorkspaceTextDialogRequest } from './WorkspaceSidebarContracts'

export const UNGROUPED_COLLAPSE_KEY = '__workspace-ungrouped__'
export const workspaceCollapseKey = (folderId?: string): string => folderId ?? UNGROUPED_COLLAPSE_KEY

export const closeWorkspaceActionMenus = (container: ParentNode | null, target?: EventTarget | null): number => {
  if (!container) return 0
  let closed = 0
  for (const menu of container.querySelectorAll<HTMLDetailsElement>('details.workspace-actions[open]')) {
    if (target && menu.contains(target as Node)) continue
    menu.open = false
    closed += 1
  }
  return closed
}

export type ExecuteWorkspaceItemMoveOptions = Readonly<{
  session: VideoToolSessionState
  itemId: string
  targetFolderId?: string
  move: (itemId: string, folderId?: string) => Promise<VideoToolSessionState>
  commit: (session: VideoToolSessionState) => void
  expand: (folderId?: string) => void
}>

export const executeWorkspaceItemMove = async ({
  session,
  itemId,
  targetFolderId,
  move,
  commit,
  expand,
}: ExecuteWorkspaceItemMoveOptions): Promise<boolean> => {
  const item = session.workspaceItems.find((candidate) => candidate.id === itemId)
  if (!item || !canMoveWorkspaceItem(item, targetFolderId)) return false

  const nextSession = await move(itemId, targetFolderId)
  commit(nextSession)
  expand(targetFolderId)
  return true
}

export const submitWorkspaceTextDialog = async (
  request: WorkspaceTextDialogRequest,
  value: string,
  callbacks: Pick<WorkspaceSidebarProps, 'onCreateFolder' | 'onRenameFolder' | 'onRenameItem'>,
): Promise<void> => {
  if (request.kind === 'create-folder') {
    await callbacks.onCreateFolder(value)
    return
  }
  if (request.kind === 'rename-folder') {
    await callbacks.onRenameFolder(request.folderId, value)
    return
  }
  await callbacks.onRenameItem(request.itemId, value)
}

export const workspaceChatTextActions = (
  item: WorkspaceItem,
  language: WorkspaceSidebarProps['language'],
  open: WorkspaceSidebarProps['onOpenChatTextRecords'],
): ActionMenuItem[] => !open || item.kind !== 'chat' ? [] : [{
  id: 'chat-text-records',
  label: language === 'zh' ? '文字记录…' : 'Text records…',
  onSelect: () => open(item.id, document.activeElement instanceof HTMLElement ? document.activeElement : null),
}]
