import { ChevronRight, Folder, FolderOpen, FolderPlus, Inbox, Layers, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type DragEvent } from 'react'
import type { LibraryFolder } from '../../../../shared/workbench/libraryContracts'
import { flattenedFolders, folderPath } from './libraryPresentation'
import { LibraryMenu } from './LibraryMenu'
import type { LibraryCopy } from './libraryCopy'

export const LIBRARY_DRAG_TYPE = 'application/x-hoodmagic-library-item'
export function LibraryFolderTree({ project, folders, selected, trash, t, disabled, onSelect, onNew, onRename, onMove, onDelete, onReorder, onDrop }: Readonly<{
  project?: { title: string; label: string; selected: boolean; onOutputs(): void } | undefined
  folders: readonly LibraryFolder[]; selected: string | null | undefined; trash: boolean; t: LibraryCopy; disabled: boolean
  onSelect(folderId: string | null | undefined, trash?: boolean): void; onNew(parentId: string | null): void; onRename(folder: LibraryFolder): void
  onMove(folder: LibraryFolder): void; onDelete(folder: LibraryFolder): void; onReorder(folder: LibraryFolder, offset: -1 | 1): void; onDrop(event: DragEvent, folderId: string | null): void
}>) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [over, setOver] = useState<string | null | undefined>()
  const siblingPositions = useMemo(() => {
    const groups = new Map<string | null, LibraryFolder[]>()
    for (const { folder } of flattenedFolders(folders)) {
      const siblings = groups.get(folder.parentId)
      if (siblings) siblings.push(folder); else groups.set(folder.parentId, [folder])
    }
    const positions = new Map<string, { index: number; length: number }>()
    for (const group of groups.values()) group.forEach((folder, index) => positions.set(folder.id, { index, length: group.length }))
    return positions
  }, [folders])
  useEffect(() => {
    if (!selected) return
    const path = folderPath(folders, selected)
    setExpanded((current) => path.every((folder) => current.has(folder.id)) ? current : new Set([...current, ...path.map((folder) => folder.id)]))
  }, [selected, folders])
  const drop = (event: DragEvent, folderId: string | null) => { event.preventDefault(); event.stopPropagation(); setOver(undefined); onDrop(event, folderId) }
  const accepts = (event: DragEvent) => !disabled && (event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes(LIBRARY_DRAG_TYPE))
  const dragOver = (event: DragEvent, folderId: string | null) => { if (!accepts(event)) return; event.preventDefault(); event.stopPropagation(); setOver(folderId); event.dataTransfer.dropEffect = event.dataTransfer.types.includes('Files') ? 'copy' : 'move' }
  return <aside className="library-folder-sidebar" aria-label={t.folders}>
    <header><strong>{t.folders}</strong><button className="icon-button" type="button" disabled={disabled} onClick={() => onNew(selected ?? null)} aria-label={t.newFolder}><FolderPlus size={17} /></button></header>
    <nav className="library-folder-nav">
      <button type="button" aria-current={!trash && !project?.selected && selected === undefined ? 'page' : undefined} title={project?.title} onClick={() => onSelect(undefined)}>{project ? <FolderOpen size={16} /> : <Layers size={16} />}<span className="selection-label">{project?.title ?? t.all}</span></button>
      {project && <button type="button" data-library-outputs aria-current={project.selected ? 'page' : undefined} onClick={project.onOutputs}><Sparkles size={16} /><span className="selection-label">{project.label}</span></button>}
      <button type="button" data-folder-root="true" aria-current={!trash && selected === null ? 'page' : undefined} className={over === null ? 'library-drop-target' : undefined} onClick={() => onSelect(null)} onDragOver={(event) => dragOver(event, null)} onDragLeave={() => setOver(undefined)} onDrop={(event) => drop(event, null)}><Inbox size={16} /><span className="selection-label">{t.unfiled}</span></button>
      <div className="library-folder-tree">{flattenedFolders(folders, expanded).map(({ folder, depth, hasChildren }) => {
        const { index, length } = siblingPositions.get(folder.id)!
        return <div className={`library-folder-row${over === folder.id ? ' library-drop-target' : ''}`} key={folder.id} data-library-folder={folder.id} style={{ paddingInlineStart: `${Math.min(depth, 8) * 13}px` }} onDragOver={(event) => dragOver(event, folder.id)} onDragLeave={() => setOver(undefined)} onDrop={(event) => drop(event, folder.id)}>
          {hasChildren ? <button className="library-tree-toggle" type="button" aria-label={folder.name} aria-expanded={expanded.has(folder.id)} onClick={() => setExpanded((value) => { const next = new Set(value); if (next.has(folder.id)) next.delete(folder.id); else next.add(folder.id); return next })}><ChevronRight size={13} className={expanded.has(folder.id) ? 'library-rotated' : ''} /></button> : <span className="library-tree-spacer" />}
          <button type="button" draggable={!disabled} onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(LIBRARY_DRAG_TYPE, JSON.stringify({ kind: 'folder', id: folder.id, revision: folder.revision })) }} aria-current={!trash && selected === folder.id ? 'page' : undefined} title={folder.name} onClick={() => onSelect(folder.id)}>{selected === folder.id ? <FolderOpen size={15} /> : <Folder size={15} />}<span>{folder.name}</span></button>
          <LibraryMenu label={`${t.details}: ${folder.name}`} actions={[
            { key: 'new', label: t.newFolder, disabled, run: () => onNew(folder.id) },
            { key: 'rename', label: t.rename, disabled, run: () => onRename(folder) },
            { key: 'move', label: t.moveFolder, disabled, run: () => onMove(folder) },
            { key: 'up', label: t.orderUp, disabled: disabled || index <= 0, run: () => onReorder(folder, -1) },
            { key: 'down', label: t.orderDown, disabled: disabled || index >= length - 1, run: () => onReorder(folder, 1) },
            { key: 'delete', label: t.folderDelete, disabled, danger: true, run: () => onDelete(folder) },
          ]} />
        </div>
      })}</div>
    </nav>
    <button type="button" className="library-trash-nav" aria-current={trash ? 'page' : undefined} onClick={() => onSelect(undefined, true)}><Trash2 size={16} /><span className="selection-label">{t.trash}</span></button>
  </aside>
}
