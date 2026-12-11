import { useEffect, useRef, useState } from 'react'
import type { PortableProjectApi, PortableProjectInspection, ProjectTransferProgress } from '../../../../shared/workbench/portableProject'
import { ProjectTransferMeter, ProjectTransferSummary } from './ProjectTransferSummary'
import { projectCopy, projectError } from './projectUi'

/** Creation, refreshing the sidebar and navigating are distinct acknowledgements. */
export function InspectedProjectImportPanel({ api, initial, language, onBusy, onChanged, onPublished, onOpenCanvas, onBack, onImported, destinationTitle }: Readonly<{
  destinationTitle?: string
  requireMissingConfirmation?: boolean
  api: PortableProjectApi; initial: PortableProjectInspection; language: 'zh' | 'en'
  onBusy(busy: boolean): void; onChanged(value: PortableProjectInspection): void
  onImported?(result: Awaited<ReturnType<PortableProjectApi['publishCanvasProject']>>): void
  onPublished(): Promise<void>; onOpenCanvas(workspaceItemId: string): Promise<void>; onBack(): void
}>) {
  const c = projectCopy(language)
  const [inspection, setInspection] = useState(initial)
  const [name, setName] = useState(initial.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ProjectTransferProgress>()
  const lifecycle = useRef({ alive: true, generation: 0, running: false, cancelling: false, cancelRequested: false })
  const publication = useRef<Promise<void> | undefined>(undefined)
  const acceptedTitle = useRef<string | undefined>(initial.state === 'inspected' ? undefined : initial.title)
  const callbacks = useRef({ onBusy, onChanged, onPublished, onOpenCanvas, onImported }); callbacks.current = { onBusy, onChanged, onPublished, onOpenCanvas, onImported }
  const operationId = initial.operationId
  useEffect(() => {
    lifecycle.current.alive = true; const generation = ++lifecycle.current.generation
    const unsubscribe = api.onProjectTransferProgress((value) => { if (lifecycle.current.alive && lifecycle.current.generation === generation && value.operationId === operationId) setProgress(value) })
    return () => { lifecycle.current.alive = false; unsubscribe() }
  }, [api, operationId])
  const own = (generation: number) => lifecycle.current.alive && generation === lifecycle.current.generation
  const syncBusy = () => { if (lifecycle.current.alive) { const active = lifecycle.current.running || lifecycle.current.cancelling; setBusy(active); callbacks.current.onBusy(active) } }
  const adopt = (value: PortableProjectInspection | undefined, generation: number) => {
    if (!value || value.operationId !== operationId || !own(generation)) return
    setInspection(value); callbacks.current.onChanged(value)
  }
  const refreshCreated = async (generation: number) => {
    try { await callbacks.current.onPublished(); return true } catch { if (own(generation)) setError(c.refreshFailed); return false }
  }
  const publish = (): Promise<void> => {
    if (publication.current) return publication.current
    if (lifecycle.current.running || lifecycle.current.cancelling || !name.trim()) return Promise.resolve()
    const generation = lifecycle.current.generation
    lifecycle.current.running = true; lifecycle.current.cancelRequested = false; syncBusy(); setError('')
    acceptedTitle.current ??= name.trim()
    const work = (async () => {
      let created: string | undefined
      try {
        const result = await api.publishCanvasProject({ operationId, title: acceptedTitle.current! })
        created = result.workspaceItemId
        if (own(generation)) callbacks.current.onImported?.(result)
        adopt({ ...inspection, state: 'published', published: { workspaceItemId: result.workspaceItemId, workflowId: result.workflow.id } }, generation)
      } catch (failure) {
        const latest = await api.getCanvasProjectImport(operationId).catch(() => undefined)
        adopt(latest, generation)
        created = latest?.published?.workspaceItemId
        if (!created && own(generation) && latest?.state !== 'cancelled') setError(projectError(failure, language))
      }
      if (created && own(generation) && await refreshCreated(generation) && !lifecycle.current.cancelRequested && own(generation)) {
        // Navigation has its own save barrier. A failed barrier must never retry
        // automatically or be mistaken for a failed publication.
        try { await callbacks.current.onOpenCanvas(created) }
        catch { if (own(generation)) setError(c.openFailed) }
      }
    })().finally(() => {
      publication.current = undefined
      lifecycle.current.running = false
      if (own(generation)) syncBusy()
    })
    publication.current = work
    return work
  }
  const cancel = async () => {
    if (lifecycle.current.cancelling) return
    const generation = lifecycle.current.generation
    lifecycle.current.cancelling = true; lifecycle.current.cancelRequested = true; syncBusy(); setError('')
    try {
      // Cancellation and publication can cross over IPC. Wait for the admitted
      // publication and then cancel once more before deciding which result to show.
      await api.cancelProjectTransfer(operationId).catch(() => undefined)
      await publication.current
      await api.cancelProjectTransfer(operationId).catch(() => undefined)
      const latest = await api.getCanvasProjectImport(operationId)
      adopt(latest, generation)
      if (latest?.published) await refreshCreated(generation)
      else if (own(generation) && latest?.state === 'cancelled') {
        lifecycle.current.cancelling = false; syncBusy(); onBack()
      } else if (own(generation)) setError(projectError(new Error('Cancellation acknowledgement unavailable'), language))
    } catch (failure) { if (own(generation)) setError(projectError(failure, language)) }
    finally { lifecycle.current.cancelling = false; if (own(generation)) syncBusy() }
  }
  const openCanvas = async () => {
    if (!inspection.published || lifecycle.current.running || lifecycle.current.cancelling) return
    const generation = lifecycle.current.generation, id = inspection.published.workspaceItemId
    lifecycle.current.running = true; syncBusy(); setError('')
    try { await callbacks.current.onOpenCanvas(id); if (own(generation)) onBack() }
    catch (error) { if (own(generation)) setError(projectError(error, language)) }
    finally { lifecycle.current.running = false; if (own(generation)) syncBusy() }
  }
  const terminal = Boolean(inspection.published) || inspection.state === 'cancelled'
  return <div data-project-import={operationId}>
    {inspection.destination?.kind === 'current_canvas' ? <p className="project-transfer-target">{c.importTarget}: <strong>{destinationTitle || c.currentCanvas}</strong></p> : null}
    <ProjectTransferSummary language={language} title={inspection.title} nodes={inspection.nodeCount} materials={inspection.materialCount} outputs={inspection.outputCount} bytes={inspection.originalBytes} externalDependencies={inspection.externalDependencies} runtimeBindingHints={inspection.runtimeBindingHints} />
    <details className="project-transfer-options"><summary>{c.details}</summary><p className="project-transfer-help">{c.importNote}</p></details>
    {!terminal && inspection.destination?.kind !== 'current_canvas' ? <label className="project-transfer-name">{c.importName}<input value={name} maxLength={240} disabled={busy || Boolean(acceptedTitle.current)} onChange={(event) => setName(event.target.value)} /></label> : null}

    <ProjectTransferMeter progress={progress} language={language} busy={busy} />
    {error ? <p role="alert" className="project-transfer-error">{error}</p> : null}
    {terminal ? <p role="status" className="project-transfer-notice">{inspection.published ? <>{inspection.destination?.kind === 'current_canvas' ? c.merged : c.published}{inspection.externalDependencies.length ? ` · ${inspection.externalDependencies.length} ${language === 'zh' ? '项依赖待补齐' : 'dependencies need attention'}` : ''}{inspection.unsupportedNodeCount ? ` · ${inspection.unsupportedNodeCount} ${language === 'zh' ? '个节点暂不可运行' : 'unsupported nodes'}` : ''}</> : c.cancelled}</p> : null}
    <footer className="project-transfer-footer">
<button type="button" className="secondary-button" disabled={lifecycle.current.cancelling || (terminal && busy)} onClick={!terminal ? () => void cancel() : onBack}>{busy ? c.cancel : c.continueCurrent}</button><span />
      {!terminal && inspection.externalDependencies.length > 0 ? <button type="button" className="secondary-button" disabled={busy} onClick={() => setError(c.repairHint)}>{c.repairOriginals}</button> : null}
      {inspection.published ? <button type="button" className="primary-button" disabled={busy} onClick={() => void openCanvas()}><span className="action-label">{c.openCanvas}</span></button> : !terminal ? <button type="button" className="primary-button" disabled={busy || !name.trim()} onClick={() => void publish()}><span className="action-label">{inspection.destination?.kind === 'current_canvas' ? c.importAction : c.openAction}</span></button> : null}
    </footer>
  </div>
}
