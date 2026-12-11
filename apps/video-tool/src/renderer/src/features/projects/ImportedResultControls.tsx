import { FormSelect } from '../../components/FormSelect'
import { Copy, Download, History, X } from 'lucide-react'
import { AvailableDirectorSourceActions } from '../director/DirectorSourceActions'
import { directorError } from '../director/directorUi'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { useEffect, useId, useRef, useState } from 'react'
import type { WorkflowImportedResultRef, WorkflowImportedSelection } from '@hoodmagic/video-core'
import { ModalSurface } from '../../components/ModalSurface'
import { useImportedCanvasResults, useImportedResultPreview } from './ImportedCanvasResultsContext'
import { projectCopy, projectError } from './projectUi'
import './projects.css'
import { CanvasMediaViewerPreview } from '../../components/workflow/CanvasMediaViewerPreview'
import { normalizeManagedContentPreviewUrl, parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'

const keyFor = (reference: WorkflowImportedResultRef) => JSON.stringify([reference.snapshotId, reference.outputId])
const stop = (event: { stopPropagation(): void }) => event.stopPropagation()

export function ImportedOriginalView({ reference, nodeId, enabled = true }: Readonly<{ reference: WorkflowImportedResultRef; nodeId: string; enabled?: boolean }>) {
  const context = useImportedCanvasResults(), result = useImportedResultPreview(reference, enabled)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [copied, setCopied] = useState(false)
  const life = useRef({ alive: true, generation: 0, busy: false })
  const key = keyFor(reference), c = projectCopy(context?.language ?? 'zh')
  useEffect(() => { life.current.alive = true; ++life.current.generation; setError(''); setCopied(false); return () => { life.current.alive = false; ++life.current.generation } }, [key])
  const act = async (kind: 'copy' | 'export') => {
    if (!context || life.current.busy || result.preview?.availability !== 'available') return
    const generation = life.current.generation
    life.current.busy = true; setBusy(true); setError('')
    try {
      if (kind === 'copy') {
        if (result.preview.text === undefined) throw new Error('Original text unavailable.')
        await navigator.clipboard.writeText(result.preview.text)
        if (life.current.alive && generation === life.current.generation) setCopied(true)
      } else await context.api.exportImportedCanvasResult(context.workflow.id, reference)
    } catch (error) { if (life.current.alive && generation === life.current.generation) setError(projectError(error, context.language)) }
    finally { life.current.busy = false; if (life.current.alive && generation === life.current.generation) setBusy(false) }
  }
  const preview = result.preview
  const ownerNode = context?.workflow.nodes.find((node) => node.id === nodeId)
  const extending = ownerNode?.type === 'video_generation' &&
    (ownerNode.data.functionMode === 'video_extender' || ownerNode.data.generationMode === 'extend')
  const previewEditAllowed = ownerNode?.type !== 'imported_result' && !extending
  const directorExportId = context?.summaries.find((snapshot) => snapshot.id === reference.snapshotId)?.directorExportId
  const mediaUrl = preview?.mediaUrl && parseManagedContentLocator(preview.mediaUrl) ? normalizeManagedContentPreviewUrl(preview.mediaUrl) : undefined
  return <div className="imported-original" aria-busy={result.loading}>
    {result.loading ? <p role="status">{c.preparing}</p> : result.error || preview?.availability === 'missing' ? <div role="status"><p>{result.error || c.missingResult}</p><button type="button" className="secondary-button" onClick={result.retry}>{c.retry}</button></div> : preview ? <>
      {preview.text !== undefined ? <pre className="imported-original-text">{preview.text.slice(0, 50000)}</pre>
        : (preview.mediaKind === 'image' || preview.mediaKind === 'video') && mediaUrl ? (
          <div style={{ height: 160, minWidth: 0 }}>
            <CanvasMediaViewerPreview actionLabel={context?.language === 'en' ? 'Open original preview' : '打开原件预览'}
              nodeId={nodeId} source={{ kind: 'imported_result', snapshotId: reference.snapshotId, outputId: reference.outputId }}
              label={preview.name} language={context?.language ?? 'zh'} locator={{ kind: 'url', url: mediaUrl, source: 'snapshot' }} mediaType={preview.mediaKind}
              previewEditAllowed={previewEditAllowed}>
              {preview.mediaKind === 'image' ? <img src={mediaUrl} alt={preview.name} loading="lazy" style={{ height: '100%', width: '100%', objectFit: 'contain' }} />
                : <video key={mediaUrl} src={mediaUrl} muted playsInline preload="metadata" aria-label={preview.name} style={{ height: '100%', width: '100%', objectFit: 'contain' }} />}
            </CanvasMediaViewerPreview>
          </div>
        ) : preview.mediaKind === 'audio' && mediaUrl ? <audio key={mediaUrl} src={mediaUrl} controls preload="metadata" aria-label={preview.name} /> : <p>{c.previewFailed}</p>}
      {preview.text && preview.text.length > 50000 ? <p className="project-transfer-help">{c.textPreviewLimit}</p> : null}
      <div className="project-transfer-actions">{preview.text !== undefined ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void act('copy')}><Copy size={14} />{copied ? c.copied : c.copy}</button> : null}<button type="button" className="secondary-button" disabled={busy} onClick={() => void act('export')}><Download size={14} />{c.downloadOriginal}</button></div>
    </> : null}
    {enabled && context && directorExportId ? <AvailableDirectorSourceActions api={context.api} exportId={directorExportId} language={context.language} /> : null}
    {error ? <p className="project-transfer-error" role="alert">{error}</p> : null}
  </div>
}

/** Historical choices never call a provider or replace the generation instruction field. */
export function ImportedHistoryControl({ nodeId, active = false }: Readonly<{ nodeId: string; active?: boolean }>) {
  const context = useImportedCanvasResults()
  const opener = useRef<HTMLButtonElement>(null), title = useId()
  const [open, setOpen] = useState(false), [choice, setChoice] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const pending = useRef<{ operationId: string; selection: WorkflowImportedSelection | null } | undefined>(undefined)
  const life = useRef({ alive: true, busy: false })
  useEffect(() => { life.current.alive = true; return () => { life.current.alive = false } }, [])
  const node = context?.workflow.nodes.find((item) => item.id === nodeId)
  const selected = node && 'importedSelection' in node ? node.importedSelection : undefined
  const options = context?.summaries.filter((item) => item.sourceNodeId === nodeId).flatMap((snapshot) => snapshot.outputs.map((output) => ({ reference: { snapshotId: snapshot.id, outputId: output.id }, name: `${snapshot.sourceSummary.label} · ${output.name}`, mediaKind: output.mediaKind }))) ?? []
  const standalone = node?.type === 'imported_result' ? node.data.reference : undefined
  const current = options.find((item) => keyFor(item.reference) === choice)?.reference ?? standalone ?? selected ?? options[0]?.reference
  const c = projectCopy(context?.language ?? 'zh')
  const show = () => { setChoice(standalone ? keyFor(standalone) : selected ? keyFor(selected) : options[0] ? keyFor(options[0].reference) : ''); setError(''); setOpen(true) }
  const changePreview = (action: () => void) => {
    if (life.current.busy) return
    if (!context?.summaries.some((snapshot) => snapshot.id === current?.snapshotId && snapshot.directorExportId)) { action(); return }
    void workspaceLeaveBarrier.prepare('navigation').then(() => { if (life.current.alive) action() }).catch((error) => { if (life.current.alive) setError(directorError(error, context.language)) })
  }
  const close = () => changePreview(() => setOpen(false))
  const save = async (mode: 'pinned' | 'fallback' | null) => {
    if (!context || life.current.busy || context.selecting || standalone || (mode !== null && !current)) return
    life.current.busy = true; setBusy(true); setError('')
    try { await workspaceLeaveBarrier.prepare('navigation') } catch (error) {
      life.current.busy = false
      if (life.current.alive) { setBusy(false); setError(directorError(error, context.language)) }
      return
    }
    if (!life.current.alive) { life.current.busy = false; return }
    const selection: WorkflowImportedSelection | null = mode === null ? null : { ...current!, mode }
    if (!pending.current || JSON.stringify(pending.current.selection) !== JSON.stringify(selection)) pending.current = { operationId: crypto.randomUUID(), selection }
    try {
      await context.select(pending.current.operationId, nodeId, pending.current.selection)
      pending.current = undefined
      if (life.current.alive) setOpen(false)
    } catch { if (life.current.alive) setError(c.selectFailed) }
    finally { life.current.busy = false; if (life.current.alive) setBusy(false) }
  }
  // A positively converted Chat result owns native V1/Selection. Keep the old
  // snapshot for Undo, but do not expose a second "project" history on that node.
  const nativeChatHistory = node &&
    (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') &&
    node.data.transferRecipe?.version === 1 && node.data.transferRecipe.source === 'chat_result'
  if (!context || nativeChatHistory || (!selected && !standalone && !options.length && !context.error)) return null
  return <span className="nodrag nopan imported-history-control" onClick={stop} onDoubleClick={stop} onPointerDown={stop} onKeyDown={stop}>
    <button type="button" className="imported-history-trigger" aria-label={c.importedResult} title={selected?.mode === 'pinned' ? c.pinnedLabel : active ? c.fallbackLabel : c.importedResult} data-imported-active={active || Boolean(standalone)} onClick={show} ref={opener}><History size={13} /><span>{c.historyBadge}</span></button>
    <ModalSurface open={open} portal labelledBy={title} openerRef={opener} backdropClassName="modal-backdrop project-transfer-backdrop" surfaceClassName="project-transfer-panel" onClose={close}>
      <header><h2 id={title}>{c.importedResult}</h2><button type="button" className="project-transfer-close" disabled={busy} aria-label={c.close} onClick={close}><X size={18} /></button></header>
      <p className="project-transfer-help">{c.importedNote}</p>
      {context.error ? <p role="alert">{context.error}<button type="button" className="secondary-button" onClick={context.reload}>{c.retry}</button></p> : null}
      {options.length > 1 && !standalone ? <label className="project-transfer-name">{c.chooseOutput}<FormSelect value={current ? keyFor(current) : ''} disabled={busy} onChange={(event) => { const value = event.target.value; changePreview(() => setChoice(value)) }}>{options.map((option) => <option key={keyFor(option.reference)} value={keyFor(option.reference)}>{option.name}</option>)}</FormSelect></label> : null}
      {current ? <ImportedOriginalView key={keyFor(current)} reference={current} nodeId={nodeId} enabled={open} /> : <p role="status">{context.loading ? c.preparing : c.missingResult}</p>}
      {error ? <p className="project-transfer-error" role="alert">{error}</p> : null}
      {!standalone ? <footer className="project-transfer-footer"><button type="button" className="secondary-button" disabled={busy || context.selecting} onClick={() => void save(null)}>{c.nativeResult}</button><span /><button type="button" className="secondary-button" disabled={busy || context.selecting || !current} onClick={() => void save('fallback')}>{c.useFallback}</button><button type="button" className="primary-button" disabled={busy || context.selecting || !current} onClick={() => void save('pinned')}><span className="action-label">{c.pinImported}</span></button></footer> : null}
    </ModalSurface>
  </span>
}
