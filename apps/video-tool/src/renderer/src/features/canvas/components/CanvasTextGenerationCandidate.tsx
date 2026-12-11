import type { JSX } from 'react'

export const CanvasTextGenerationCandidate = ({
  activeText,
  language,
}: Readonly<{
  activeText: string
  language: 'en' | 'zh'
}>): JSX.Element => (
  <section
    aria-label={language === 'zh' ? '\u751f\u6210\u5019\u9009' : 'Generation candidate'}
    className={'canvas-node-composer__candidate'}
  >
    <p>{activeText}</p>
  </section>
)
