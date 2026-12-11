import { X } from 'lucide-react'
import { useRef, useState, useSyncExternalStore, type JSX } from 'react'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { ChatResultCanvasReceipt } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { canvasTransferCopy, canvasTransferErrorMessage } from '../../i18n/features/canvasTransfer'
import { formatMessage } from '../../i18n'
import type { ChatResultCanvasTransferController } from './ChatResultCanvasTransferController'
import { canvasTransferReceiptTargetTitle } from './canvasTransferTargetLabels'
import './canvasTransfer.css'

/** Persistent actionable feedback, separate from a transient toast and the original Chat state. */
export function ChatResultCanvasTransferNotice({
  controller, language, onOpenCanvas,
}: Readonly<{
  controller: ChatResultCanvasTransferController
  language: InterfaceLanguage
  onOpenCanvas?: ((receipt: ChatResultCanvasReceipt) => Promise<void>) | undefined
}>): JSX.Element | null {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const c = canvasTransferCopy(language), guard = useRef(false)
  const [opening, setOpening] = useState(false), [failed, setFailed] = useState(false)
  if (state.open || (!state.receipt && !state.request)) return null
  const receipt = state.receipt
  const targetTitle = receipt ? canvasTransferReceiptTargetTitle(
    receipt, state.targets, language,
    state.targetMode === 'existing' && state.selectedId === receipt.targetWorkspaceItemId ? state.targetTitle : undefined,
  ) : ''
  const open = async () => {
    if (!receipt || !onOpenCanvas || guard.current) return
    guard.current = true
    setOpening(true); setFailed(false)
    try { await onOpenCanvas(receipt); controller.dismissNotice() }
    catch { setFailed(true) }
    finally { guard.current = false; setOpening(false) }
  }
  return (
    <aside className="canvas-transfer-notice" aria-label={c.title}>
      <p role="status" aria-live="polite">{receipt ? formatMessage(c.added, { title: targetTitle }) : c.pending}</p>
      {failed ? <p className="canvas-transfer-error" role="alert">{canvasTransferErrorMessage({ code: 'transfer_open_failed' }, language)}</p> : null}
      {receipt ? (
        <div className="canvas-transfer-notice__actions">
          {onOpenCanvas ? <button className="secondary-button" type="button" disabled={opening} onClick={() => void open()}>{opening ? c.opening : c.openCanvas}</button> : null}
          <button className="icon-button" type="button" disabled={opening} aria-label={c.close} onClick={() => controller.dismissNotice()}><X aria-hidden="true" size={16} /></button>
        </div>
      ) : <button className="secondary-button" type="button" onClick={() => controller.reopen()}>{c.continue}</button>}
    </aside>
  )
}
