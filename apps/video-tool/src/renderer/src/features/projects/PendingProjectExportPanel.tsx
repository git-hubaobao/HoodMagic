import { useEffect, useRef, useState } from 'react'
import type { CanvasProjectExportInspection, PendingCanvasProjectExport, PortableProjectApi, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { ProjectTransferMeter } from './ProjectTransferSummary'
import { projectCopy, projectError } from './projectUi'

/** A failed capture has no trusted counts or offline-completeness flag to display. */
export function PendingProjectExportPanel({ api, pending, language, onBusy, onReady, onBack }: Readonly<{
  api: PortableProjectApi; pending: PendingCanvasProjectExport; language: 'zh' | 'en'
  onBusy(value: boolean): void; onReady(value: CanvasProjectExportInspection): void; onBack(): void
}>) {
  const c = projectCopy(language)
  const life = useRef({ alive: true, running: false, cancelling: false, cancelled: false, handedOff: false })
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const callbacks = useRef({ onBusy, onReady, onBack }); callbacks.current = { onBusy, onReady, onBack }
  useEffect(() => {
    life.current.alive = true
    const unsubscribe = api.onProjectTransferProgress((value) => { if (life.current.alive && value.operationId === pending.request.operationId) setProgress(value) })
    return () => { life.current.alive = false; unsubscribe() }
  }, [api, pending.request.operationId])
  const updateBusy = () => { if (life.current.alive && !life.current.handedOff) { const active = life.current.running || life.current.cancelling; setBusy(active); callbacks.current.onBusy(active) } }
  const adopt = (inspection: CanvasProjectExportInspection) => {
    if (!life.current.alive) return
    // Release the parent before this panel is replaced by the prepared snapshot.
    life.current.handedOff = true
    callbacks.current.onBusy(false); callbacks.current.onReady(inspection)
  }
  const retry = async () => {
    if (life.current.running || life.current.cancelling) return
    life.current.running = true; life.current.cancelled = false; updateBusy(); setError('')
    try {
      const existing = await api.getCanvasProjectExport(pending.request.operationId)
      if (life.current.cancelled || !life.current.alive) return
      adopt(existing ?? await api.prepareCanvasProjectExport(pending.request))
    } catch (error) {
      const accepted = await api.getCanvasProjectExport(pending.request.operationId).catch(() => undefined)
      if (accepted) adopt(accepted)
      else if (life.current.alive && !life.current.cancelled) setError(projectError(error, language))
    } finally { life.current.running = false; updateBusy() }
  }
  const cancel = async () => {
    if (life.current.cancelling) return
    life.current.cancelled = true; life.current.cancelling = true; updateBusy(); setError('')
    try {
      await api.cancelProjectTransfer(pending.request.operationId)
      if (life.current.alive) { life.current.handedOff = true; callbacks.current.onBusy(false); callbacks.current.onBack() }
    } catch (error) { if (life.current.alive) setError(projectError(error, language)) }
    finally { life.current.cancelling = false; updateBusy() }
  }
  return <div data-project-pending-export={pending.request.operationId}>
    <h3>{pending.title}</h3><details className="project-transfer-options"><summary>{c.details}</summary><p className="project-transfer-help">{c.revision} {pending.request.expectedRevision} · {pending.request.format === 'zip' ? c.zip : c.folder}</p></details>
    <p className="project-transfer-help">{c.captureIncomplete}</p>
    <ProjectTransferMeter progress={progress} language={language} busy={busy} />
    {error ? <p role="alert" className="project-transfer-error">{error}</p> : null}
    <footer className="project-transfer-footer"><button type="button" className="secondary-button" disabled={life.current.cancelling} onClick={() => void cancel()}>{c.cancel}</button><span /><button type="button" className="secondary-button" disabled={busy} onClick={onBack}>{c.back}</button><button type="button" className="primary-button" disabled={busy} onClick={() => void retry()}><span className="action-label">{c.retry}</span></button></footer>
  </div>
}
