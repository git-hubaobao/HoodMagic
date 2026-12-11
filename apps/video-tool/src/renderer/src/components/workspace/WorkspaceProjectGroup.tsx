import type { InterfaceLanguage } from '@hoodmagic/storage'
import { ChevronDown, FolderOpen } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { ActionMenu } from '../ActionMenu'
import { formatWorkspaceItemCount } from '../../workspace/workspaceModel'

export function WorkspaceProjectGroup({ language, projectId, title, count, expanded, onToggle, onOpen, children }: Readonly<{
  language: InterfaceLanguage
  projectId?: string | undefined
  title: string
  count: number
  expanded: boolean
  onToggle(): void
  onOpen?: (() => void) | undefined
  children?: ReactNode
}>) {
  const listId = useId()
  const zh = language === 'zh'
  return <section className="workspace-folder" data-project-id={projectId}>
    <div className="workspace-folder-row">
      <button aria-expanded={expanded} aria-controls={listId} aria-label={title}
        className="workspace-folder-disclosure" title={title} type="button" onClick={onToggle}>
        <ChevronDown aria-hidden="true" size={14} />
        <span className="workspace-folder-label workspace-project-label">
          {projectId ? <FolderOpen aria-hidden="true" size={14} /> : null}<span>{title}</span>
        </span>
        <small className="workspace-folder-count" title={formatWorkspaceItemCount(count, language)}>{count}</small>
      </button>
      {onOpen ? <ActionMenu iconOnly className="workspace-actions workspace-folder-actions"
        label={`${title} · ${zh ? '项目菜单' : 'Project menu'}`}
        items={[{ id: 'open-project', label: zh ? '在创作助手中打开' : 'Open in Creative Assistant', onSelect: onOpen }]} /> : null}
    </div>
    <div className="workspace-item-list workspace-project-children" id={listId} hidden={!expanded}>
      {expanded && (count ? children : <span className="workspace-project-empty">{zh ? '暂无 Chat 或画板' : 'No Chat or Canvas tasks'}</span>)}
    </div>
  </section>
}
