import type { WorkflowDocument } from '@hoodmagic/video-core'
import { PopoverSurface } from '../../components/PopoverSurface'
import { Archive, ArrowUpRight, FolderOpen, Import, X } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { CanvasProjectExportInspection, PendingCanvasProjectExport, PortableProjectApi, PortableProjectInspection, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { ModalSurface } from '../../components/ModalSurface'
import { FrozenProjectExportPanel } from './FrozenProjectExportPanel'
import { InspectedProjectImportPanel } from './InspectedProjectImportPanel'
import { PendingProjectExportPanel } from './PendingProjectExportPanel'
import { ProjectTransferMeter } from './ProjectTransferSummary'
import { ProjectCommandMenuContext } from './ProjectCommandMenuContext'
import { projectBytes, projectCopy, projectError } from './projectUi'
import './projects.css'

type Selection = { kind: 'import'; value: PortableProjectInspection } | { kind: 'export'; value: CanvasProjectExportInspection } | { kind: 'pending'; value: PendingCanvasProjectExport }

export function ProjectTransferManager({ api, language, onPublished, onOpenCanvas, exportAction, currentCanvas, onImported }: Readonly<{
  api: PortableProjectApi; language: 'zh' | 'en'; onPublished(): Promise<void>; onOpenCanvas(id: string): Promise<void>
  exportAction?: ReactNode
  currentCanvas?: { workspaceItemId: string; workflowId: string; title?: string; flushWorkflow(): Promise<WorkflowDocument> }
  onImported?(result: Awaited<ReturnType<PortableProjectApi['publishCanvasProject']>>): void
}>) {
  const c = projectCopy(language), titleId = useId(), menuId = useId(), opener = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuItems = useRef<HTMLDivElement>(null)
  const focusLast = useRef(false)
  const selectCommand = () => {
    setMenuOpen(false)
    opener.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!menuOpen) return
    const items = [...(menuItems.current?.querySelectorAll<HTMLElement>('button[role="menuitem"]:not(:disabled)') ?? [])].filter(item => item.getClientRects().length > 0)
    const item = focusLast.current ? items.at(-1) : items[0]
    item?.focus({ preventScroll: true })
    focusLast.current = false
  }, [menuOpen])
  const target = useRef(currentCanvas); target.current = currentCanvas
  const [importDestination, setImportDestination] = useState<'new_canvas' | 'current_canvas'>('new_canvas')
  const capturedCanvas = useRef(currentCanvas)
  const [destinationTitle, setDestinationTitle] = useState('')
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'import' | 'records'>('records')
  const [selection, setSelection] = useState<Selection>()
  const [imports, setImports] = useState<readonly PortableProjectInspection[]>([])
  const [exports, setExports] = useState<readonly CanvasProjectExportInspection[]>([])
  const [pendingExports, setPendingExports] = useState<readonly PendingCanvasProjectExport[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const life = useRef({ alive: true, generation: 0, busy: false, cancelling: false, cancelled: false, load: 0 })
  const inspectionWork = useRef<Promise<PortableProjectInspection | undefined> | undefined>(undefined)
  const pending = useRef<Parameters<PortableProjectApi['inspectCanvasProject']>[0] | undefined>(undefined)
  useEffect(() => { life.current.alive = true; ++life.current.generation; return () => { life.current.alive = false; ++life.current.generation } }, [])
  const own = (generation: number) => life.current.alive && generation === life.current.generation
  const onBusy = (active: boolean) => { life.current.busy = active; if (life.current.alive) setBusy(active) }
  const refresh = useCallback(async () => {
    const sequence = ++life.current.load
    if (life.current.alive) { setLoading(true); setError('') }
    try {
      const [nextImports, nextExports, nextPending] = await Promise.all([api.listCanvasProjectImports(), api.listCanvasProjectExports(), api.listPendingCanvasProjectExports()])
      if (life.current.alive && sequence === life.current.load) { setImports(nextImports); setExports(nextExports); setPendingExports(nextPending) }
    } catch { if (life.current.alive && sequence === life.current.load) setError(projectCopy(language).loadFailed) }
    finally { if (life.current.alive && sequence === life.current.load) setLoading(false) }
  }, [api, language])
  useEffect(() => { if (open && mode === 'records' && !selection) void refresh() }, [open, mode, selection, refresh])
  useEffect(() => api.onProjectTransferProgress((value) => { if (life.current.alive && value.operationId === pending.current?.operationId) setProgress(value) }), [api])
  const close = () => { if (!life.current.busy && !life.current.cancelling) setOpen(false) }
  const back = () => { if (!life.current.busy) { setSelection(undefined); setProgress(undefined); setError('') } }
  const inspect = async (format: 'folder' | 'zip', retry = false) => {
    if (life.current.busy) return
    const generation = life.current.generation
    let request = retry ? pending.current : undefined
    life.current.cancelled = false
    onBusy(true); setError(''); setProgress(undefined)
    try {
      if (!request) {
        const captured = capturedCanvas.current
        const destination = importDestination === 'current_canvas' && captured ? await (async () => {
          if (target.current?.workflowId !== captured.workflowId) throw Object.assign(new Error('Canvas owner changed before import.'), { code: 'project_target_changed' })
          const saved = await captured.flushWorkflow()
          if (!own(generation) || target.current?.workflowId !== captured.workflowId || saved.id !== captured.workflowId || saved.projectId !== captured.workspaceItemId) throw Object.assign(new Error('Canvas owner changed before import.'), { code: 'project_target_changed' })
          setDestinationTitle(captured.title || saved.name || c.currentCanvas)
          return { kind: 'current_canvas' as const, workspaceItemId: saved.projectId, workflowId: saved.id, expectedRevision: saved.revision }
        })() : { kind: 'new_canvas' as const }
        if (!own(generation) || life.current.cancelled) return
        request = { operationId: crypto.randomUUID(), format, destination }
        pending.current = request
      }
      const acceptedRequest = request
      const work = (async () => {
        const accepted = await api.getCanvasProjectImport(acceptedRequest.operationId)
        if (!own(generation) || life.current.cancelled) return undefined
        return accepted ?? api.inspectCanvasProject(acceptedRequest)
      })()
      inspectionWork.current = work
      const value = await work
      if (own(generation) && !life.current.cancelled) {
        if (value) setSelection({ kind: 'import', value })
        else pending.current = undefined
      }
    } catch (error) {
      const accepted = request ? await api.getCanvasProjectImport(request.operationId).catch(() => undefined) : undefined
      if (own(generation) && !life.current.cancelled) { if (accepted) setSelection({ kind: 'import', value: accepted }); else setError(projectError(error, language)) }
    } finally { inspectionWork.current = undefined; if (own(generation) && !life.current.cancelling) onBusy(false) }
  }
  const cancel = async () => {
    if (!pending.current || life.current.cancelling) return
    const generation = life.current.generation, id = pending.current.operationId
    life.current.cancelling = true; life.current.cancelled = true; onBusy(true)
    try {
      await api.cancelProjectTransfer(id).catch(() => undefined)
      await inspectionWork.current?.catch(() => undefined)
      await api.cancelProjectTransfer(id)
      const value = await api.getCanvasProjectImport(id)
      if (own(generation)) { if (value) setSelection({ kind: 'import', value }); else { pending.current = undefined; setProgress(undefined) } }
    } catch (error) { if (own(generation)) setError(projectError(error, language)) }
    finally { life.current.cancelling = false; if (own(generation)) onBusy(false) }
  }
  const resume = async (kind: 'import' | 'export', id: string) => {
    if (life.current.busy) return
    const generation = life.current.generation
    onBusy(true); setError('')
    try {
      if (kind === 'import') { const value = await api.getCanvasProjectImport(id); if (value && own(generation)) setSelection({ kind, value }); else if (own(generation)) setError(c.loadFailed) }
      else { const value = await api.getCanvasProjectExport(id); if (value && own(generation)) setSelection({ kind, value }); else if (own(generation)) setError(c.loadFailed) }
    } catch (error) { if (own(generation)) setError(projectError(error, language)) }
    finally { if (own(generation)) onBusy(false) }
  }
  const finishOpenCanvas = async (id: string) => { await onOpenCanvas(id); if (life.current.alive) { onBusy(false); setSelection(undefined); setOpen(false) } }
  return <>
    <div className="canvas-project-menu action-menu">
      <button ref={opener} type="button" className="action-menu-trigger" aria-label={c.projects} aria-haspopup="menu" aria-controls={menuId} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        focusLast.current = event.key === 'ArrowUp'
        setMenuOpen(true)
      }}><FolderOpen size={15} aria-hidden="true" /><span>{c.projects}</span></button>
      <PopoverSurface open={menuOpen} id={menuId} anchor={opener} onClose={() => setMenuOpen(false)} label={c.projects} role="menu" className="action-menu-popover project-command-menu">
        <ProjectCommandMenuContext.Provider value={{ opener, select: selectCommand }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Delegates keyboard navigation from the native menuitem descendants, not from this wrapper. */}
        <div className="project-command-list" ref={menuItems} onKeyDown={(event) => {
          // Export dialogs are portals: their React events still bubble through this list.
          if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === 'Tab') { selectCommand(); return }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          event.preventDefault(); event.stopPropagation()
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button[role="menuitem"]:not(:disabled)')).filter(item => item.getClientRects().length > 0)
          const index = buttons.indexOf(document.activeElement as HTMLElement)
          buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
        }}>
          <button type="button" role="menuitem" className="action-menu-item" disabled={!currentCanvas || busy} onClick={() => { selectCommand(); capturedCanvas.current = currentCanvas; setDestinationTitle(currentCanvas?.title || c.currentCanvas); pending.current = undefined; setImportDestination('current_canvas'); setMode('import'); setSelection(undefined); setOpen(true) }}>{c.mergeProject}</button>
          <button type="button" role="menuitem" className="action-menu-item" onClick={() => { selectCommand(); pending.current = undefined; setImportDestination('new_canvas'); setMode('import'); setSelection(undefined); setOpen(true) }}>{c.importProject}</button>
          {exportAction}
          <button type="button" role="menuitem" className="action-menu-item" onClick={() => { selectCommand(); setMode('records'); setSelection(undefined); setOpen(true) }}>{c.records}</button>
        </div>
        </ProjectCommandMenuContext.Provider>
      </PopoverSurface>
    </div>
    <ModalSurface open={open} portal labelledBy={titleId} openerRef={opener} backdropClassName="modal-backdrop project-transfer-backdrop" surfaceClassName="project-transfer-panel" onClose={close}>
      <header><h2 id={titleId}>{selection?.kind === 'export' || selection?.kind === 'pending' ? c.exportProject : selection?.kind === 'import' || mode === 'import' ? (selection?.kind === 'import' ? selection.value.destination?.kind === 'current_canvas' : importDestination === 'current_canvas') ? c.mergeProject : c.importProject : c.records}</h2><button type="button" className="project-transfer-close" aria-label={c.close} disabled={busy} onClick={close}><X size={18} /></button></header>
      <div className="project-transfer-body">
      {selection?.kind === 'pending' ? <PendingProjectExportPanel key={selection.value.request.operationId} api={api} pending={selection.value} language={language} onBusy={onBusy} onReady={(value) => setSelection({ kind: 'export', value })} onBack={back} /> : selection?.kind === 'export' ? <FrozenProjectExportPanel key={selection.value.operationId} api={api} initial={selection.value} language={language} onBusy={onBusy} onChanged={(value) => setSelection({ kind: 'export', value })} onClose={back} /> : selection?.kind === 'import' ? <InspectedProjectImportPanel key={selection.value.operationId} api={api} initial={selection.value} language={language} destinationTitle={mode === 'import' ? destinationTitle : c.currentCanvas} onBusy={onBusy} onChanged={(value) => setSelection({ kind: 'import', value })} onPublished={onPublished} {...(onImported ? { onImported } : {})} onOpenCanvas={finishOpenCanvas} onBack={mode === 'import' ? close : back} /> : <>
        {mode === 'import' && importDestination === 'current_canvas' ? <p className="project-transfer-target">{c.importTarget}: <strong>{destinationTitle}</strong></p> : null}
        <div className="project-transfer-actions"><button type="button" className="primary-button" disabled={busy} onClick={() => void inspect('zip')}><span className="action-label"><Archive size={15} />{c.chooseZip}</span></button></div>
        <details className="project-transfer-options"><summary>{c.moreOptions}</summary><button type="button" className="secondary-button" disabled={busy} onClick={() => void inspect('folder')}><FolderOpen size={15} />{c.chooseFolder}</button><p className="project-transfer-help">{c.importNote}</p></details>
        <ProjectTransferMeter progress={progress} language={language} busy={busy} />
        {busy && pending.current ? <button type="button" className="secondary-button" disabled={life.current.cancelling} onClick={() => void cancel()}>{c.cancel}</button> : null}
        {error ? <div role="alert" className="project-transfer-error">{error}<div className="project-transfer-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => void refresh()}>{c.records}</button>{pending.current ? <button type="button" className="secondary-button" disabled={busy} onClick={() => { const request = pending.current; if (request) void inspect(request.format, true) }}>{c.retry}</button> : null}</div></div> : null}
        {mode === 'records' ? <div className="project-transfer-records" aria-busy={loading}>
          <h3>{c.imports}</h3>
          {!imports.length && !loading && !error ? <p className="project-transfer-empty">{c.emptyImports}</p> : null}
          {imports.map((item) => <button type="button" className="project-transfer-record" key={item.operationId} disabled={busy || item.state === 'cancelled'} onClick={() => void resume('import', item.operationId)}><Import size={16} /><span><strong>{item.title}</strong><small>{item.published ? c.created : item.state === 'cancelled' ? c.cancelled : c.resume} · {item.nodeCount} {c.nodes} · {projectBytes(item.originalBytes, language)}</small></span><ArrowUpRight size={15} /></button>)}
          <h3>{c.exports}</h3>
          {!exports.length && !pendingExports.length && !loading && !error ? <p className="project-transfer-empty">{c.emptyExports}</p> : null}
          {pendingExports.map((item) => <button type="button" className="project-transfer-record" key={item.request.operationId} disabled={busy} onClick={() => setSelection({ kind: 'pending', value: item })}><Archive size={16} /><span><strong>{item.title}</strong><small>{c.capturePending} · {c.revision} {item.request.expectedRevision}</small></span><ArrowUpRight size={15} /></button>)}
          {exports.map((item) => <button type="button" className="project-transfer-record" key={item.operationId} disabled={busy || item.state === 'cancelled'} onClick={() => void resume('export', item.operationId)}><Archive size={16} /><span><strong>{item.title}</strong><small>{item.state === 'completed' ? c.saved : item.state === 'cancelled' ? c.cancelled : c.resume} · {c.revision} {item.graphRevision} · {projectBytes(item.totalBytes, language)}</small></span><ArrowUpRight size={15} /></button>)}
        </div> : <footer className="project-transfer-footer"><button type="button" className="secondary-button" disabled={busy} onClick={close}>{c.cancel}</button><span /><button type="button" className="primary-button" disabled><span className="action-label">{importDestination === 'current_canvas' ? c.importAction : c.openAction}</span></button></footer>}
      </>}
      </div>
    </ModalSurface>
  </>
}
