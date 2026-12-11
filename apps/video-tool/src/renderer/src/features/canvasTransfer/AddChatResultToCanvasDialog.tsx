import { FileAudio, Image, Plus, Video, X } from 'lucide-react'
import { useEffect, useId, useRef, useSyncExternalStore, type JSX, type RefObject } from 'react'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { FormSelect } from '../../components/FormSelect'
import { ModalSurface } from '../../components/ModalSurface'
import { canvasTransferCopy, canvasTransferErrorMessage } from '../../i18n/features/canvasTransfer'
import type { ChatResultCanvasTransferController } from './ChatResultCanvasTransferController'
import { canvasTransferTargetLabels } from './canvasTransferTargetLabels'
import './canvasTransfer.css'

const newTargetValue = '__new_canvas__'
export function AddChatResultToCanvasDialog({
  controller, language, openerRef,
}: Readonly<{
  controller: ChatResultCanvasTransferController
  language: InterfaceLanguage
  openerRef?: RefObject<HTMLElement | null>
}>): JSX.Element | null {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const c = canvasTransferCopy(language)
  const titleId = useId(), targetId = useId(), nameId = useId(), errorId = useId()
  const closeRef = useRef<HTMLButtonElement>(null), nameRef = useRef<HTMLInputElement>(null)
  const pending = Boolean(state.request)
  const busy = state.status === 'submitting' || state.status === 'recovering'
  const loading = state.targetsStatus === 'loading'
  const intent = state.intent
  useEffect(() => {
    if (state.open && state.targetMode === 'new' && !pending && !loading) nameRef.current?.focus()
  }, [state.open, state.targetMode, pending, loading])
  if (!state.open || !intent) return null
  const targetLabels = canvasTransferTargetLabels(state.targets, language)
  const Icon = intent.mediaKind === 'image' ? Image : intent.mediaKind === 'video' ? Video : FileAudio
  const previewUrl = intent.source.kind === 'image_artifact' &&
    intent.previewUrl === `hoodmagic-image://artifact/${encodeURIComponent(intent.source.artifactId)}` ? intent.previewUrl : undefined
  const targetInvalid = state.targetMode === 'existing' ? !state.selectedId : !state.newTitle.trim()
  return (
    <ModalSurface
      open portal labelledBy={titleId}
      backdropClassName="canvas-transfer-backdrop"
      surfaceClassName="canvas-transfer-dialog"
      onClose={() => controller.close()}
      initialFocusRef={closeRef}
      {...(openerRef ? { openerRef } : {})}
    >
      <header className="canvas-transfer-dialog__header">
        <h2 id={titleId}>{c.title}</h2>
        <button ref={closeRef} className="icon-button" type="button" disabled={busy} aria-label={c.close} onClick={() => controller.close()}>
          <X aria-hidden="true" size={18} />
        </button>
      </header>
      <form
        className="canvas-transfer-dialog__form"
        onSubmit={(event) => { event.preventDefault(); if (!busy) void controller.submit(language) }}
      >
        <div className="canvas-transfer-dialog__body">
          <div className="canvas-transfer-source">
            <div className="canvas-transfer-source__media" aria-hidden="true">
              {previewUrl ? <img src={previewUrl} alt="" /> : <Icon size={24} />}
            </div>
            <div className="canvas-transfer-source__summary">
              <strong>{intent.title || c[`${intent.mediaKind === 'image' ? 'image' : intent.mediaKind === 'video' ? 'video' : 'audio'}Result`]}</strong>
              <span>{c[intent.mediaKind]}</span>
            </div>
          </div>
          {loading ? <p role="status" aria-live="polite">{c.loading}</p> : null}
          {state.targetsStatus === 'failed' && !pending ? (
            <div className="canvas-transfer-feedback">
              <p id={errorId} role="alert">{canvasTransferErrorMessage(state.error, language)}</p>
              <button className="secondary-button" type="button" onClick={() => void controller.reloadTargets()}>{c.retry}</button>
            </div>
          ) : null}
          {state.targetsStatus === 'ready' || pending ? (
            <>
              {!state.targets.length && !pending ? <p className="canvas-transfer-empty">{c.empty}</p> : null}
              <div className="canvas-transfer-field">
                <label htmlFor={targetId}>{c.target}</label>
                <FormSelect
                  id={targetId} aria-label={c.target} value={state.targetMode === 'new' ? newTargetValue : state.selectedId}
                  disabled={busy || pending} onChange={({ target }) => target.value === newTargetValue ? controller.chooseNew() : controller.selectExisting(target.value)}
                >
                  <option value="">{c.chooseTarget}</option>
                  {state.targets.map((target) => (
                    <option key={target.workspaceItemId} value={target.workspaceItemId}>
                      {targetLabels.get(target.workspaceItemId)}
                    </option>
                  ))}
                  {pending && state.request?.target.kind === 'existing' && !state.targets.some((target) => target.workspaceItemId === state.selectedId) ? (
                    <option value={state.selectedId}>{state.targetTitle ?? c.target}</option>
                  ) : null}
                  <option value={newTargetValue}>{c.newCanvas}</option>
                </FormSelect>
              </div>
              {state.targetMode === 'new' ? (
                <div className="canvas-transfer-field">
                  <label htmlFor={nameId}>{c.name}</label>
                  <input
                    ref={nameRef} id={nameId} value={state.newTitle} maxLength={120}
                    placeholder={c.namePlaceholder} autoComplete="off" readOnly={busy || pending}
                    aria-invalid={state.error?.code === 'transfer_title_required' || state.error?.code === 'transfer_title_invalid'}
                    {...(state.error ? { 'aria-describedby': errorId } : {})}
                    onChange={(event) => controller.setNewTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
                    }}
                  />
                </div>
              ) : (
                !pending ? <button className="secondary-button canvas-transfer-new" type="button" onClick={() => controller.chooseNew()}>
                  <Plus aria-hidden="true" size={16} />{c.newCanvas}
                </button> : null
              )}
              {pending ? <p className="canvas-transfer-pending">{c.pendingHint}</p> : null}
            </>
          ) : null}
          {state.error && state.targetsStatus !== 'failed' ? (
            <p className="canvas-transfer-error" role="alert" id={errorId}>{canvasTransferErrorMessage(state.error, language, pending)}</p>
          ) : null}
        </div>
        <footer className="canvas-transfer-dialog__actions">
          <button className="secondary-button" type="button" disabled={busy} onClick={() => controller.close()}>{c.cancel}</button>
          <button
            className="primary-button" type="submit" aria-busy={busy}
            disabled={busy || (!pending && (state.targetsStatus !== 'ready' || targetInvalid))}
          ><span className="action-label">
            {busy ? state.status === 'recovering' ? c.recovering : c.adding : pending ? state.error?.retryable === false ? c.check : c.recover : c.title}
          </span></button>
        </footer>
      </form>
    </ModalSurface>
  )
}
