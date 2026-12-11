import { Archive, X } from 'lucide-react'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasProjectExportInspection, CanvasProjectExportRequest, PortableProjectApi, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { ModalSurface } from '../../components/ModalSurface'
import { FrozenProjectExportPanel } from './FrozenProjectExportPanel'
import { ProjectTransferMeter } from './ProjectTransferSummary'
import { ProjectCommandMenuContext } from './ProjectCommandMenuContext'
import { projectCopy, projectError } from './projectUi'
import './projects.css'

export function CanvasProjectExportButton({ api, language, workspaceItemId, flushWorkflow }: Readonly<{
  api: PortableProjectApi; language: 'zh' | 'en'; workspaceItemId: string; flushWorkflow(): Promise<WorkflowDocument>
}>) {
  const c = projectCopy(language), titleId = useId()
  const menu = useContext(ProjectCommandMenuContext)
  const opener = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<'zip' | 'folder'>('zip')
  const [inspection, setInspection] = useState<CanvasProjectExportInspection>()
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const life = useRef({ generation: 0, alive: true, busy: false, cancelling: false, cancelled: false })
  const pending = useRef<CanvasProjectExportRequest | undefined>(undefined)
  const owner = useRef(workspaceItemId); owner.current = workspaceItemId
  const flush = useRef(flushWorkflow); flush.current = flushWorkflow
  useEffect(() => {
    const capturedOwner = workspaceItemId
    life.current.alive = true; ++life.current.generation
    const unsubscribe = api.onProjectTransferProgress((value) => { if (life.current.alive && owner.current === capturedOwner && value.operationId === pending.current?.operationId) setProgress(value) })
    return () => { life.current.alive = false; ++life.current.generation; unsubscribe() }
  }, [api, workspaceItemId])
  const own = (generation: number, capturedOwner: string) => life.current.alive && generation === life.current.generation && owner.current === capturedOwner
  const setOperationBusy = (value: boolean) => { life.current.busy = value; if (life.current.alive) setBusy(value) }
  const close = () => { if (!life.current.busy && !life.current.cancelling) setOpen(false) }
  const prepare = async () => {
    if (life.current.busy) return
    const generation = life.current.generation, capturedOwner = workspaceItemId
    life.current.cancelled = false; setOperationBusy(true); setError('')
    try {
      // On retry, query the exact accepted snapshot before attempting capture again.
      let request = pending.current
      if (!request) {
        const saved = await flush.current()
        if (!own(generation, capturedOwner) || life.current.cancelled) return
        if (saved.projectId !== capturedOwner) throw new Error('Canvas owner changed before export.')
        request = { operationId: crypto.randomUUID(), workspaceItemId: capturedOwner, expectedRevision: saved.revision, format }
        pending.current = request
      }
      const existing = await api.getCanvasProjectExport(request.operationId)
      if (!own(generation, capturedOwner) || life.current.cancelled) return
      const result = existing ?? await api.prepareCanvasProjectExport(request)
      if (own(generation, capturedOwner)) setInspection(result)
    } catch (error) {
      const accepted = pending.current ? await api.getCanvasProjectExport(pending.current.operationId).catch(() => undefined) : undefined
      if (own(generation, capturedOwner)) { if (accepted) setInspection(accepted); else setError(projectError(error, language)) }
    } finally { if (own(generation, capturedOwner)) setOperationBusy(false) }
  }
  const cancelPreparation = async () => {
    if (life.current.cancelling) return
    life.current.cancelled = true; life.current.cancelling = true
    try {
      if (pending.current) {
        await api.cancelProjectTransfer(pending.current.operationId)
        const accepted = await api.getCanvasProjectExport(pending.current.operationId)
        if (life.current.alive && accepted) setInspection(accepted)
      }
    } catch (error) { if (life.current.alive) setError(projectError(error, language)) }
    finally { life.current.cancelling = false }
  }
  const restart = async () => {
    if (life.current.busy) return
    setOperationBusy(true)
    try {
      if (pending.current) await api.cancelProjectTransfer(pending.current.operationId)
      if (!life.current.alive) return
      pending.current = undefined; setInspection(undefined); setProgress(undefined); setError('')
    } catch (error) { if (life.current.alive) setError(projectError(error, language)) }
    finally { setOperationBusy(false) }
  }
  return <>
    <button
      type="button"
      role={menu ? 'menuitem' : undefined}
      className={menu ? 'action-menu-item' : 'canvas-project-action'}
      aria-label={c.exportProject}
      title={c.exportProject}
      onClick={(event) => {
        opener.current = menu?.opener.current ?? event.currentTarget
        menu?.select()
        setOpen(true)
      }}
    >
      {menu ? null : <Archive size={15} aria-hidden="true" />}
      <span>{c.exportProject}</span>
    </button>
    <ModalSurface open={open} portal labelledBy={titleId} openerRef={opener} backdropClassName="modal-backdrop project-transfer-backdrop" surfaceClassName="project-transfer-panel" onClose={close}>
      <header><h2 id={titleId}>{c.exportProject}</h2><button type="button" className="project-transfer-close" aria-label={c.close} onClick={close} disabled={busy}><X size={18} /></button></header>
      <div className="project-transfer-body">
      {inspection ? <FrozenProjectExportPanel key={inspection.operationId} api={api} initial={inspection} language={language} onBusy={setOperationBusy} onChanged={setInspection} onClose={close} /> : <>
        <details className="project-transfer-options"><summary>{c.moreOptions}</summary><fieldset className="project-transfer-tabs" aria-label={c.format}><button type="button" aria-pressed={format === 'zip'} disabled={busy || Boolean(pending.current)} onClick={() => setFormat('zip')}><span className="selection-label">{c.zip}</span></button><button type="button" aria-pressed={format === 'folder'} disabled={busy || Boolean(pending.current)} onClick={() => setFormat('folder')}><span className="selection-label">{c.folder}</span></button></fieldset><p className="project-transfer-help">{c.noExecution}</p></details>
        <ProjectTransferMeter progress={progress} language={language} busy={busy} />
        {error ? <p role="alert" className="project-transfer-error">{error}</p> : null}
        <footer className="project-transfer-footer"><button type="button" className="secondary-button" onClick={busy ? () => void cancelPreparation() : close}>{c.cancel}</button><span /><button type="button" className="primary-button" disabled={busy} onClick={() => void prepare()}><span className="action-label">{pending.current ? c.retry : c.exportAction}</span></button></footer>
      </>}
      {!busy && (pending.current || inspection) ? <details className="project-transfer-options"><summary>{c.moreOptions}</summary><button type="button" className="secondary-button" onClick={() => void restart()}>{c.refreeze}</button></details> : null}
      </div>
    </ModalSurface>
  </>
}
