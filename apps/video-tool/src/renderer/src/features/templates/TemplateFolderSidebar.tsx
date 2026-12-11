import { ChevronRight, Folder, FolderOpen, Plus, Star, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { WorkbenchTemplateFolder, WorkbenchTemplateQuery } from '../../../../shared/workbench/templates'
import { LibraryMenu } from '../library/LibraryMenu'
import { templateCopy } from './templateUi'

export function TemplateFolderSidebar({ folders, query, language, onQuery, onCreate, onFolderAction, readOnly = false }: Readonly<{
  folders: readonly WorkbenchTemplateFolder[]; query: WorkbenchTemplateQuery; language: 'zh' | 'en'; readOnly?: boolean
  onQuery(query: WorkbenchTemplateQuery): void; onCreate(parentId: string | null): void
  onFolderAction(folder: WorkbenchTemplateFolder, type: 'rename_folder' | 'move_folder' | 'delete_folder'): void
}>) {
  const c = templateCopy(language), [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const tree = useMemo(() => { const children = new Map<string | null, WorkbenchTemplateFolder[]>(), byId = new Map<string, WorkbenchTemplateFolder>(); for (const folder of folders) { const siblings = children.get(folder.parentId) ?? []; siblings.push(folder); children.set(folder.parentId, siblings); byId.set(folder.id, folder) } return { children, byId } }, [folders])
  useEffect(() => { if (!query.folderId) return; const parents = new Set<string>(); let current = tree.byId.get(query.folderId)?.parentId; while (current && !parents.has(current)) { parents.add(current); current = tree.byId.get(current)?.parentId } if (parents.size) setExpanded((old) => new Set([...old, ...parents])) }, [query.folderId, tree])
  const navigate = (scope: Partial<WorkbenchTemplateQuery>) => { const { folderId: _folder, favorite: _favorite, trash: _trash, cursor: _cursor, ...base } = query; onQuery({ ...base, ...scope, recursive: true }) }
  const render = (parentId: string | null, depth: number, seen: ReadonlySet<string>): ReactNode => {
    if (depth > 64) return null
    return (tree.children.get(parentId) ?? []).filter((folder) => !seen.has(folder.id)).map((folder) => {
      const selected = query.folderId === folder.id && !query.trash, isOpen = expanded.has(folder.id), hasChildren = Boolean(tree.children.get(folder.id)?.length)
      return <div key={folder.id}><div className="template-folder-row" style={{ paddingLeft: Math.min(depth, 10) * 9 }}>
        {hasChildren ? <button type="button" className="template-tree-toggle" aria-label={`${isOpen ? (language === 'zh' ? '收起' : 'Collapse') : (language === 'zh' ? '展开' : 'Expand')} ${folder.name}`} aria-expanded={isOpen} onClick={() => setExpanded((old) => { const next = new Set(old); if (next.has(folder.id)) next.delete(folder.id); else next.add(folder.id); return next })}><ChevronRight size={12} style={{ transform: isOpen ? 'rotate(90deg)' : undefined }} /></button> : <span className="template-tree-toggle" />}
        <button type="button" className="template-folder-choice" aria-current={selected ? 'page' : undefined} onClick={() => navigate({ folderId: folder.id })} title={folder.name}>{selected ? <FolderOpen size={14} /> : <Folder size={14} />}<span>{folder.name}</span></button>
        {!readOnly ? <LibraryMenu label={`${c.edit} ${folder.name}`} actions={[{ key: 'create', label: c.newFolder, run: () => { setExpanded((old) => new Set([...old, folder.id])); onCreate(folder.id) } }, { key: 'rename', label: c.rename, run: () => onFolderAction(folder, 'rename_folder') }, { key: 'move', label: c.moveFolder, run: () => onFolderAction(folder, 'move_folder') }, { key: 'delete', label: c.deleteFolder, danger: true, run: () => onFolderAction(folder, 'delete_folder') }]} /> : null}
      </div>{hasChildren && isOpen ? render(folder.id, depth + 1, new Set([...seen, folder.id])) : null}</div>
    })
  }
  return <aside className="templates-sidebar"><header><span>{c.folders}</span>{!readOnly ? <button type="button" className="icon-button" aria-label={c.newFolder} onClick={() => onCreate(query.folderId ?? null)}><Plus size={15} /></button> : null}</header><nav aria-label={c.folders}>
    <button type="button" aria-current={query.folderId === undefined && !query.favorite && !query.trash ? 'page' : undefined} onClick={() => navigate({})}><FolderOpen size={14} /><span className="selection-label">{c.all}</span></button>
    <button type="button" aria-current={query.folderId === null && !query.trash ? 'page' : undefined} onClick={() => navigate({ folderId: null })}><Folder size={14} /><span className="selection-label">{c.root}</span></button>
    <button type="button" aria-current={query.favorite ? 'page' : undefined} onClick={() => navigate({ favorite: true })}><Star size={14} /><span className="selection-label">{c.favorites}</span></button>
    {render(null, 0, new Set())}
    {!readOnly ? <button type="button" aria-current={query.trash ? 'page' : undefined} onClick={() => navigate({ trash: true })}><Trash2 size={14} /><span className="selection-label">{c.trash}</span></button> : null}
  </nav></aside>
}
