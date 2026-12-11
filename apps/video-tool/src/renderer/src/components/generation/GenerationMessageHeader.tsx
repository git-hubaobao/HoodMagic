import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { ReactNode } from 'react'
import { GenerationMessagePrompt } from './GenerationMessagePrompt'

export type GenerationMessageHeaderProps = Readonly<{
  prompt: string
  language: InterfaceLanguage
  metadata: readonly string[]
  status?: ReactNode
  className?: string
  promptClassName?: string
}>

/** Intrinsic-width text shares a row when it fits; long text keeps priority and wraps naturally. */
export function GenerationMessageHeader({
  prompt,
  language,
  metadata,
  status,
  className = '',
  promptClassName,
}: GenerationMessageHeaderProps) {
  return (
    <header className={`generation-message-entry__header generation-message-header ${className}`.trim()}>
      <GenerationMessagePrompt prompt={prompt} language={language} className={promptClassName ?? ''} />
      {metadata.length ? (
        <div className="generation-message-entry__metadata">
          {metadata
            .filter((value) => value.trim())
            .slice(0, 4)
            .map((value, index) => (
              <span key={`${index}:${value}`}>{value}</span>
            ))}
        </div>
      ) : null}
      {status ? (
        <output className="generation-message-header__status" aria-live="polite">
          {status}
        </output>
      ) : null}
    </header>
  )
}
