import { FormSelect } from '../../components/FormSelect'
import { X } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import type { TemplateMetadataInput, WorkbenchTemplateFolder } from '../../../../shared/workbench/templates'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { templateCopy, templateError, templateFolderLabel, templateMutationRejected, TemplateSaveStageError } from './templateUi'

export type TemplateEditorSeed = Readonly<{
  key: string
  title: string
  metadata: TemplateMetadataInput
  prompt?: string
  copied?: boolean
  submitLabel?: string
  pendingValue?: TemplateEditorValue
}>
export type TemplateEditorValue = Readonly<{
  operationId: string
  metadata: TemplateMetadataInput
  prompt?: string
  asCopy?: boolean
}>
/** A save retry reuses its frozen payload; drafts never become a second accepted creation after a lost reply. */
export function TemplateEditorDialog({
  seed,
  folders,
  language,
  openerRef,
  onSave,
  onClose,
  options,
  onReturnToCanvas,
  onRetainAndClose,
  onDiscard,
  canvasSave = false,
  savePreview,
  onCancel,
}: Readonly<{
  seed: TemplateEditorSeed
  folders: readonly WorkbenchTemplateFolder[]
  language: 'zh' | 'en'
  openerRef?: RefObject<HTMLElement | null>
  onSave(value: TemplateEditorValue): Promise<void | 'preview'>
  onClose(): void
  options?(locked: boolean, loadMetadata: (metadata: TemplateMetadataInput) => void): ReactNode
  onReturnToCanvas?(value: TemplateEditorValue): Promise<void> | void
  onRetainAndClose?(value: TemplateEditorValue): Promise<void>
  onDiscard?(): Promise<void>
  /** Canvas keeps its save protocol in the background and returns directly to its document. */
  canvasSave?: boolean
  savePreview?: ReactNode
  onCancel?(value: TemplateEditorValue): Promise<void> | void
}>) {
  const c = templateCopy(language),
    titleId = useId(),
    folderInputId = useId()
  const [metadata, setMetadata] = useState(seed.metadata),
    [prompt, setPrompt] = useState(seed.prompt ?? '')
  const [tags, setTags] = useState(seed.metadata.tags.join(', '))
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(Boolean(seed.pendingValue)),
    [conflict, setConflict] = useState(false)
  const [preflightFailed, setPreflightFailed] = useState(false)
  const previewHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (savePreview) previewHeading.current?.focus() }, [Boolean(savePreview)])
  const field = useRef<HTMLInputElement>(null),
    keepButton = useRef<HTMLButtonElement>(null)
  const life = useRef({ live: true, closed: false, dirty: false, busy: false })
  const payload = useRef<TemplateEditorValue | undefined>(seed.pendingValue),
    pending = useRef<Promise<boolean> | undefined>(undefined)
  const leave = useRef<{ promise: Promise<void>; resolve(): void; reject(error: Error): void } | undefined>(undefined)
  const callbacks = useRef({ onSave, onClose })
  callbacks.current = { onSave, onClose }
  const directClose = useRef<() => Promise<void>>(async () => {})
  life.current.dirty =
    Boolean(seed.copied) ||
    JSON.stringify(metadata) !== JSON.stringify(seed.metadata) ||
    tags !== seed.metadata.tags.join(', ') ||
    prompt !== (seed.prompt ?? '')
  useEffect(() => {
    life.current.live = true
    const unregister = workspaceLeaveBarrier.register({
      id: `template-editor:${seed.key}`,
      prepare: async () => {
        await pending.current
        if (life.current.closed) return
        if (canvasSave) { await directClose.current(); return }
        if (!life.current.dirty && !payload.current) {
          life.current.closed = true
          callbacks.current.onClose()
          return
        }
        if (!leave.current) {
          let resolve!: () => void, reject!: (error: Error) => void
          const promise = new Promise<void>((yes, no) => {
            resolve = yes
            reject = no
          })
          leave.current = { promise, resolve, reject }
        }
        setConfirm(true)
        return leave.current.promise
      },
    })
    return () => {
      life.current.live = false
      unregister()
      const waiter = leave.current
      leave.current = undefined
      waiter?.reject(new Error('draft_not_persisted'))
    }
  }, [seed.key])
  useEffect(() => {
    if (confirm) keepButton.current?.focus()
  }, [confirm])
  const close = () => {
    if (life.current.busy) return
    if (canvasSave) { void directClose.current().catch(() => {}); return }
    if (life.current.dirty || payload.current) setConfirm(true)
    else {
      life.current.closed = true
      onClose()
    }
  }
  const keep = () => {
    const waiter = leave.current
    leave.current = undefined
    waiter?.reject(new Error('draft_not_persisted'))
    setConfirm(false)
  }
  const discard = async () => {
    if (life.current.busy || payload.current) return
    life.current.busy = true; setBusy(true)
    try {
      await onDiscard?.()
      life.current.closed = true
      const waiter = leave.current
      leave.current = undefined
      waiter?.resolve()
      onClose()
    } catch (failure) { if (life.current.live) setError(templateError(failure, language)) }
    finally { life.current.busy = false; if (life.current.live) setBusy(false) }
  }
  const draftValue = (): TemplateEditorValue => ({ operationId: payload.current?.operationId ?? crypto.randomUUID(), metadata: { ...metadata, tags: tags.split(/[,，]/u).map((tag) => tag.trim()).filter(Boolean) }, ...(seed.prompt === undefined ? {} : { prompt }) })
  directClose.current = async () => {
    if (life.current.busy || life.current.closed) return
    life.current.busy = true; setBusy(true)
    try {
      await onCancel?.(payload.current ?? draftValue())
      life.current.closed = true
      leave.current?.resolve(); leave.current = undefined
      if (life.current.live) callbacks.current.onClose()
    } catch (failure) {
      if (life.current.live) setError(templateError(failure, language))
      throw failure
    }
    finally { life.current.busy = false; if (life.current.live) setBusy(false) }
  }
  const retainAndClose = async () => {
    if (!onRetainAndClose || life.current.busy || !payload.current) return
    life.current.busy = true; setBusy(true)
    try {
      await onRetainAndClose(payload.current)
      life.current.closed = true; leave.current?.resolve(); leave.current = undefined
      if (life.current.live) onClose()
    } catch (failure) { if (life.current.live) setError(templateError(failure, language)) }
    finally { life.current.busy = false; if (life.current.live) setBusy(false) }
  }
  const returnToCanvas = async () => {
    if (!onReturnToCanvas || life.current.busy || payload.current) return
    // Returning to this Canvas must not approve a pending project/App departure.
    leave.current?.reject(new Error('draft_not_persisted')); leave.current = undefined
    life.current.busy = true; setBusy(true)
    try { await onReturnToCanvas(draftValue()); life.current.closed = true }
    catch (failure) { if (life.current.live) setError(templateError(failure, language)) }
    finally { life.current.busy = false; if (life.current.live) setBusy(false) }
  }
  const copyDraftAndClose = async () => {
    if (life.current.busy) return
    life.current.busy = true
    setBusy(true)
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            format: 'hoodmagic-template-draft',
            metadata,
            tags,
            prompt,
            pendingOperationId: payload.current?.operationId,
          },
          null,
          2,
        ),
      )
      if (!life.current.live) return
      life.current.closed = true
      const waiter = leave.current
      leave.current = undefined
      waiter?.resolve()
      onClose()
    } catch (failure) {
      if (life.current.live) setError(templateError(failure, language))
    } finally {
      life.current.busy = false
      if (life.current.live) setBusy(false)
    }
  }
  const save = (asCopy = false): Promise<boolean> => {
    if (pending.current) return pending.current
    if (!metadata.title.trim()) {
      field.current?.focus()
      return Promise.resolve(false)
    }
    payload.current ??= {
      operationId: crypto.randomUUID(),
      metadata: {
        ...metadata,
        title: metadata.title.trim(),
        tags: [
          ...new Set(
            tags
              .split(/[,，]/u)
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        ],
      },
      ...(seed.prompt === undefined ? {} : { prompt }),
      ...(asCopy ? { asCopy: true } : {}),
    }
    life.current.busy = true
    setBusy(true)
    setError('')
    const work = callbacks.current
      .onSave(payload.current)
      .then(
        (result) => {
          if (result === 'preview') {
            if (life.current.live) setUnconfirmed(false)
            return false
          }
          life.current.closed = true
          payload.current = undefined
          const waiter = leave.current
          leave.current = undefined
          waiter?.resolve()
          if (life.current.live) callbacks.current.onClose()
          return true
        },
        (failure: unknown) => {
          // Keep the exact request after a transport failure. Retrying the same command is
          // the only action until Main acknowledges it; never silently clear the draft.
          const preflight = failure instanceof TemplateSaveStageError
          const rejected = preflight || templateMutationRejected(failure)
          if (rejected) payload.current = undefined
          if (life.current.live) {
            setUnconfirmed(!rejected)
            setPreflightFailed(preflight)
            setConflict(
              Boolean(
                failure &&
                  typeof failure === 'object' &&
                  'code' in failure &&
                  failure.code === 'template_revision_conflict',
              ),
            )
            setError(canvasSave && (!rejected || preflight && !failure.code)
              ? (language === 'zh' ? '保存未完成，输入已保留。请重试。' : 'Saving could not finish. Your input is preserved; please try again.')
              : templateError(failure, language))
          }
          return false
        },
      )
      .finally(() => {
        life.current.busy = false
        pending.current = undefined
        if (life.current.live) setBusy(false)
      })
    pending.current = work
    return work
  }
  const locked = busy || unconfirmed
  const update = (patch: Partial<TemplateMetadataInput>) => {
    setMetadata((value) => ({ ...value, ...patch }))
    setError('')
  }
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      {...(openerRef ? { openerRef } : {})}
      initialFocusRef={field}
      onClose={close}
      backdropClassName="template-modal-backdrop"
      surfaceClassName="template-editor-dialog"
    >
      <header className="template-dialog-header">
        <h2 id={titleId} ref={previewHeading} tabIndex={savePreview ? -1 : undefined}>{confirm ? c.unsaved : seed.title}</h2>
        <button type="button" className="icon-button" disabled={busy} aria-label={c.close} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {confirm ? (
        <div className="template-confirm">
          <p>{unconfirmed ? c.pendingSave : c.unsavedHint}</p>
          <footer>
            <button ref={keepButton} type="button" className="secondary-button" disabled={busy} onClick={keep}>
              {unconfirmed ? c.viewPending : c.keep}
            </button>
            {unconfirmed ? (
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void (onRetainAndClose ? retainAndClose() : copyDraftAndClose())}
              >
                {onRetainAndClose ? c.retainClose : c.draftCopyClose}
              </button>
            ) : (
              <button type="button" className="secondary-button" disabled={locked} onClick={() => void discard()}>
                {c.discard}
              </button>
            )}
            <button type="button" className="primary-button" disabled={busy} onClick={() => void save()}><span className="action-label">
              {unconfirmed ? c.retrySame : c.save}
            </span></button>
          </footer>
        </div>
      ) : (
        <form
          className="template-editor-form"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="template-editor-scroll">
            {savePreview ?? <>
            <div className="template-editor-fields">
              <label className="text-input-label">
                <span className="text-input-label__text">{c.name}</span>
                <input
                  ref={field}
                  required
                  maxLength={240}
                  value={metadata.title}
                  readOnly={locked}
                  onChange={(event) => update({ title: event.target.value })}
                />
              </label>
              <label htmlFor={folderInputId}>
                {c.folders}
                <FormSelect
                  id={folderInputId}
                  aria-label={c.folders}
                  disabled={locked}
                  value={metadata.folderId ?? ''}
                  onChange={(event) => update({ folderId: event.target.value || null })}
                >
                  <option value="">{c.root}</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {templateFolderLabel(folder.id, folders)}
                    </option>
                  ))}
                </FormSelect>
              </label>
            </div>
            <label className="text-input-label">
              <span className="text-input-label__text">{c.description}</span>
              <input
                maxLength={2000}
                value={metadata.description}
                readOnly={locked}
                onChange={(event) => update({ description: event.target.value })}
              />
            </label>
            <label className="text-input-label">
              <span className="text-input-label__text">{c.tags}</span>
              <input
                maxLength={4000}
                value={tags}
                readOnly={locked}
                onChange={(event) => {
                  setTags(event.target.value)
                  setError('')
                }}
              />
            </label>
            {seed.prompt !== undefined ? (
              <label className="template-editor-body text-input-label">
                <span className="text-input-label__text">{c.body}</span>
                <textarea
                  value={prompt}
                  readOnly={locked}
                  spellCheck
                  onChange={(event) => {
                    setPrompt(event.target.value)
                    setError('')
                  }}
                />
              </label>
            ) : null}
            {options?.(locked, (next) => {
              setMetadata(next)
              setTags(next.tags.join(', '))
              setError('')
            })}
            <label className="template-checkbox">
              <input
                type="checkbox"
                checked={metadata.favorite}
                disabled={locked}
                onChange={(event) => update({ favorite: event.target.checked })}
              />
              <span>{c.favorite}</span>
            </label>
            </>}
            {unconfirmed && !canvasSave ? <p className="template-help">{c.pendingSave}</p> : null}
            {error ? (
              <p role="alert" className="template-error">
                {error}
              </p>
            ) : null}
          </div>
          <footer className="template-dialog-footer">
            <button className="secondary-button" type="button" disabled={busy} onClick={close}>
              {c.cancel}
            </button>
            {!canvasSave && preflightFailed && onReturnToCanvas ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void returnToCanvas()}>{c.returnCanvas}</button> : null}
            {!canvasSave && unconfirmed && onRetainAndClose ? <button className="secondary-button" type="button" disabled={busy} onClick={() => void retainAndClose()}>{c.retainClose}</button> : null}
            {conflict && !unconfirmed ? (
              <button
                className="secondary-button"
                type="button"
                disabled={busy || !metadata.title.trim()}
                onClick={() => void save(true)}
              >
                {c.saveCopy}
              </button>
            ) : null}
            <button className="primary-button" type="submit" disabled={busy || !metadata.title.trim()}><span className="action-label">
              {savePreview ? (unconfirmed ? c.retrySame : c.confirmTemplate) : canvasSave ? c.save : unconfirmed ? c.retrySame : (seed.submitLabel ?? c.save)}
            </span></button>
          </footer>
        </form>
      )}
      {confirm && error ? (
        <p role="alert" className="template-error">
          {error}
        </p>
      ) : null}
    </ModalSurface>
  )
}
