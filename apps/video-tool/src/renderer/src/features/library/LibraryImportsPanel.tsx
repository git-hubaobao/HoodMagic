import { Check, ChevronDown, RefreshCw, X } from 'lucide-react'
import { useId, useRef, useState, type RefObject } from 'react'
import type { LibraryImportBatch } from '../../../../shared/workbench/libraryContracts'
import { ModalSurface } from '../../components/ModalSurface'
import { libraryCopy, libraryError } from './libraryCopy'

export function LibraryImportsPanel({ open, batches, language, openerRef, onClose, onCancel, onRetry }: Readonly<{
  open: boolean; batches: readonly LibraryImportBatch[]; language: 'zh' | 'en'; openerRef: RefObject<HTMLElement | null>; onClose(): void
  onCancel(id: string): Promise<unknown>; onRetry(id: string): Promise<unknown>
}>) {
  const t = libraryCopy[language], titleId = useId(), closeRef = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState<string>(), [pending, setPending] = useState<ReadonlySet<string>>(new Set()), [error, setError] = useState('')
  const pendingRef = useRef(new Set<string>())
  const run = async (batchId: string, action: () => Promise<unknown>) => {
    if (pendingRef.current.has(batchId)) return
    pendingRef.current.add(batchId); setPending(new Set(pendingRef.current)); setError('')
    try { await action() } catch (failure) { setError(libraryError(failure, language)) }
    finally { pendingRef.current.delete(batchId); setPending(new Set(pendingRef.current)) }
  }
  return <ModalSurface open={open} portal labelledBy={titleId} openerRef={openerRef} initialFocusRef={closeRef} onClose={onClose} backdropClassName="library-modal-backdrop library-drawer-backdrop" surfaceClassName="library-imports-panel">
    <header className="library-dialog-header"><h2 id={titleId}>{t.imports}</h2><button ref={closeRef} type="button" className="icon-button" onClick={onClose} aria-label={t.close}><X size={19} /></button></header>
    <p className="library-help">{t.importHint}</p>
    {error ? <p role="alert" className="library-dialog-error">{error}</p> : null}
    <div className="library-batch-list">{batches.length ? batches.map((batch) => {
      const counts = batch.items.reduce<Record<string, number>>((total, item) => { total[item.state] = (total[item.state] ?? 0) + 1; return total }, {})
      const completed = counts.succeeded ?? 0, show = expanded === batch.id
      return <article className="library-batch" key={batch.id} data-batch-id={batch.id}>
        <button type="button" className="library-batch-heading" aria-expanded={show} onClick={() => setExpanded(show ? undefined : batch.id)}><div><strong>{new Date(batch.createdAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}</strong><small>{t[batch.state]} · {completed} / {batch.items.length} {t.items}</small></div><ChevronDown size={16} className={show ? 'library-rotated' : ''} /></button>
        <progress max={batch.items.length || 1} value={completed} aria-label={`${t.succeeded}: ${completed} / ${batch.items.length}`} />
        <div className="library-batch-counts">{Object.entries(counts).map(([state, count]) => <span key={state}>{t[state as keyof typeof t]} {count}</span>)}</div>
        <div className="library-batch-actions">{batch.state === 'running' ? <button type="button" className="secondary-button" disabled={pending.has(batch.id) || batch.cancelRequested} onClick={() => void run(batch.id, () => onCancel(batch.id))}>{t.cancel}</button> : batch.items.some((item) => item.state !== 'succeeded' && item.retryable !== false) ? <button type="button" className="secondary-button" disabled={pending.has(batch.id)} onClick={() => void run(batch.id, () => onRetry(batch.id))}><RefreshCw size={14} />{t.retryRemaining}</button> : null}</div>
        {show ? <ol className="library-batch-items">{batch.items.map((item) => <li key={item.id} data-state={item.state}><div><strong title={item.name}>{item.name}</strong><small>{t[item.state]}{item.reusedExisting ? ` · ${t.reused}` : ''}</small>{item.reason === 'batch_limit' ? <small>{t.batchLimit}</small> : item.reason === 'interrupted' ? <small>{t.interruptedHint}</small> : null}{item.errorCode ? <small>{libraryError({ code: item.errorCode }, language)} <code>{item.errorCode}</code></small> : null}</div>{item.state === 'succeeded' ? <Check aria-hidden="true" size={16} /> : null}</li>)}</ol> : null}
      </article>
    }) : <p className="library-empty-small">{t.noImports}</p>}</div>
  </ModalSurface>
}
