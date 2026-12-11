import { AtSign } from 'lucide-react'
import type { MouseEvent, RefObject } from 'react'

export const VideoPromptMentionTrigger = ({
  disabled,
  language,
  listboxId,
  onTrigger,
  open,
  triggerRef,
}: Readonly<{
  disabled: boolean
  language: 'zh' | 'en'
  listboxId: string
  onTrigger: () => void
  open: boolean
  triggerRef: RefObject<HTMLButtonElement | null>
}>) => {
  const label = language === 'zh' ? '引用素材' : 'Reference material'
  return (
    <button
      aria-controls={listboxId}
      aria-expanded={open}
      aria-label={label}
      className="video-prompt-mention-trigger nodrag nopan nowheel"
      data-video-prompt-material-trigger="true"
      disabled={disabled}
      onClick={onTrigger}
      onMouseDown={(event: MouseEvent<HTMLButtonElement>) => event.preventDefault()}
      ref={triggerRef}
      title={label}
      type="button"
    >
      <AtSign aria-hidden={true} size={14} />
    </button>
  )
}
