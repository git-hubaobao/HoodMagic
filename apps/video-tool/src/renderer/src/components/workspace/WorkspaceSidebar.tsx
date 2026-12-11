import type { WorkspaceItem } from '@hoodmagic/storage'
import { ChevronDown, MessageSquare, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { ActionMenu } from '../ActionMenu'
import { CanvasTaskIcon } from '../CanvasTaskIcon'
import { formatMessage } from '../../i18n'
import {
  WORKSPACE_ITEM_DRAG_MIME,
  canMoveWorkspaceItem,
  encodeWorkspaceDragPayload,
  formatWorkspaceItemCount,
} from '../../workspace/workspaceModel'
import type { WorkspaceSidebarProps } from './WorkspaceSidebarContracts'
import { WorkspaceSidebarDialog } from './WorkspaceSidebarDialog'
import { useWorkspaceSidebarController } from './useWorkspaceSidebarController'
import { workspaceChatTextActions, workspaceCollapseKey } from './workspaceSidebarActions'
import { WorkspaceItemRow } from './WorkspaceItemRow'
import { WorkspaceProjectGroup } from './WorkspaceProjectGroup'
import { WorkspaceProjectMoveDialog, type WorkspaceProjectMoveRequest } from './WorkspaceProjectMoveDialog'
import { groupWorkbenchProjectItems } from './workbenchProjectClassification'
import './workspace-project-groups.css'
export {
  closeWorkspaceActionMenus, executeWorkspaceItemMove, submitWorkspaceTextDialog, type ExecuteWorkspaceItemMoveOptions,
} from './workspaceSidebarActions'
export type { WorkspaceTextDialogRequest } from './WorkspaceSidebarContracts'
export const WorkspaceSidebar = ({
  session,
  language,
  projectContext,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onSelectItem,
  onRenameItem,
  onOpenChatTextRecords,
  onMoveItem,
  onDeleteItem,
  onSessionChange,
  onMoveError,
}: WorkspaceSidebarProps): JSX.Element => {
  const projectTree = useMemo(
    () => projectContext ? groupWorkbenchProjectItems(session.workspaceItems, projectContext.snapshot) : undefined,
    [Boolean(projectContext), session.workspaceItems, projectContext?.snapshot],
  )
  const zh = language === 'zh'
  const [projectDisclosures, setProjectDisclosures] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [projectMove, setProjectMove] = useState<WorkspaceProjectMoveRequest>()
  const projectMoveOpener = useRef<HTMLElement | null>(null)
  const nextFocus = useRef<string | undefined>(undefined)
  const {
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
  } = useWorkspaceSidebarController({
    session,
    independentItems: projectTree?.independent,
    language,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onRenameItem,
    onMoveItem,
    onDeleteItem,
    onSessionChange,
    onMoveError,
  })
  const unavailableKey = 'unavailable'
  const groupsForDisplay = projectTree ? [
    ...projectTree.projects.map(({ project, items }) => ({
      key: `project:${project.id}`, title: project.value.title, projectId: project.id, items,
    })),
    ...(projectTree.unresolved.length ? [{
      key: unavailableKey,
      title: projectContext?.snapshot ? (zh ? '所属项目不可用' : 'Parent project unavailable') : (zh ? '任务' : 'Tasks'),
      projectId: undefined, items: projectTree.unresolved,
    }] : []),
  ] : []
  const activeProjectGroup = groupsForDisplay.find(group => group.items.some(item => item.id === activeItem?.id))?.key
  const expandProject = (key: string) => setProjectDisclosures(current =>
    current.get(key) === true ? current : new Map(current).set(key, true),
  )
  useEffect(() => {
    if (activeProjectGroup) expandProject(activeProjectGroup)
  }, [activeItem?.id, activeProjectGroup])
  useEffect(() => {
    if (projectMove || !nextFocus.current) return
    const id = nextFocus.current
    nextFocus.current = undefined
    const frame = requestAnimationFrame(() => {
      const row = Array.from(workspaceTreeRef.current?.querySelectorAll<HTMLButtonElement>('[data-workspace-item-id]') ?? [])
        .find(button => button.dataset.workspaceItemId === id)
      ;(row ?? workspaceTreeRef.current?.querySelector<HTMLButtonElement>('.workspace-tree-add'))?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [projectMove, workspaceTreeRef])
  const renderTask = (item: WorkspaceItem, local: boolean) => {
    const ItemIcon = item.kind === 'chat' ? MessageSquare : CanvasTaskIcon
    const membership = projectTree?.memberships.get(item.id)
    const canChangeProject = !!projectContext && projectContext.state === 'ready' && membership !== null &&
      (!membership || membership.value.taskKind === item.kind)
    return <WorkspaceItemRow
      key={item.id}
      selected={activeItem?.id === item.id}
      title={item.title}
      description={item.kind === 'chat' ? copy.chat : copy.canvas}
      icon={<ItemIcon aria-hidden="true" size={14} />}
      onSelect={() => void onSelectItem(item.id)}
      buttonProps={{ 'data-workspace-item-id': item.id }}
      rowProps={{
        'data-dragging': draggingItemId === item.id ? 'true' : 'false',
        'data-kind': item.kind,
        ...(local ? { draggable: true, onDragStart: (event) => {
          setDraggingItemId(item.id)
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(WORKSPACE_ITEM_DRAG_MIME, encodeWorkspaceDragPayload(item.id))
        }, onDragEnd: () => { setDraggingItemId(undefined); setDropTargetKey(undefined) } } : {}),
      }}
      menu={{ label: copy.moreActions, items: [
        { id: 'rename', label: copy.renameItem, onSelect: () => requestRenameItem(item.id, item.kind, item.title, document.activeElement as HTMLElement) },
        ...workspaceChatTextActions(item, language, onOpenChatTextRecords),
        ...(projectContext ? [{
          id: 'project-membership', label: zh ? '更改项目归属…' : 'Change project membership…', disabled: !canChangeProject,
          onSelect: () => {
            projectMoveOpener.current = document.activeElement as HTMLElement
            setProjectMove({ id: item.id, title: item.title, projectId: membership?.projectId, revision: membership?.revision ?? 0 })
          },
        }] : []),
        ...(local ? groups.map(target => ({
          id: `move-${target.folder?.id ?? 'ungrouped'}`,
          label: `${copy.moveTo} · ${target.folder?.name ?? copy.ungrouped}`,
          disabled: !canMoveWorkspaceItem(item, target.folder?.id),
          onSelect: () => { void moveItem(item.id, target.folder?.id) },
        })) : []),
        { id: 'delete', label: copy.deleteItem, danger: true, onSelect: () => requestDeleteItem(item.id, item.title) },
      ] }}
    />
  }
  return (
    <section aria-label={copy.title} className="workspace-tree" ref={workspaceTreeRef}>
      <header className="workspace-tree-header">
        <strong>{copy.title}</strong>
        <button
          aria-label={copy.newFolder}
          className="workspace-tree-add"
          onClick={(event) => requestCreateFolder(event.currentTarget)}
          title={copy.newFolder}
          type="button"
        >
          <Plus aria-hidden="true" size={14} />
        </button>
      </header>
      <div className="workspace-folder-list">
        {projectContext?.state === 'error' ? <div className="workspace-project-status" role="status">
          <span>{zh ? '无法读取项目' : 'Projects unavailable'}</span>
          <button className="ui-button" data-appearance="text" type="button" onClick={() => void projectContext.onRefresh()}>
            {zh ? '重试' : 'Retry'}
          </button>
        </div> : null}
        {projectTree?.projects.length ? <p className="workspace-project-section">{zh ? '创作项目' : 'Creative projects'}</p> : null}
        {groupsForDisplay.map(group => {
          const expanded = projectDisclosures.get(group.key) ?? group.items.length > 0
          const projectId = group.projectId
          return <WorkspaceProjectGroup
            key={group.key} language={language} title={group.title} projectId={projectId}
            count={group.items.length} expanded={expanded}
            onToggle={() => setProjectDisclosures(current => new Map(current).set(group.key, !expanded))}
            onOpen={projectId && projectContext ? () => projectContext.onOpenProject(projectId) : undefined}
          >{expanded ? group.items.map(item => renderTask(item, false)) : null}</WorkspaceProjectGroup>
        })}
        {groupsForDisplay.length ? <p className="workspace-project-section">{copy.independentTasks}</p> : null}
        {groups.map((group) => {
          const folderId = group.folder?.id
          const collapsed = collapsedFolders.has(workspaceCollapseKey(folderId))
          const folderName = group.folder?.name ?? copy.ungrouped
          const draggingItem = (projectTree?.independent ?? session.workspaceItems).find((item) => item.id === draggingItemId)
          const dropState =
            dropTargetKey === workspaceCollapseKey(folderId) && draggingItem
              ? canMoveWorkspaceItem(draggingItem, folderId)
                ? 'valid'
                : 'invalid'
              : undefined
          return (
            <section
              className="workspace-folder"
              data-folder-id={folderId ?? 'ungrouped'}
              key={folderId ?? 'ungrouped'}
            >
              <div
                className="workspace-folder-row"
                data-drop-state={dropState}
                data-open={!collapsed ? 'true' : 'false'}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDropTargetKey(undefined)
                  }
                }}
                onDragOver={(event) => dragOverFolder(event, folderId)}
                onDrop={(event) => dropOnFolder(event, folderId)}
                title={formatMessage(copy.dropToFolder, { folder: folderName })}
              >
                <button
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? copy.expandFolder : copy.collapseFolder}
                  className="workspace-folder-disclosure"
                  onClick={() => toggleFolder(folderId)}
                  title={folderName}
                  type="button"
                >
                  <ChevronDown aria-hidden="true" size={14} />
                  <span className="workspace-folder-label">
                    <span>{folderName}</span>
                  </span>
                  <small
                    className="workspace-folder-count"
                    title={formatWorkspaceItemCount(group.items.length, language)}
                  >
                    {group.items.length}
                  </small>
                </button>
                {group.folder ? (
                  <ActionMenu
                    iconOnly
                    className="workspace-actions workspace-folder-actions"
                    label={copy.moreActions}
                    items={[
                      {
                        id: 'rename',
                        label: copy.renameFolder,
                        onSelect: () => requestRenameFolder(group.folder!, document.activeElement as HTMLElement),
                      },
                      {
                        id: 'delete',
                        label: copy.deleteFolder,
                        danger: true,
                        onSelect: () => requestDeleteFolder(group.folder!),
                      },
                    ]}
                  />
                ) : null}
              </div>
              {!collapsed ? (
                <div className="workspace-item-list">
                  {group.items.map(item => renderTask(item, true))}
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
      {projectContext && projectMove && projectTree ? <WorkspaceProjectMoveDialog
        key={projectMove.id}
        language={language}
        request={projectMove}
        context={projectContext}
        membership={projectTree.memberships.get(projectMove.id)}
        projects={projectTree.projects.map(group => group.project)}
        openerRef={projectMoveOpener}
        onClose={() => setProjectMove(undefined)}
        onMoved={projectId => {
          if (projectId) expandProject(`project:${projectId}`)
          else {
            const folderId = session.workspaceItems.find(item => item.id === projectMove.id)?.folderId
            expandFolder(session.folders.some(folder => folder.id === folderId) ? folderId : undefined)
          }
          nextFocus.current = projectMove.id
          setProjectMove(undefined)
        }}
      /> : null}
      <WorkspaceSidebarDialog
        language={language}
        onClose={() => setTextDialog(undefined)}
        onCreateFolder={onCreateFolder}
        onRenameFolder={onRenameFolder}
        onRenameItem={onRenameItem}
        openerRef={textDialogOpenerRef}
        request={textDialog}
      />
    </section>
  )
}
