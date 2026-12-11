import { useEffect, useRef, useState } from 'react'
import type { CanvasTemplateSaveInspection, ProjectTransferProgress, WorkbenchTemplatesApi } from './templatePanelTypes'
import { ProjectTransferMeter, ProjectTransferSummary } from '../projects/ProjectTransferSummary'
import { templateCopy, templateError } from './templateUi'
import { TemplateAvRecipePreview } from './TemplateAvRecipePreview'

/** Confirmation publishes the frozen version, never recaptures the current Canvas. */
export function TemplateSaveInspectionPanel({ api, initial, language, onBusy, onSaved, onClose }: Readonly<{
  api: WorkbenchTemplatesApi; initial: CanvasTemplateSaveInspection; language: 'zh' | 'en'; onBusy(value: boolean): void
  onSaved(): void; onClose(): void
}>) {
  const c = templateCopy(language), operationId = initial.operationId
  const [inspection, setInspection] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState(''), [approved, setApproved] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const refresh = () => { try { callbacks.current.onSaved(); setRefreshFailed(false) } catch { setRefreshFailed(true) } }
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const life = useRef({ live: true, running: false, cancelling: false, generation: 0 })
  const callbacks = useRef({ onBusy, onSaved }); callbacks.current = { onBusy, onSaved }
  useEffect(() => {
    life.current.live = true; const generation = ++life.current.generation
    const off = api.onWorkbenchTemplateProgress((value) => { if (life.current.live && generation === life.current.generation && value.operationId === operationId) setProgress(value) })
    return () => { life.current.live = false; ++life.current.generation; off() }
  }, [api, operationId])
  const owns = (generation: number) => life.current.live && generation === life.current.generation
  const syncBusy = () => { if (life.current.live) { const value = life.current.running || life.current.cancelling; setBusy(value); callbacks.current.onBusy(value) } }
  const read = async (generation: number) => { const next = await api.getCanvasTemplateSave(operationId); if (next && owns(generation)) setInspection(next); return next }
  const avRecipe = inspection.avRecipe
  const slotIds = new Set(avRecipe ? inspection.requiredSlots.filter(slot => slot.reason === 'bind_sequence_video').map(slot => slot.id) : [])
  const otherSlots = inspection.requiredSlots.filter(slot => !slotIds.has(slot.id))
  const needsApproval = otherSlots.length > 0 && !approved
  const commit = async () => {
    if (life.current.running || life.current.cancelling || needsApproval) return
    const generation = life.current.generation; life.current.running = true; syncBusy(); setError('')
    try {
      const saved = await api.commitCanvasTemplateSave(operationId)
      if (owns(generation)) { setInspection((current) => ({ ...current, state: 'completed', savedTemplate: saved })); refresh() }
    } catch (failure) {
      const latest = await read(generation).catch(() => undefined)
      if (owns(generation)) { if (latest?.state === 'completed') refresh(); else setError(templateError(failure, language)) }
    } finally { life.current.running = false; if (owns(generation)) syncBusy() }
  }
  const cancel = async () => {
    if (life.current.cancelling) return
    const generation = life.current.generation; life.current.cancelling = true; syncBusy(); setError('')
    try { await api.cancelTemplateOperation(operationId); const latest = await read(generation); if (owns(generation) && latest?.state === 'completed') refresh() }
    catch (failure) { if (owns(generation)) setError(templateError(failure, language)) }
    finally { life.current.cancelling = false; if (owns(generation)) syncBusy() }
  }
  const terminal = inspection.state === 'completed' || inspection.state === 'cancelled'
  return <div data-template-save={operationId}>
    <p className="template-help">{c.captured}{!avRecipe ? ` · ${inspection.includesExamples ? c.examples : c.structure}` : ''}</p>
    <ProjectTransferSummary language={language} title={inspection.metadata.title} nodes={inspection.nodeCount} outputs={inspection.outputCount} bytes={inspection.originalBytes} externalDependencies={inspection.externalDependencies.filter(dependency => !slotIds.has(dependency.id))} runtimeBindingHints={inspection.runtimeBindingHints} />
    {avRecipe ? <TemplateAvRecipePreview recipe={avRecipe} language={language} /> : null}
    {otherSlots.length ? <><h3>{c.requiredSlots}</h3><ul className="template-slot-list">{otherSlots.map((slot) => <li key={slot.id}>{slot.label} · {slot.field}</li>)}</ul>{!terminal ? <label className="template-checkbox"><input type="checkbox" checked={approved} disabled={busy} onChange={(event) => setApproved(event.target.checked)} />{c.confirmExternal}</label> : null}</> : null}
    <ProjectTransferMeter language={language} progress={progress} busy={busy} />
    {error ? <p className="template-error" role="alert">{error}</p> : null}
    {refreshFailed ? <p role="alert" className="template-error">{c.refreshFailed}<button type="button" className="secondary-button" onClick={refresh}>{c.retry}</button></p> : null}
    {terminal ? <p role="status" className="template-notice">{inspection.state === 'completed' ? c.saved : c.cancelled}</p> : null}
    <footer className="template-dialog-footer">{!terminal ? <button type="button" className="secondary-button" disabled={life.current.cancelling} onClick={() => void cancel()}>{c.cancel}</button> : null}<button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{c.close}</button>{!terminal ? <button type="button" className="primary-button" disabled={busy || needsApproval} onClick={() => void commit()}><span className="action-label">{c.confirmTemplate}</span></button> : null}</footer>
  </div>
}
