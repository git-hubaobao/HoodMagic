import { FormSelect } from '../../components/FormSelect'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import type { LibraryConnectionSummary, LibraryFolder, LibraryFolderImpact, LibraryMutation, LibraryScope, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { ModalSurface } from '../../components/ModalSurface'
import { LibraryQueryController } from './LibraryQueryController'
import { canMoveFolder, flattenedFolders, folderPath, selectionMutation, type LibraryRow } from './libraryPresentation'
import { libraryCopy, libraryError } from './libraryCopy'

export type LibraryAction = Readonly<{ id: string } & (
  | { kind: 'create-folder'; scope: LibraryScope; parentId: string | null }
  | { kind: 'rename-entry'; row: LibraryRow }
  | { kind: 'rename-folder' | 'move-folder' | 'delete-folder'; folder: LibraryFolder }
  | { kind: 'move' | 'trash' | 'upload'; rows: readonly LibraryRow[] }
)>

export function LibraryMutationDialog({ action, api, controller, folders, connections, language, openerRef, onClose, onDone }: Readonly<{
  action: LibraryAction; api: WorkbenchLibraryApi; controller: LibraryQueryController; folders: readonly LibraryFolder[]; connections: readonly LibraryConnectionSummary[]
  language: 'zh' | 'en'; openerRef: RefObject<HTMLElement | null>; onClose(): void; onDone(action: LibraryAction): void
}>) {
  const t = libraryCopy[language], titleId = useId(), inputRef = useRef<HTMLInputElement>(null), cancelRef = useRef<HTMLButtonElement>(null)
  const [name, setName] = useState(action.kind === 'rename-entry' ? action.row.entry.title : 'folder' in action ? action.folder.name : '')
  const [folderId, setFolderId] = useState<string | null>(action.kind === 'move-folder' ? action.folder.parentId : null)
  const [connectionId, setConnectionId] = useState(connections.find((item) => item.enabled && !item.archived)?.id ?? '')
  const [destinationFolders, setDestinationFolders] = useState<readonly LibraryFolder[]>(folders)
  const [mode, setMode] = useState<'move_to_root' | 'trash_contents'>('move_to_root')
  const [impact, setImpact] = useState<LibraryFolderImpact>(), [loading, setLoading] = useState(false), [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const current = useRef({ alive: true, generation: 0, busy: false })
  const operation = useRef<string | undefined>(undefined)
  const needsName = ['create-folder', 'rename-entry', 'rename-folder'].includes(action.kind)
  const needsFolder = ['move', 'move-folder', 'upload'].includes(action.kind)
  useEffect(() => {
    current.current.alive = true
    const token = ++current.current.generation
    setError('')
    if (action.kind === 'delete-folder') setImpact(undefined)
    if (action.kind === 'upload') setDestinationFolders([])
    const job = action.kind === 'delete-folder' ? api.getWorkbenchFolderImpact(action.folder.id).then((value) => { if (current.current.alive && token === current.current.generation) setImpact(value) }) : action.kind === 'upload' && connectionId ? api.listWorkbenchLibrary({ scope: { kind: 'cloud', connectionId }, limit: 1 }).then((page) => { if (current.current.alive && token === current.current.generation) setDestinationFolders(page.folders) }) : Promise.resolve()
    setLoading(action.kind === 'delete-folder' || action.kind === 'upload')
    void job.catch((failure: unknown) => { if (current.current.alive && token === current.current.generation) setError(libraryError(failure, language)) }).finally(() => { if (current.current.alive && token === current.current.generation) setLoading(false) })
    return () => { current.current.alive = false; current.current.generation += 1 }
  }, [action.id, connectionId, reload])
  const changed = () => { operation.current = undefined; setError('') }
  const close = () => { if (!current.current.busy) onClose() }
  const title = action.kind === 'create-folder' ? t.newFolder : action.kind.startsWith('rename') ? t.rename : action.kind === 'delete-folder' ? t.folderDelete : action.kind === 'trash' ? t.trashTitle : action.kind === 'upload' ? t.upload : t.move
  const submit = async () => {
    if (current.current.busy || loading || (needsName && !name.trim()) || (action.kind === 'delete-folder' && !impact) || (action.kind === 'upload' && !connectionId)) return
    current.current.busy = true; setBusy(true); setError('')
    const operationId = operation.current ??= crypto.randomUUID()
    try {
      if (action.kind === 'upload') {
        const request = { operationId, entryIds: action.rows.map((row) => row.entry.id), connectionId, folderId }
        await controller.run(operationId, () => api.uploadWorkbenchLibrary(request))
      } else {
        let mutation: LibraryMutation
        switch (action.kind) {
          case 'create-folder': mutation = { operationId, type: 'create_folder', scope: action.scope, parentId: action.parentId, name }; break
          case 'rename-entry': mutation = { operationId, type: 'rename_entry', entryId: action.row.entry.id, expectedRevision: action.row.entry.revision, title: name }; break
          case 'rename-folder': mutation = { operationId, type: 'rename_folder', folderId: action.folder.id, expectedRevision: action.folder.revision, name }; break
          case 'move-folder': mutation = { operationId, type: 'move_folder', folderId: action.folder.id, expectedRevision: action.folder.revision, parentId: folderId, position: destinationFolders.filter((folder) => folder.parentId === folderId).length }; break
          case 'delete-folder': mutation = { operationId, type: 'delete_folder', folderId: action.folder.id, expectedRevision: impact!.revision, mode, confirmedPlacementCount: impact!.placementCount, expectedImpactFingerprint: impact!.fingerprint }; break
          case 'move': mutation = { operationId, type: 'move_placements', ...selectionMutation(action.rows), folderId }; break
          case 'trash': mutation = { operationId, type: 'trash_placements', ...selectionMutation(action.rows) }; break
        }
        await controller.run(operationId, () => api.mutateWorkbenchLibrary(mutation))
      }
      if (current.current.alive) { onDone(action); onClose() }
    } catch (failure) { if (current.current.alive) setError(libraryError(failure, language)) }
    finally { current.current.busy = false; if (current.current.alive) setBusy(false) }
  }
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={needsName ? inputRef : cancelRef} openerRef={openerRef} onClose={close} backdropClassName="library-modal-backdrop" surfaceClassName="library-action-dialog">
    <header className="library-dialog-header"><h2 id={titleId}>{title}</h2><button type="button" disabled={busy} className="icon-button" aria-label={t.close} onClick={close}><X size={18} /></button></header>
    <form aria-busy={busy || loading} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      {needsName ? <label className="field"><span>{t.name}</span><input ref={inputRef} value={name} maxLength={240} readOnly={busy} required onChange={(event) => { changed(); setName(event.target.value) }} /></label> : null}
      {action.kind === 'upload' ? <label className="field"><span>{t.connection}</span><FormSelect value={connectionId} disabled={busy} onChange={(event) => { changed(); setFolderId(null); setConnectionId(event.target.value) }}><option value="" disabled>{t.connection}</option>{connections.filter((item) => item.enabled && !item.archived).map((connection) => <option key={connection.id} value={connection.id}>{connection.name} · {connection.bucket}</option>)}</FormSelect><small>{t.cloudHint}</small></label> : null}
      {needsFolder ? <label className="field"><span>{t.moveTo}</span><FormSelect disabled={busy || loading} value={folderId ?? ''} onChange={(event) => { changed(); setFolderId(event.target.value || null) }}><option value="">{t.root}</option>{flattenedFolders(destinationFolders).filter(({ folder }) => action.kind !== 'move-folder' || canMoveFolder(destinationFolders, action.folder.id, folder.id)).map(({ folder, depth }) => <option key={folder.id} value={folder.id}>{'　'.repeat(Math.min(depth, 8))}{folder.name}</option>)}</FormSelect></label> : null}
      {'rows' in action ? <div className="library-selection-summary"><strong>{action.rows.length} {t.items}</strong><p>{action.rows.slice(0, 4).map((row) => row.entry.title).join(' · ')}{action.rows.length > 4 ? ' …' : ''}</p></div> : null}
      {action.kind === 'trash' ? <p>{t.trashHint}</p> : null}
      {action.kind === 'delete-folder' ? <><p>{action.folder.name}</p><p>{t.folderDeleteHint}</p>{impact ? <p>{t.affected}: {impact.placementCount} · {t.childFolders}: {impact.childFolderCount}</p> : <p role="status">{t.preparing}</p>}<label className="library-radio"><input type="radio" name={`${titleId}-delete`} checked={mode === 'move_to_root'} onChange={() => { changed(); setMode('move_to_root') }} disabled={busy} />{t.keepContents}</label><label className="library-radio"><input type="radio" name={`${titleId}-delete`} checked={mode === 'trash_contents'} onChange={() => { changed(); setMode('trash_contents') }} disabled={busy} />{t.trashContents}</label></> : null}
      {error ? <p role="alert" className="library-dialog-error">{error}{action.kind === 'delete-folder' || action.kind === 'upload' ? <button className="secondary-button" type="button" disabled={busy || loading} onClick={() => { operation.current = undefined; setReload(reload + 1) }}>{t.refresh}</button> : null}</p> : null}
      <footer className="library-dialog-footer"><button ref={cancelRef} type="button" className="secondary-button" disabled={busy} onClick={close}>{t.cancel}</button><button type="submit" className="primary-button" disabled={busy || loading || (needsName && !name.trim()) || (action.kind === 'delete-folder' && !impact) || (action.kind === 'upload' && !connectionId)}><span className="action-label">{busy ? t.registering : t.confirm}</span></button></footer>
    </form>
  </ModalSurface>
}
