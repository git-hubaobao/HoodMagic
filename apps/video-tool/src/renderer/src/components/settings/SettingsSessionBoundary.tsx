import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../ModalSurface'
import { SettingsDraftContext } from './SettingsDraftContext'
import { SettingsDraftSession } from './SettingsDraftSession'

/** This boundary must mount only while Settings is open. */
export function SettingsSessionBoundary({ language, onClose, children }: Readonly<{
  language: 'zh' | 'en'
  onClose(): void
  children(requestClose: () => void): ReactNode
}>) {
  const [session] = useState(() => new SettingsDraftSession())
  const [confirming, setConfirming] = useState(false)
  const titleId = useId()
  const mounted = useRef(false)
  useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  useEffect(() => {
    mounted.current = true
    const remove = workspaceLeaveBarrier.register({
      id: 'settings-draft-session',
      prepare: async (reason) => {
        if (reason !== 'window-close') return
        if (!session.hasChanges && !session.hasPendingSave) return
        setConfirming(true)
        throw new Error('Settings contains unsaved edits or a pending save.')
      },
    })
    return () => {
      remove()
      mounted.current = false
      queueMicrotask(() => { if (!mounted.current) session.dispose() })
    }
  }, [session])
  const close = () => {
    if (session.hasChanges || session.hasPendingSave) setConfirming(true)
    else onClose()
  }
  const zh = language === 'zh'
  return <SettingsDraftContext.Provider value={session}>
    {children(close)}
    <ModalSurface open={confirming} portal labelledBy={titleId} backdropClassName="modal-backdrop settings-discard-backdrop" surfaceClassName="modal-panel settings-discard-panel" onClose={() => setConfirming(false)}>
      <header className="settings-dialog-header"><h2 id={titleId}>{session.hasPendingSave ? (zh ? '设置正在保存' : 'Settings are being saved') : (zh ? '保留未保存的修改？' : 'Keep your unsaved changes?')}</h2><button type="button" className="icon-button" aria-label={zh ? '关闭' : 'Close'} onClick={() => setConfirming(false)}><X size={18} aria-hidden="true" /></button></header>
      <p>{session.hasPendingSave ? (zh ? '保存请求尚未完成。当前输入和配置会保留，请返回设置查看结果。' : 'The save has not completed. Your edits are preserved; return to Settings to see the result.') : (zh ? '继续编辑会保留所有标签页的输入。放弃修改只清除本次未保存草稿，不会撤销已经保存的配置。' : 'Continue editing to preserve drafts across every tab. Discard removes only unsaved drafts, not configurations already saved.')}</p>
      <footer className="settings-form-actions">
        {!session.hasPendingSave ? <button type="button" className="secondary-button" onClick={() => { session.dispose(); setConfirming(false); onClose() }}>{zh ? '放弃未保存修改' : 'Discard unsaved changes'}</button> : null}
        <button type="button" className="primary-button" onClick={() => setConfirming(false)}><span className="action-label">{zh ? '继续编辑' : 'Continue editing'}</span></button>
      </footer>
    </ModalSurface>
  </SettingsDraftContext.Provider>
}
