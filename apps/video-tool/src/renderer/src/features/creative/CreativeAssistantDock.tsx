import { Expand, PanelRightClose } from 'lucide-react'
import type { ReactNode } from 'react'
import './CreativeAssistantDock.css'

type Props = Readonly<{
  id: string
  mode: 'page' | 'dock' | 'hidden'
  language: 'zh' | 'en'
  onClose: () => void
  onOpenPage?: () => void
  children: ReactNode
}>

/** Switching presentation does not remount the conversation or its draft. */
export function CreativeAssistantDock({ id, mode, language, onClose, onOpenPage, children }: Props) {
  const zh = language === 'zh'
  const expand = zh ? '全页会话' : 'Full conversation'
  const collapse = zh ? '收起助手' : 'Close assistant'
  return (
    <div className="creative-assistant-host" data-mode={mode} id={id} hidden={mode === 'hidden'} inert={mode === 'hidden'}>
      {mode === 'dock' ? (
        <header className="creative-dock-actions">
          <h2>{zh ? '画布 Agent' : 'Canvas agent'}</h2>
          {onOpenPage && <button type="button" className="ghost-button" aria-label={expand} title={expand} onClick={onOpenPage}>
            <Expand size={16} aria-hidden />
          </button>}
          <button type="button" className="ghost-button" aria-label={collapse} title={collapse} onClick={onClose}>
            <PanelRightClose size={16} aria-hidden />
          </button>
        </header>
      ) : null}
      {children}
    </div>
  )
}
