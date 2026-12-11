import { useEffect, useRef, useState } from 'react'
import type { PromptTemplateImportInspection, WorkbenchTemplatesApi } from '../../../../shared/workbench/templates'
import { templateCopy, templateError } from './templateUi'

export function PromptTemplateImportPanel({ api, initial, language, onBusy, onSaved, onClose }: Readonly<{
  api: WorkbenchTemplatesApi; initial: PromptTemplateImportInspection; language: 'zh' | 'en'; onBusy(value: boolean): void; onSaved(): void; onClose(): void
}>) {
  const c = templateCopy(language), operationId = initial.operationId
  const [inspection, setInspection] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const life = useRef({ live: true, running: false, cancelling: false, generation: 0 })
  useEffect(() => { life.current.live = true; ++life.current.generation; return () => { life.current.live = false; ++life.current.generation } }, [operationId])
  const own = (generation: number) => life.current.live && generation === life.current.generation
  const syncBusy = () => { if (life.current.live) { const value = life.current.running || life.current.cancelling; setBusy(value); onBusy(value) } }
  const publish = async () => {
    if (life.current.running || life.current.cancelling) return
    const generation = life.current.generation; life.current.running = true; syncBusy(); setError('')
    try { const next = await api.publishPromptTemplateImport(operationId); if (own(generation)) { setInspection(next); if (next.state === 'completed') onSaved() } }
    catch (failure) {
      const receipt = await api.getPromptTemplateImport(operationId).catch(() => undefined)
      if (own(generation)) { if (receipt) setInspection(receipt); if (receipt?.state === 'completed') onSaved(); else setError(templateError(failure, language)) }
    } finally { life.current.running = false; if (own(generation)) syncBusy() }
  }
  const cancel = async () => {
    if (life.current.cancelling) return
    const generation = life.current.generation; life.current.cancelling = true; syncBusy(); setError('')
    try { await api.cancelTemplateOperation(operationId); const next = await api.getPromptTemplateImport(operationId); if (own(generation) && next) { setInspection(next); if (next.state === 'completed') onSaved() } }
    catch (failure) { if (own(generation)) setError(templateError(failure, language)) }
    finally { life.current.cancelling = false; if (own(generation)) syncBusy() }
  }
  const terminal = inspection.state !== 'inspected'
  return <section data-template-prompt-import={operationId}>
    <h3>{c.importReview}</h3><p>{inspection.templateCount} {c.prompts} · {inspection.folderCount} {c.folders}</p>
    <ul className="template-slot-list">{inspection.titles.map((title, index) => <li key={index}>{title}</li>)}</ul>
    {inspection.legacyCompatibilityCount ? <p className="template-help">{c.legacy}</p> : null}
    {error ? <p role="alert" className="template-error">{error}</p> : null}
    {terminal ? <p className="template-notice" role="status">{inspection.state === 'completed' ? c.importDone : c.cancelled}</p> : null}
    <footer className="template-dialog-footer">{!terminal ? <button type="button" className="secondary-button" disabled={life.current.cancelling} onClick={() => void cancel()}>{c.cancel}</button> : null}<button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{c.close}</button>{!terminal ? <button type="button" className="primary-button" disabled={busy} onClick={() => void publish()}><span className="action-label">{c.confirmImport}</span></button> : null}</footer>
  </section>
}
