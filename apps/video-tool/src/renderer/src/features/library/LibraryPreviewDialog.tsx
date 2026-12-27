import { AudioLines, Bookmark, Copy, Download, File, FileText, ImageOff, Pencil, X } from 'lucide-react'
import { AvailableDirectorSourceActions, type DirectorSourceApi } from '../director/DirectorSourceActions'
import { directorError } from '../director/directorUi'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { ModalSurface } from '../../components/ModalSurface'
import type { LibraryPreview, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { LibraryPreviewController } from './LibraryQueryController'
import { libraryCopy, libraryError } from './libraryCopy'
import { formatLibraryBytes } from './libraryPresentation'
import { libraryPreviewFailure } from './libraryPreviewStatus'

export function LibraryPreviewDialog({ controller, api, language, openerRef, onCopy, onEdit, onExport, onSaveTemplate }: Readonly<{
  controller: LibraryPreviewController; api: WorkbenchLibraryApi & Partial<DirectorSourceApi>; language: 'zh' | 'en'; openerRef: RefObject<HTMLElement | null>
  onCopy(value: string): Promise<void>; onEdit(preview: LibraryPreview): void; onExport(entryId: string, placementId: string): Promise<unknown>
  onSaveTemplate?(preview: LibraryPreview, target: { entryId: string; placementId: string }): void
}>) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const t = libraryCopy[language], id = useId(), closeRef = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false), [actionError, setActionError] = useState(''), [mediaFailed, setMediaFailed] = useState(false)
  const generation = useRef(0)
  const targetKey = state.target ? `${state.target.entryId}:${state.target.placementId}` : ''
  useEffect(() => { generation.current += 1; setBusy(false); setActionError(''); setMediaFailed(false); return () => { generation.current += 1 } }, [targetKey])
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return
    const token = generation.current
    setBusy(true); setActionError('')
    try { await action() } catch (error) { if (token === generation.current) setActionError(libraryError(error, language)) }
    finally { if (token === generation.current) setBusy(false) }
  }
  const [usage,inspect] = useState<import('../../../../shared/workbench/libraryContracts').LibraryUsage>()
  useEffect(()=>inspect(undefined),[targetKey])
  const selectedUsage = usage && usage.selection.entryId===state.target?.entryId && usage.selection.placementId===state.target?.placementId ? usage : undefined
  const updateOriginal = (action:'replace'|'relink') => void act(async()=>{
    if (!selectedUsage) return
    const result = await api.changeLibraryOriginal({...selectedUsage.selection,action,fingerprint:selectedUsage.fingerprint})
    if (!result.cancelled && controller.snapshot().target===state.target) { inspect(undefined); retryPreview() }
  })
  const preview = state.preview
  const failure = preview ? libraryPreviewFailure(preview, mediaFailed, t) : undefined
  const retryPreview = () => { const target = state.target; if (target) { setMediaFailed(false); void controller.open(target.entryId, target.placementId) } }
  const exportOriginal = () => { const target = state.target; if (target) void act(() => onExport(target.entryId, target.placementId)) }
  const copy = () => { const target = state.target; if (target) void act(async () => { const result = await api.copyWorkbenchLibrary(target.entryId, target.placementId); await onCopy(result.value) }) }
  const close = () => {
    if (preview?.entry.source.kind !== 'director_export') { controller.close(); return }
    void workspaceLeaveBarrier.prepare('navigation').then(() => controller.close()).catch((error) => setActionError(directorError(error, language)))
  }
  return <ModalSurface open={Boolean(state.target)} portal labelledBy={id} onClose={close} openerRef={openerRef} initialFocusRef={closeRef} backdropClassName="library-modal-backdrop" surfaceClassName="library-preview-dialog">
    <header className="library-dialog-header"><div><small>{t.previewOriginal}</small><h2 id={id}>{preview?.entry.title ?? t.preview}</h2></div><button ref={closeRef} aria-label={t.close} type="button" className="icon-button" onClick={close}><X size={20} /></button></header>
    <div className="library-preview-body" aria-busy={state.loading}>
      {state.loading ? <p role="status">{t.preparing}</p> : state.error ? <div role="alert"><p>{t.previewFailed}</p><button className="secondary-button" type="button" onClick={() => { const target = state.target; if (target) void controller.open(target.entryId, target.placementId) }}>{t.retry}</button></div> : preview ? <>
        {preview.warning === 'remote-content' ? <p className="library-notice">{t.remoteWarning}</p> : null}
        {failure ? <div role="alert" className="library-notice"><ImageOff aria-hidden="true" size={24} /><span>{failure}</span><button type="button" className="secondary-button" onClick={retryPreview}>{t.retry}</button></div> : preview.text !== undefined ? <pre className="library-text-preview">{preview.text}</pre> : preview.kind === 'image' && preview.mediaUrl ? <img key={preview.mediaUrl} className="library-preview-image" src={preview.mediaUrl} alt={preview.entry.title} onError={() => setMediaFailed(true)} /> : preview.kind === 'video' && preview.mediaUrl ? <video key={preview.mediaUrl} className="library-preview-video" src={preview.mediaUrl} controls playsInline preload="metadata" onError={() => setMediaFailed(true)} /> : preview.kind === 'audio' && preview.mediaUrl ? <div className="library-audio-preview"><AudioLines aria-hidden="true" size={40} /><audio key={preview.mediaUrl} src={preview.mediaUrl} controls preload="metadata" onError={() => setMediaFailed(true)} /></div> : <div className="library-file-preview"><File aria-hidden="true" size={52} /><p>{t.downloadOnly}</p></div>}
        <dl className="library-metadata"><div><dt>{t.format}</dt><dd>{preview.entry.mimeType ?? t[preview.kind]}</dd></div><div><dt>{t.content}</dt><dd>{formatLibraryBytes(preview.entry.sizeBytes)}</dd></div>{preview.entry.width && preview.entry.height ? <div><dt>{t.dimensions}</dt><dd>{preview.entry.width} × {preview.entry.height}</dd></div> : null}<div><dt>{t.created}</dt><dd>{new Date(preview.entry.createdAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}</dd></div></dl>
      </> : null}
    </div>
    {preview?.entry.source.kind === 'director_export' ? <div className="library-dialog-footer"><AvailableDirectorSourceActions api={api} exportId={preview.entry.source.exportId} language={language} /></div> : null}
    {actionError ? <p role="alert" className="library-dialog-error">{actionError}</p> : null}
    {selectedUsage && <section className="library-usage">
      <strong>{language==='zh'?'当前工程内已登记的引用':'Registered references in this project'} · {selectedUsage.locations.length}</strong>
      <ul>{selectedUsage.locations.map((row,index)=><li key={index}>{row.kind} · {row.ownerId} · {row.referenceId}</li>)}</ul>
      {selectedUsage.writable ? <>
        <p>{language==='zh'?'替换保留库条目，已冻结的副本和历史版本继续使用原件。重新关联需选择内容完全相同的文件。':'Replace the library original while preserving frozen copies. Relinking requires identical content.'}</p>
        <button className="secondary-button" type="button" disabled={busy} onClick={()=>updateOriginal('replace')}>{language==='zh'?'替换库中原件':'Replace original'}</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={()=>updateOriginal('relink')}>{language==='zh'?'重新关联原件':'Relink original'}</button>
      </> : <p>{language==='zh'?'仅支持单一位置的本地托管原件。':'Only standalone local originals can be changed.'}</p>}
    </section>}
    <footer className="library-dialog-footer">
      {state.target && <button type="button" className="secondary-button" disabled={busy} onClick={()=>void act(async()=>{
        const target=state.target!
        if(selectedUsage) {inspect(undefined);return}
        const value=await api.inspectLibraryUsage(target.entryId,target.placementId)
        if(controller.snapshot().target===target) inspect(value)
      })}>{language==='zh'?'引用与替换':'References'}</button>}
      {preview?.text !== undefined ? <><button type="button" disabled={busy} className="secondary-button" onClick={copy}><Copy size={15} />{t.copy}</button><button type="button" disabled={busy} className="secondary-button" onClick={() => { close(); onEdit(preview) }}><Pencil size={15} />{t.editCopy}</button></> : preview?.warning === 'remote-content' ? <button type="button" disabled={busy} className="secondary-button" onClick={copy}><Copy size={15} />{t.copyLink}</button> : null}
      {preview?.text !== undefined && state.target && onSaveTemplate ? <button type="button" disabled={busy} className="secondary-button" onClick={() => { const target = state.target; if (target) { close(); onSaveTemplate(preview, target) } }}><Bookmark size={15} />{language === 'zh' ? '保存为提示词模板' : 'Save as prompt template'}</button> : null}
      <button type="button" disabled={!preview || preview.entry.availability === 'missing' || busy} className="primary-button" onClick={exportOriginal}><span className="action-label"><Download size={15} />{t.export}</span></button>
    </footer>
  </ModalSurface>
}
