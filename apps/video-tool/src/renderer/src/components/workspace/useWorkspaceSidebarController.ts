import type { VideoFolder } from '@hoodmagic/storage'
import type { DragEvent } from 'react'
import { useMemo, useRef, useState } from 'react'
import { formatMessage, getCopy } from '../../i18n'
import {
  canMoveWorkspaceItem,
  decodeWorkspaceDragPayload,
  findActiveWorkspaceItem,
  groupWorkspaceItems,
  WORKSPACE_ITEM_DRAG_MIME,
} from '../../workspace/workspaceModel'
import type { WorkspaceSidebarProps, WorkspaceTextDialogRequest } from './WorkspaceSidebarContracts'
import { closeWorkspaceActionMenus, executeWorkspaceItemMove, workspaceCollapseKey } from './workspaceSidebarActions'

type ControllerDependencies = Omit<WorkspaceSidebarProps, 'onSelectItem' | 'projectContext'> & {
  independentItems?: WorkspaceSidebarProps['session']['workspaceItems'] | undefined
}

export const useWorkspaceSidebarController = ({
  session,
  independentItems = session.workspaceItems,
  language,
  onDeleteFolder,
  onMoveItem,
  onDeleteItem,
  onSessionChange,
  onMoveError,
}: ControllerDependencies) => {
  const copy = getCopy(language).workspace
  const groups = useMemo(
    () => groupWorkspaceItems(session.folders, independentItems),
    [session.folders, independentItems],
  )
  const activeItem = findActiveWorkspaceItem(session)
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [draggingItemId, setDraggingItemId] = useState<string>()
  const [dropTargetKey, setDropTargetKey] = useState<string>()
  const [textDialog, setTextDialog] = useState<WorkspaceTextDialogRequest>()
  const textDialogOpenerRef = useRef<HTMLElement | null>(null)
  const workspaceTreeRef = useRef<HTMLElement | null>(null)


  const toggleFolder = (folderId?: string): void => {
    const key = workspaceCollapseKey(folderId)
    setCollapsedFolders((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const expandFolder = (folderId?: string): void => {
    const key = workspaceCollapseKey(folderId)
    setCollapsedFolders((current) => {
      if (!current.has(key)) return current
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }

  const moveItem = async (itemId: string, targetFolderId?: string): Promise<boolean> => {
    if (!independentItems.some(item => item.id === itemId)) return false
    closeWorkspaceActionMenus(workspaceTreeRef.current)
    try {
      return await executeWorkspaceItemMove({
        session,
        itemId,
        ...(targetFolderId ? { targetFolderId } : {}),
        move: onMoveItem,
        commit: onSessionChange,
        expand: expandFolder,
      })
    } catch (error) {
      onMoveError(error)
      return false
    }
  }

  const acceptsWorkspaceDrag = (event: DragEvent<HTMLElement>): boolean =>
    Array.from(event.dataTransfer.types).includes(WORKSPACE_ITEM_DRAG_MIME)

  const dragOverFolder = (event: DragEvent<HTMLElement>, folderId?: string): void => {
    if (!acceptsWorkspaceDrag(event)) return
    setDropTargetKey(workspaceCollapseKey(folderId))
    const draggedItem = independentItems.find((item) => item.id === draggingItemId)
    if (draggedItem && canMoveWorkspaceItem(draggedItem, folderId)) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      return
    }
    event.dataTransfer.dropEffect = 'none'
  }

  const dropOnFolder = (event: DragEvent<HTMLElement>, folderId?: string): void => {
    setDropTargetKey(undefined)
    setDraggingItemId(undefined)
    if (!acceptsWorkspaceDrag(event)) return
    const payload = decodeWorkspaceDragPayload(event.dataTransfer.getData(WORKSPACE_ITEM_DRAG_MIME))
    const draggedItem = payload ? independentItems.find((item) => item.id === payload.itemId) : undefined
    if (!draggedItem || !canMoveWorkspaceItem(draggedItem, folderId)) return
    event.preventDefault()
    void moveItem(draggedItem.id, folderId)
  }

  const openTextDialog = (request: WorkspaceTextDialogRequest, opener: HTMLElement): void => {
    closeWorkspaceActionMenus(workspaceTreeRef.current)
    textDialogOpenerRef.current = opener
    setTextDialog(request)
  }

  const requestCreateFolder = (opener: HTMLElement): void => openTextDialog({ kind: 'create-folder' }, opener)
  const requestRenameFolder = (folder: VideoFolder, opener: HTMLElement): void =>
    openTextDialog({ kind: 'rename-folder', folderId: folder.id, initialValue: folder.name }, opener)
  const requestDeleteFolder = (folder: VideoFolder): void => {
    closeWorkspaceActionMenus(workspaceTreeRef.current)
    if (window.confirm(formatMessage(copy.confirmDeleteFolder, { name: folder.name }))) void onDeleteFolder(folder.id)
  }
  const requestRenameItem = (
    itemId: string,
    itemKind: 'chat' | 'canvas',
    currentTitle: string,
    opener: HTMLElement,
  ): void => openTextDialog({ kind: 'rename-item', itemId, itemKind, initialValue: currentTitle }, opener)
  const requestDeleteItem = (itemId: string, title: string): void => {
    closeWorkspaceActionMenus(workspaceTreeRef.current)
    if (window.confirm(formatMessage(copy.confirmDeleteItem, { title }))) void onDeleteItem(itemId)
  }

  return {
    copy,
    groups,
    activeItem,
    collapsedFolders,
    draggingItemId,
    setDraggingItemId,
    dropTargetKey,
    setDropTargetKey,
    textDialog,
    setTextDialog,
    textDialogOpenerRef,
    workspaceTreeRef,
    toggleFolder,
    expandFolder,
    moveItem,
    dragOverFolder,
    dropOnFolder,
    requestCreateFolder,
    requestRenameFolder,
    requestDeleteFolder,
    requestRenameItem,
    requestDeleteItem,
  }
}
