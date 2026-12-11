import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import type { CanvasTemplateSaveInspection, PromptTemplateImportInspection, TemplateOperationResume, WorkbenchTemplatesApi } from '../../../../shared/workbench/templates'
import type { CanvasProjectExportInspection, PortableProjectApi, PortableProjectInspection } from '../../../../shared/workbench/portableProject'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { FrozenProjectExportPanel } from '../projects/FrozenProjectExportPanel'
import { InspectedProjectImportPanel } from '../projects/InspectedProjectImportPanel'
import { TemplateSaveInspectionPanel } from './TemplateSaveInspectionPanel'
import { PromptTemplateImportPanel } from './PromptTemplateImportPanel'
import { templateCopy, templateError } from './templateUi'
import '../projects/projects.css'

export type TemplateTransferSeed = Readonly<{ operationId: string; resume: TemplateOperationResume; title: string }>
export type TemplateTransferView = Readonly<
  | { kind: 'save'; inspection: CanvasTemplateSaveInspection }
  | { kind: 'prompt_import'; inspection: PromptTemplateImportInspection }
  | { kind: 'project_import'; inspection: PortableProjectInspection }
  | { kind: 'project_export'; inspection: CanvasProjectExportInspection }
  | { kind: 'done'; cancelled: boolean }
>
type Api = WorkbenchTemplatesApi & PortableProjectApi
/** All retries preserve the original operation and immutable version. */
export async function resolveTemplateTransfer(api: Api, seed: TemplateTransferSeed, context?: { signal: AbortSignal; onAdmission(): void }): Promise<TemplateTransferView> {
  const resume = seed.resume
  const admit = <T,>(create: () => Promise<T>): Promise<T> => { context?.signal.throwIfAborted(); context?.onAdmission(); return create() }
  switch (resume.kind) {
    case 'canvas_save': {
      const status = await api.getCanvasTemplateSaveStatus(seed.operationId)
      if (status.state === 'cancelled') return { kind: 'done', cancelled: true }
      if (status.state === 'completed' && !status.inspection) return { kind: 'done', cancelled: false }
      const inspection = status.inspection ?? await admit(() => api.prepareCanvasTemplate(resume.request))
      return { kind: 'save', inspection }
    }
    case 'canvas_import': {
      const inspection = await api.getCanvasTemplateSave(seed.operationId) ?? await admit(() => api.inspectCanvasTemplateImport(resume.request))
      return inspection ? { kind: 'save', inspection } : { kind: 'done', cancelled: true }
    }
    case 'prompt_import': {
      const inspection = await api.getPromptTemplateImport(seed.operationId) ?? await admit(() => api.inspectPromptTemplateImport(seed.operationId))
      return inspection ? { kind: 'prompt_import', inspection } : { kind: 'done', cancelled: true }
    }
    case 'canvas_instance': return { kind: 'project_import', inspection: await api.getCanvasProjectImport(seed.operationId) ?? await admit(() => api.prepareCanvasTemplateInstance(resume.request)) }
    case 'canvas_export': return { kind: 'project_export', inspection: await api.getCanvasProjectExport(seed.operationId) ?? await admit(() => api.prepareCanvasTemplateExport(resume.request)) }
    case 'prompt_export': return { kind: 'done', cancelled: (await admit(() => api.exportPromptTemplates(resume.request))).cancelled }
    case 'library_copy': await admit(() => api.createPromptTemplateFromLibrary(resume.request)); return { kind: 'done', cancelled: false }
    case 'blank': await admit(() => api.createBlankCanvasTemplate(resume.request)); return { kind: 'done', cancelled: false }
  }
}
export async function readTemplateTransferReceipt(api: Api, seed: TemplateTransferSeed): Promise<TemplateTransferView | undefined> {
  switch (seed.resume.kind) {
    case 'canvas_save': { const status = await api.getCanvasTemplateSaveStatus(seed.operationId); if (status.inspection) return { kind: 'save', inspection: status.inspection }; if (status.state === 'completed' || status.state === 'cancelled') return { kind: 'done', cancelled: status.state === 'cancelled' }; return undefined }
    case 'canvas_import': { const inspection = await api.getCanvasTemplateSave(seed.operationId); return inspection ? { kind: 'save', inspection } : undefined }
    case 'prompt_import': { const inspection = await api.getPromptTemplateImport(seed.operationId); return inspection ? { kind: 'prompt_import', inspection } : undefined }
    case 'canvas_instance': { const inspection = await api.getCanvasProjectImport(seed.operationId); return inspection ? { kind: 'project_import', inspection } : undefined }
    case 'canvas_export': { const inspection = await api.getCanvasProjectExport(seed.operationId); return inspection ? { kind: 'project_export', inspection } : undefined }
    default: { const record = (await api.listWorkbenchTemplateOperations()).find((operation) => operation.operationId === seed.operationId); return record?.state === 'completed' || record?.state === 'cancelled' ? { kind: 'done', cancelled: record.state === 'cancelled' } : undefined }
  }
}
export function TemplateTransferDialog({ seed, api, language, openerRef, onChanged, onPublished, onOpenCanvas, onClose, onBeforeClose }: Readonly<{
  seed: TemplateTransferSeed; api: Api; language: 'zh' | 'en'; openerRef?: RefObject<HTMLElement | null>
  onChanged(): void; onPublished(): Promise<void>; onOpenCanvas(workspaceItemId: string): Promise<void>; onClose(): void; onBeforeClose?(): Promise<void>
}>) {
  const c = templateCopy(language), titleId = useId()
  const [view, setView] = useState<TemplateTransferView>(), [busy, setBusy] = useState(true), [error, setError] = useState('')
  const life = useRef({ live: true, generation: 0, busy: true, cancelling: false })
  const work = useRef<Promise<TemplateTransferView> | undefined>(undefined)
  const attempt = useRef({ abort: new AbortController(), admitted: false })
  const callbacks = useRef({ onChanged, onPublished, onOpenCanvas, onBeforeClose, onClose }); callbacks.current = { onChanged, onPublished, onOpenCanvas, onBeforeClose, onClose }
  const setOperationBusy = (value: boolean) => { life.current.busy = value; if (life.current.live) setBusy(value || life.current.cancelling) }
  const own = (generation: number) => life.current.live && generation === life.current.generation
  const load = async (generation: number) => {
    setOperationBusy(true); setError('')
    if (!work.current) { attempt.current = { abort: new AbortController(), admitted: false }; const current = attempt.current; work.current = resolveTemplateTransfer(api, seed, { signal: current.abort.signal, onAdmission: () => { current.admitted = true } }) }
    const current = attempt.current
    try { const next = await work.current; if (own(generation) && !current.abort.signal.aborted) { setView(next); callbacks.current.onChanged() } }
    catch (failure) { if (!current.abort.signal.aborted) { if (own(generation)) setError(templateError(failure, language)); work.current = undefined } }
    finally { if (own(generation)) setOperationBusy(false) }
  }
  useEffect(() => {
    life.current.live = true; const generation = ++life.current.generation; void load(generation)
    return () => { life.current.live = false; ++life.current.generation }
  }, [seed.operationId])
  const close = async () => {
    if (life.current.busy || life.current.cancelling) return
    setOperationBusy(true)
    try { await callbacks.current.onBeforeClose?.(); if (life.current.live) callbacks.current.onClose() }
    catch (failure) { if (life.current.live) setError(templateError(failure, language)) }
    finally { setOperationBusy(false) }
  }
  useEffect(() => {
    if (!onBeforeClose) return
    return workspaceLeaveBarrier.register({ id: `template-transfer:${seed.operationId}`, prepare: async () => {
      if (life.current.busy || life.current.cancelling) throw new Error('template_operation_in_progress')
      setOperationBusy(true)
      try { await callbacks.current.onBeforeClose?.(); if (life.current.live) callbacks.current.onClose() }
      finally { setOperationBusy(false) }
    } })
  }, [seed.operationId, Boolean(onBeforeClose)])
  const cancel = async () => {
    if (life.current.cancelling) return
    const generation = life.current.generation; life.current.cancelling = true; if (own(generation)) setBusy(true)
    const current = attempt.current
    current.abort.abort(new Error('template_preflight_cancelled'))
    try {
      // Stop a receipt read from opening a new native picker or accepting a new
      // publication after cancellation. An already admitted Main task is cancelled
      // again after its response settles, closing the cross-IPC admission race.
      await api.cancelTemplateOperation(seed.operationId)
      const settled = await work.current?.catch(() => undefined)
      if (current.admitted) await api.cancelTemplateOperation(seed.operationId)
      const receipt = await readTemplateTransferReceipt(api, seed)
      if (own(generation)) {
        if (receipt) setView(receipt)
        else if (settled?.kind === 'done') setView(settled)
        else if (!current.admitted) setView({ kind: 'done', cancelled: true })
        else throw new Error('The cancellation acknowledgement is not yet available.')
        callbacks.current.onChanged()
      }
    } catch (failure) { if (own(generation)) { setError(templateError(failure, language)); work.current = undefined } }
    finally { life.current.cancelling = false; if (own(generation)) setBusy(life.current.busy) }
  }
  return <ModalSurface open portal labelledBy={titleId} {...(openerRef ? { openerRef } : {})} onClose={close} backdropClassName="template-modal-backdrop" surfaceClassName="template-transfer-dialog">
    <header className="template-dialog-header"><h2 id={titleId}>{seed.title}</h2><button className="icon-button" type="button" disabled={busy} aria-label={c.close} onClick={close}><X size={18} /></button></header>
    <div className="template-transfer-body">
      {view?.kind === 'save' ? <TemplateSaveInspectionPanel key={view.inspection.operationId} api={api} initial={view.inspection} language={language} onBusy={setOperationBusy} onSaved={onChanged} onClose={close} /> : null}
      {view?.kind === 'prompt_import' ? <PromptTemplateImportPanel key={view.inspection.operationId} api={api} initial={view.inspection} language={language} onBusy={setOperationBusy} onSaved={onChanged} onClose={close} /> : null}
      {view?.kind === 'project_import' ? <InspectedProjectImportPanel requireMissingConfirmation key={view.inspection.operationId} api={api} initial={view.inspection} language={language} onBusy={setOperationBusy} onChanged={(inspection) => { setView({ kind: 'project_import', inspection }); onChanged() }} onPublished={onPublished} onOpenCanvas={onOpenCanvas} onBack={close} /> : null}
      {view?.kind === 'project_export' ? <FrozenProjectExportPanel key={view.inspection.operationId} api={api} initial={view.inspection} language={language} onBusy={setOperationBusy} onChanged={(inspection) => { setView({ kind: 'project_export', inspection }); onChanged() }} onClose={close} /> : null}
      {view?.kind === 'done' ? <><p role="status" className="template-notice">{view.cancelled ? c.cancelled : c.completed}</p><footer className="template-dialog-footer"><button type="button" className="primary-button" disabled={busy} onClick={close}><span className="action-label">{c.close}</span></button></footer></> : null}
      {!view ? <><p className="template-help" aria-busy={busy}>{busy ? c.preparing : c.templatesKept}</p><footer className="template-dialog-footer"><button type="button" className="secondary-button" disabled={life.current.cancelling} onClick={() => void cancel()}>{c.cancel}</button>{!busy ? <button type="button" className="primary-button" onClick={() => void load(life.current.generation)}><span className="action-label">{c.retrySame}</span></button> : null}</footer></> : null}
      {error ? <p role="alert" className="template-error">{error}</p> : null}
    </div>
  </ModalSurface>
}
