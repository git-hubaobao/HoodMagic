import { useId, useRef, useState } from 'react'
import { ModalSurface } from '../../../components/ModalSurface'
import type { CanvasSelectionTarget } from '../../../../../shared/creative/contracts'

type MediaRange = Extract<CanvasSelectionTarget, { type: 'media_range' }>

function milliseconds(value: string): number | undefined {
  if (!/^\d+(?:\.\d{1,3})?$/u.test(value)) return undefined
  const result = Math.round(Number(value) * 1000)
  return Number.isSafeInteger(result) ? result : undefined
}

export function CanvasAssistantMediaRange({ language, durationMs, sourceHash, mediaKind, disabled, attach }: Readonly<{
  language: 'zh' | 'en'
  durationMs: number
  sourceHash: string
  mediaKind: 'video' | 'audio'
  disabled: boolean
  attach: (target: MediaRange) => Promise<boolean>
}>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const titleId = useId()
  const opener = useRef<HTMLButtonElement>(null)
  const firstInput = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState('0')
  const [end, setEnd] = useState(String(Math.min(durationMs, 5000) / 1000))
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const startMs = milliseconds(start)
  const endMs = milliseconds(end)
  const valid = startMs !== undefined && endMs !== undefined && startMs < endMs && endMs <= durationMs
  const close = () => { if (!submitting.current) setOpen(false) }
  return <>
    <button className="secondary-button" disabled={disabled} onClick={() => { setFailed(false); setOpen(true) }} ref={opener} type="button">{c('附加媒体片段', 'Attach media range')}</button>
    {open ? <ModalSurface open portal labelledBy={titleId} initialFocusRef={firstInput} openerRef={opener} onClose={close} backdropClassName="modal-backdrop" surfaceClassName="settings-panel">
      <header><h2 id={titleId}>{c('附加媒体片段', 'Attach media range')}</h2></header>
      <form onSubmit={event => {
        event.preventDefault()
        if (!valid || submitting.current || disabled || startMs === undefined || endMs === undefined) return
        submitting.current = true
        setPending(true); setFailed(false)
        void attach({ type: 'media_range', mediaKind, sourceHash, startMs, endMs }).then(ok => {
          if (ok) setOpen(false)
          else setFailed(true)
        }).catch(() => setFailed(true)).finally(() => { submitting.current = false; setPending(false) })
      }}>
        <p>{c('填写原件中的起止秒数。附加引用不代表模型已观看或听取媒体。', 'Enter start and end times in the original. Attaching this reference does not mean the model has viewed or heard it.')}</p>
        <label>{c('开始（秒）', 'Start (seconds)')} <input disabled={pending} ref={firstInput} type="number" min="0" max={durationMs / 1000} step="0.001" required value={start} onChange={event => setStart(event.currentTarget.value)} /></label>
        <label>{c('结束（秒）', 'End (seconds)')} <input disabled={pending} type="number" min="0.001" max={durationMs / 1000} step="0.001" required value={end} onChange={event => setEnd(event.currentTarget.value)} /></label>
        {failed ? <p role="alert">{c('此片段未附加，请核对当前节点与原件。', 'The range was not attached. Check the current node and original.')}</p> : null}
        <footer>
          <button className="secondary-button" disabled={pending} onClick={close} type="button">{c('取消', 'Cancel')}</button>
          <button className="primary-button" disabled={pending || disabled || !valid} type="submit"><span className="action-label">{pending?c('正在核对…','Verifying…'):c('附加','Attach')}</span></button>
        </footer>
      </form>
    </ModalSurface> : null}
  </>
}
