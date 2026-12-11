import { useEffect, useRef, useState } from 'react'
import type { CanvasProjectExportInspection, PortableProjectApi, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { ProjectTransferMeter, ProjectTransferSummary } from './ProjectTransferSummary'
import { projectCopy, projectError } from './projectUi'

export function FrozenProjectExportPanel({ api, initial, language, onBusy, onChanged, onClose }: Readonly<{
  api: PortableProjectApi; initial: CanvasProjectExportInspection; language: 'zh' | 'en'
  onBusy(busy: boolean): void; onChanged?(value: CanvasProjectExportInspection): void; onClose(): void
}>) {
  const c = projectCopy(language)
  const completion = (value: CanvasProjectExportInspection) => value.offlineComplete
    ? (language === 'zh' ? '工程及素材已完整导出' : 'Project and originals exported completely')
    : (language === 'zh' ? `工程已导出，${value.externalDependencies.length} 项依赖待补齐` : `Project exported; ${value.externalDependencies.length} dependencies need attention`)
  const [inspection, setInspection] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const lifecycle = useRef({ alive: true, generation: 0, running: false, cancelling: false })
  const callbacks = useRef({ onBusy, onChanged }); callbacks.current = { onBusy, onChanged }
  const operationId = initial.operationId
  useEffect(() => {
    lifecycle.current.alive = true
    const generation = ++lifecycle.current.generation
    const off = api.onProjectTransferProgress((event) => { if (lifecycle.current.alive && lifecycle.current.generation === generation && event.operationId === operationId) setProgress(event) })
    return () => { lifecycle.current.alive = false; off() }
  }, [api, operationId])
  const own = (generation: number) => lifecycle.current.alive && lifecycle.current.generation === generation
  const updateBusy = () => {
    const next = lifecycle.current.running || lifecycle.current.cancelling
    if (lifecycle.current.alive) { setBusy(next); callbacks.current.onBusy(next) }
  }
  const adopt = (next: CanvasProjectExportInspection | undefined, generation: number) => {
    if (!next || next.operationId !== operationId || !own(generation)) return
    setInspection(next); callbacks.current.onChanged?.(next)
  }
  const currentInspection = async (generation: number) => { const next = await api.getCanvasProjectExport(operationId); adopt(next, generation); return next }
  const write = async () => {
    if (lifecycle.current.running || lifecycle.current.cancelling) return
    const generation = lifecycle.current.generation
    lifecycle.current.running = true; updateBusy(); setError(''); setNotice('')
    try {
      const result = await api.exportCanvasProject({ operationId, workspaceItemId: inspection.workspaceItemId, expectedRevision: inspection.graphRevision, format: inspection.format })
      await currentInspection(generation)
      if (own(generation)) setNotice(result.cancelled ? c.pickerCancelled : completion(inspection))
    } catch (error) {
      const latest = await currentInspection(generation).catch(() => undefined)
      if (own(generation)) {
        if (latest?.state === 'completed') setNotice(completion(latest))
        else if (latest?.state === 'cancelled') setNotice(c.exportCancelled)
        else setError(projectError(error, language))
      }
    } finally { lifecycle.current.running = false; if (own(generation)) updateBusy() }
  }
  const cancel = async () => {
    if (lifecycle.current.cancelling) return
    const generation = lifecycle.current.generation
    lifecycle.current.cancelling = true; updateBusy(); setError('')
    try {
      await api.cancelProjectTransfer(operationId)
      const latest = await currentInspection(generation)
      if (own(generation)) setNotice(latest?.state === 'completed' ? completion(inspection) : c.exportCancelled)
    } catch (error) { if (own(generation)) setError(projectError(error, language)) }
    finally { lifecycle.current.cancelling = false; if (own(generation)) updateBusy() }
  }
  const terminal = inspection.state === 'completed' || inspection.state === 'cancelled'
  return <div className="project-export-panel" data-project-export={operationId}>
    <ProjectTransferSummary language={language} title={inspection.title} nodes={inspection.nodeCount} files={inspection.fileCount} outputs={inspection.outputCount} bytes={inspection.originalBytes} originals={inspection.originals} externalDependencies={inspection.externalDependencies} runtimeBindingHints={inspection.runtimeBindingHints} />
    <details className="project-transfer-options"><summary>{c.details}</summary><p className="project-transfer-help">{c.snapshot} · {c.revision} {inspection.graphRevision} · {inspection.format === 'zip' ? c.zip : c.folder}</p><p className="project-transfer-help">{c.noExecution}</p><p className="project-transfer-help">{c.preserved}</p></details>

    <ProjectTransferMeter progress={progress} language={language} busy={busy} />
    {error ? <p role="alert" className="project-transfer-error">{error}</p> : null}
    {notice || terminal ? <p role="status" className="project-transfer-notice">{notice || (inspection.state === 'completed' ? completion(inspection) : c.exportCancelled)}</p> : null}
    <footer className="project-transfer-footer">
      {!terminal ? <button type="button" className="secondary-button" disabled={lifecycle.current.cancelling} onClick={() => void cancel()}>{busy ? c.cancel : c.discardSnapshot}</button> : null}
      <span />
      {!terminal && !inspection.offlineComplete ? <button type="button" className="secondary-button" disabled={busy} onClick={() => setError(c.repairHint)}>{c.repairOriginals}</button> : null}
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{c.close}</button>
      {!terminal ? <button type="button" className="primary-button" disabled={busy} onClick={() => void write()}><span className="action-label">{c.exportAction}</span></button> : null}
    </footer>
  </div>
}
