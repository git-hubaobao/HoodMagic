import { FormSelect } from '../../components/FormSelect'
import { Save, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import type { CreateLibraryTextRequest, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { LibraryQueryController } from './LibraryQueryController'
import { libraryCopy, libraryError } from './libraryCopy'

export type LibraryTextSeed = Readonly<{ id: string; title: string; content: string; format: 'plain' | 'markdown'; folderId: string | null; copiedFromEntryId?: string }>
/** Editing creates a new immutable original. A failed save leaves the complete text in this editor. */
export function LibraryTextEditor({ seed, api, controller, language, openerRef, onClose, onSaved }: Readonly<{
  seed: LibraryTextSeed; api: WorkbenchLibraryApi; controller: LibraryQueryController; language: 'zh' | 'en'
  openerRef: RefObject<HTMLElement | null>; onClose(): void; onSaved(): void
}>) {
  const t = libraryCopy[language], titleId = useId()
  const [title, setTitle] = useState(seed.title), [content, setContent] = useState(seed.content), [format, setFormat] = useState(seed.format)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirm, setConfirm] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null), keepRef = useRef<HTMLButtonElement>(null)
  const state = useRef({ alive: true, closed: false, dirty: Boolean(seed.title || seed.content), busy: false })
  const operation = useRef<string | undefined>(undefined)
  const saving = useRef<Promise<boolean> | undefined>(undefined)
  const leave = useRef<{ resolve(): void; reject(error: Error): void; promise: Promise<void> } | undefined>(undefined)
  const callbacks = useRef({ onClose, onSaved })
  callbacks.current = { onClose, onSaved }
  state.current.dirty = Boolean(title || content)
  useEffect(() => {
    state.current.alive = true
    const unregister = workspaceLeaveBarrier.register({ id: `library-text:${seed.id}`, prepare: async () => {
      if (saving.current) await saving.current
      if (state.current.closed) return
      if (!state.current.dirty) { state.current.closed = true; callbacks.current.onClose(); return }
      if (!leave.current) {
        let resolve!: () => void, reject!: (error: Error) => void
        const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
        leave.current = { resolve, reject, promise }
      }
      setConfirm(true)
      return leave.current.promise
    } })
    return () => { state.current.alive = false; unregister(); const pending = leave.current; leave.current = undefined; if (pending) pending.reject(new Error('draft_not_persisted')) }
  }, [seed.id])
  useEffect(() => { if (confirm) keepRef.current?.focus({ preventScroll: true }) }, [confirm])
  const close = () => {
    if (state.current.busy) return
    if (state.current.dirty) setConfirm(true)
    else { state.current.closed = true; onClose() }
  }
  const keep = () => {
    const pending = leave.current; leave.current = undefined
    pending?.reject(new Error('draft_not_persisted'))
    setConfirm(false)
  }
  const discard = () => {
    if (state.current.busy) return
    state.current.closed = true
    const pending = leave.current; leave.current = undefined
    pending?.resolve(); onClose()
  }
  const changed = () => { operation.current = undefined; setError('') }
  const save = (): Promise<boolean> => {
    if (saving.current) return saving.current
    if (!title.trim()) { setError(t.name); titleRef.current?.focus(); return Promise.resolve(false) }
    const request: CreateLibraryTextRequest = { operationId: operation.current ??= crypto.randomUUID(), title, content, format, folderId: seed.folderId, ...(seed.copiedFromEntryId ? { copiedFromEntryId: seed.copiedFromEntryId } : {}) }
    state.current.busy = true; setBusy(true); setError('')
    const work = controller.run(request.operationId, () => api.createWorkbenchText(request)).then(() => {
      state.current.closed = true
      const pending = leave.current; leave.current = undefined; pending?.resolve()
      if (state.current.alive) { callbacks.current.onSaved(); callbacks.current.onClose() }
      return true
    }).catch((failure: unknown) => { if (state.current.alive) setError(libraryError(failure, language)); return false }).finally(() => {
      state.current.busy = false; saving.current = undefined
      if (state.current.alive) setBusy(false)
    })
    saving.current = work; return work
  }
  return <ModalSurface open portal labelledBy={titleId} openerRef={openerRef} initialFocusRef={titleRef} onClose={close} backdropClassName="library-modal-backdrop" surfaceClassName="library-text-editor">
    <header className="library-dialog-header"><h2 id={titleId}>{confirm ? t.unsaved : seed.copiedFromEntryId ? t.editCopy : t.newText}</h2><button className="icon-button" type="button" aria-label={t.close} disabled={busy} onClick={close}><X size={19} /></button></header>
    {confirm ? <section className="library-confirm-text"><p>{t.unsavedHint}</p><div className="library-confirm-actions"><button ref={keepRef} className="secondary-button" type="button" disabled={busy} onClick={keep}>{t.keep}</button><button className="secondary-button library-danger" type="button" disabled={busy} onClick={discard}>{t.discard}</button><button className="primary-button" type="button" disabled={busy} onClick={() => void save()}><span className="action-label"><Save size={15} />{t.save}</span></button></div></section> : <form onSubmit={(event) => { event.preventDefault(); void save() }} aria-busy={busy}>
      <div className="library-text-fields"><label className="field"><span>{t.name}</span><input ref={titleRef} maxLength={240} value={title} onChange={(event) => { changed(); setTitle(event.target.value) }} readOnly={busy} required /></label><label className="field"><span>{t.format}</span><FormSelect value={format} disabled={busy} onChange={(event) => { changed(); setFormat(event.target.value as 'plain' | 'markdown') }}><option value="plain">{t.plain}</option><option value="markdown">{t.markdown}</option></FormSelect></label></div>
      <label className="library-textarea-label"><span>{t.content}</span><textarea spellCheck value={content} readOnly={busy} onChange={(event) => { changed(); setContent(event.target.value) }} /></label>
      <footer className="library-dialog-footer"><button className="secondary-button" type="button" disabled={busy} onClick={close}>{t.cancel}</button><button className="primary-button" disabled={busy || !title.trim()} type="submit"><span className="action-label"><Save size={15} />{busy ? t.registering : t.save}</span></button></footer>
    </form>}
    {error ? <p className="library-dialog-error" role="alert">{error}</p> : null}
  </ModalSurface>
}
