import { useId, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import { ModalSurface } from '../../../components/ModalSurface'
import '../../templates/templates.css'

export function canvasSaveFailureReason(code: string | undefined, zh: boolean): string {
  const reasons: Record<string, [string, string]> = {
    canvas_request_invalid: ['保存请求未通过校验，请检查最近的修改后重试。', 'The save request was rejected. Check the latest edit and retry.'],
    canvas_graph_invalid: ['画板内容未通过校验，请修正问题节点后重试。', 'The Canvas content was rejected. Correct the affected nodes and retry.'],
    canvas_frame_dependency_invalid: ['固定帧引用已失效，请重新选择素材或移除引用。', 'A fixed frame reference is invalid. Select valid media or remove the reference.'],
    canvas_reference_invalid: ['所选素材引用不可用，请修正引用后重试。', 'A selected media reference is unavailable. Correct it and retry.'],
    canvas_persistence_failed: ['画板文件未能写入，请检查磁盘空间和访问权限后重试。', 'The Canvas file could not be written. Check disk space and access permissions, then retry.'],
    canvas_command_identity_conflict: ['保存内容发生冲突，请继续编辑后重试。', 'The save content conflicts with an earlier request. Continue editing and retry.'],
  }
  return reasons[code ?? '']?.[zh ? 0 : 1] ?? (zh ? '尚无法确认本次保存。当前编辑内容仍保留，请重试。' : 'The save is not confirmed. Your current edits are retained; please retry.')
}

export function CanvasSaveFailureDialog({ language, errorCode, retry, locate, onClose, openerRef }: Readonly<{
  language: 'zh' | 'en'; errorCode?: string
  retry(): Promise<unknown>; onClose(): void; openerRef: RefObject<HTMLButtonElement | null>
  locate?(): void
}>) {
  const zh = language === 'zh', id = useId(), busyRef = useRef(false)
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const run = async () => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setMessage('')
    try {
      await retry()
      onClose()
    } catch { setMessage(zh ? '保存尚未完成。当前编辑内容仍保留，请重试。' : 'The save did not complete. Your current edits are retained; please retry.') }
    finally { busyRef.current = false; setBusy(false) }
  }
  return <ModalSurface open portal labelledBy={id} backdropClassName="template-modal-backdrop" surfaceClassName="template-editor-dialog" openerRef={openerRef} onClose={() => { if (!busyRef.current) onClose() }}>
    <header className="template-dialog-header"><h2 id={id}>{zh ? '处理画板保存失败' : 'Resolve Canvas save failure'}</h2><button type="button" className="icon-button" aria-label={zh ? '关闭' : 'Close'} disabled={busy} onClick={() => { if (!busyRef.current) onClose() }}><X size={18} aria-hidden="true" /></button></header>
    <div className="template-transfer-body">
    <p className="template-help">{canvasSaveFailureReason(errorCode, zh)}</p>
    {message ? <p role="status">{message}</p> : null}
    </div>
    <div className="template-dialog-footer">
      {locate ? <button type="button" className="secondary-button" disabled={busy} onClick={() => { onClose(); locate() }}>{zh ? '定位问题节点' : 'Locate affected node'}</button> : null}
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{zh ? '继续编辑' : 'Continue editing'}</button>
      <button type="button" className="secondary-button" disabled={busy} aria-busy={busy} onClick={() => void run()}>{busy ? (zh ? '正在重试…' : 'Retrying…') : (zh ? '重试本次保存' : 'Retry this save')}</button>
    </div>
  </ModalSurface>
}
