import type { HTMLAttributes, ReactNode } from 'react'
import './generation-version-card.css'

export function GenerationVersionCard({
  as: Element = 'article',
  className,
  preview,
  footer,
  children,
  selected,
  mediaKind,
  ...attributes
}: Readonly<
  HTMLAttributes<HTMLElement> & {
    as?: 'article' | 'li'
    preview: ReactNode
    footer: ReactNode
    selected: boolean
    mediaKind: string
  }
>) {
  return (
    <Element
      {...attributes}
      className={`canvas-generation-version-card generation-version-card${className ? ` ${className}` : ''}`}
      data-selected={selected ? 'true' : 'false'}
      data-generation-version-card={mediaKind}
    >
      <div className="canvas-generation-version-card__preview">{preview}</div>
      {children}
      <footer className="canvas-generation-version-card__footer">{footer}</footer>
    </Element>
  )
}

export function GenerationVersionText({
  children,
  label,
  className,
}: Readonly<{ children: ReactNode; label: string; className?: string }>) {
  return (
    <section
      aria-label={label}
      className={`canvas-generation-version-card__text${className ? ` ${className}` : ''}`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: This named scroll region needs native keyboard scrolling without moving version actions.
      tabIndex={0}
    >
      {children}
    </section>
  )
}
