import type { ReactNode } from 'react'
import './CreativeAssistantDock.css'

type Props = Readonly<{
  id: string
  mode: 'page' | 'dock' | 'hidden'
  language: 'zh' | 'en'
  onClose: () => void
  onOpenPage: () => void
  children: ReactNode
}>

/** Switching presentation does not remount the conversation or its draft. */
export function CreativeAssistantDock({ id, mode, language, onClose, onOpenPage, children }: Props) {
  const zh = language === 'zh'
  return (
    <div className="creative-assistant-host" data-mode={mode} id={id} hidden={mode === 'hidden'} inert={mode === 'hidden'}>
      {mode === 'dock' ? (
        <header className="creative-dock-actions">
          <button type="button" onClick={onOpenPage}>{zh ? '全页会话' : 'Full conversation'}</button>
          <button type="button" onClick={onClose}>{zh ? '收起助手' : 'Close assistant'}</button>
        </header>
      ) : null}
      {children}
    </div>
  )
}
