import type { InterfaceLanguage, VideoFolder, WorkspaceItem } from '@hoodmagic/storage'

import { formatLocalizedCount, getCopy } from '../i18n'

export const WORKSPACE_ITEM_DRAG_MIME = 'application/x-hoodmagic-workspace-item'

export type WorkspaceItemGroup = Readonly<{
  folder?: VideoFolder
  items: readonly WorkspaceItem[]
}>

export const groupWorkspaceItems = (
  folders: readonly VideoFolder[],
  items: readonly WorkspaceItem[],
): WorkspaceItemGroup[] => {
  const stableBySortOrder = <T extends { sortOrder: number }>(values: readonly T[]): T[] =>
    values
      .map((value, index) => ({ value, index }))
      .sort((left, right) => left.value.sortOrder - right.value.sortOrder || left.index - right.index)
      .map(({ value }) => value)

  const orderedFolders = stableBySortOrder(folders)
  const folderIds = new Set(orderedFolders.map((folder) => folder.id))
  const orderedItems = stableBySortOrder(items)

  return [
    ...orderedFolders.map((folder) => ({
      folder,
      items: orderedItems.filter((item) => item.folderId === folder.id),
    })),
    {
      items: orderedItems.filter((item) => !item.folderId || !folderIds.has(item.folderId)),
    },
  ]
}

export const findActiveWorkspaceItem = (
  state: Readonly<{
    workspaceItems: readonly WorkspaceItem[]
    activeWorkspaceItem?: { id: string; kind: WorkspaceItem['kind'] }
  }>,
): WorkspaceItem | undefined => {
  const active = state.activeWorkspaceItem
  return active ? state.workspaceItems.find((item) => item.id === active.id && item.kind === active.kind) : undefined
}

export const viewForWorkspaceItem = (kind: WorkspaceItem['kind']): 'canvas' | 'generate' =>
  kind === 'chat' ? 'generate' : 'canvas'

export const formatWorkspaceItemCount = (count: number, language: InterfaceLanguage): string =>
  formatLocalizedCount(count, language, getCopy(language).workspace.taskCount)

export const encodeWorkspaceDragPayload = (itemId: string): string =>
  JSON.stringify({ type: WORKSPACE_ITEM_DRAG_MIME, itemId })

export const decodeWorkspaceDragPayload = (raw: string): { itemId: string } | undefined => {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }
    const payload = parsed as Record<string, unknown>
    if (
      Object.keys(payload).length !== 2 ||
      payload.type !== WORKSPACE_ITEM_DRAG_MIME ||
      typeof payload.itemId !== 'string' ||
      !payload.itemId.trim()
    ) {
      return undefined
    }
    return { itemId: payload.itemId }
  } catch {
    return undefined
  }
}

export const canMoveWorkspaceItem = (item: Pick<WorkspaceItem, 'folderId'>, targetFolderId?: string): boolean =>
  item.folderId !== targetFolderId
