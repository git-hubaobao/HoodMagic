import type { InterfaceLanguage } from '@hoodmagic/storage'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import './generation-message-compact.css'

/** The full accepted prompt stays available; folding changes presentation only. */
export function GenerationMessagePrompt({
  prompt,
  language,
  className = '',
}: Readonly<{
  prompt: string
  language: InterfaceLanguage
  className?: string
}>) {
  const [expanded, setExpanded] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  const [overflow, setOverflow] = useState(false)
  const textId = useId()
  const previousPrompt = useRef(prompt)
  useLayoutEffect(() => {
    if (previousPrompt.current !== prompt) {
      previousPrompt.current = prompt
      setExpanded(false)
    }
  }, [prompt])
  useLayoutEffect(() => {
    const element = textRef.current
    if (!element || element.textContent !== prompt) return
    const measure = () => {
      if (!expanded) setOverflow(element.scrollHeight > element.clientHeight + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [prompt, expanded])
  return (
    <div className="generation-message-prompt" data-expanded={expanded}>
      <p ref={textRef} id={textId} className={`generation-message-entry__prompt ${className}`.trim()}>
        {prompt}
      </p>
      {overflow || expanded ? (
        <button
          type="button"
          className="ghost-button generation-message-prompt__toggle"
          aria-expanded={expanded}
          aria-controls={textId}
          onClick={() => setExpanded(!expanded)}
        >
          {language === 'zh'
            ? expanded
              ? '收起提示词'
              : '展开提示词'
            : expanded
              ? 'Collapse prompt'
              : 'Expand prompt'}
        </button>
      ) : null}
    </div>
  )
}
