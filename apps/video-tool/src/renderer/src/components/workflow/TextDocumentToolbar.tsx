import {
  BookOpen,
  Copy,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Link,
  ListOrdered,
  Maximize2,
  Pilcrow,
  Quote,
} from 'lucide-react'
import type { JSX, RefObject } from 'react'
import { useEffect, useRef, useState } from 'react'

import { labelsFor } from './TextDocumentToolbarLabels'

export type TextDocumentFormat =
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'link'
  | 'ordered-list'
  | 'paragraph'
  | 'quote'

type TextDocumentAction = 'library' | 'markdown'

type TextDocumentFormatResult = Readonly<{
  selectionEnd: number
  selectionStart: number
  value: string
}>

const clampSelection = (value: string, selection: number): number => Math.max(0, Math.min(selection, value.length))

const replaceSelection = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
  replacement: string,
  nextSelectionStart: number,
  nextSelectionEnd = nextSelectionStart,
): TextDocumentFormatResult => ({
  selectionEnd: nextSelectionEnd,
  selectionStart: nextSelectionStart,
  value: `${value.slice(0, selectionStart)}${replacement}${value.slice(selectionEnd)}`,
})

const lineRangeForSelection = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
): Readonly<{ end: number; start: number }> => {
  const start = clampSelection(value, selectionStart)
  const end = clampSelection(value, selectionEnd)
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
  const lineSelectionEnd = end > start && value[end - 1] === '\n' ? end - 1 : end
  const nextLineEnd = value.indexOf('\n', lineSelectionEnd)
  return { end: nextLineEnd === -1 ? value.length : nextLineEnd, start: lineStart }
}

const prefixLines = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
  transform: (line: string) => string,
): TextDocumentFormatResult => {
  const range = lineRangeForSelection(value, selectionStart, selectionEnd)
  const previous = value.slice(range.start, range.end)
  const next = previous.split('\n').map(transform).join('\n')
  return replaceSelection(value, range.start, range.end, next, range.start, range.start + next.length)
}

const stripBlockPrefix = (line: string): string => line.replace(/^(?:#{1,3}\s+|>\s+|[-*+]\s+|\d+\.\s+)/u, '')

export const applyTextDocumentFormat = (
  value: string,
  selectionStart: number,
  selectionEnd: number,
  format: TextDocumentFormat,
): TextDocumentFormatResult => {
  const start = clampSelection(value, selectionStart)
  const end = clampSelection(value, selectionEnd)
  const selected = value.slice(start, end)
  if (format === 'link') {
    const label = selected || 'Link text'
    const replacement = `[${label}](https://)`
    const urlStart = start + label.length + 3
    return replaceSelection(value, start, end, replacement, urlStart, urlStart + 'https://'.length)
  }
  if (format === 'paragraph') {
    return prefixLines(value, start, end, (line) => line.replace(/^#{1,3}\s+/u, ''))
  }
  if (format === 'heading-1' || format === 'heading-2' || format === 'heading-3') {
    const prefix = format === 'heading-1' ? '# ' : format === 'heading-2' ? '## ' : '### '
    return prefixLines(value, start, end, (line) => `${prefix}${line.replace(/^#{1,3}\s+/u, '')}`)
  }
  if (format === 'quote') {
    return prefixLines(value, start, end, (line) => (line.startsWith('> ') ? line.slice(2) : `> ${line}`))
  }
  return prefixLines(value, start, end, (line) =>
    /^\d+\.\s+/u.test(line) ? line.replace(/^\d+\.\s+/u, '') : `1. ${stripBlockPrefix(line)}`,
  )
}

export const TextDocumentToolbar = ({
  disabled,
  documentText,
  editorRef,
  language,
  nodeLabel,
  onDocumentAction,
  onDocumentChange,
}: Readonly<{
  disabled: boolean
  documentText: string
  editorRef: RefObject<HTMLTextAreaElement | null>
  language: 'en' | 'zh'
  nodeLabel: string
  onDocumentAction?: (
    request: Readonly<{ action: TextDocumentAction; content: string; title: string }>,
  ) => Promise<void>
  onDocumentChange: (value: string) => void
}>): JSX.Element => {
  const toolbarRef = useRef<HTMLElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [pendingAction, setPendingAction] = useState<TextDocumentAction>()
  const labels = labelsFor(language)
  const actionDisabled = disabled || !documentText.trim() || !onDocumentAction || Boolean(pendingAction)
  useEffect(() => {
    const syncFullscreen = (): void =>
      setFullscreen(document.fullscreenElement === toolbarRef.current?.closest('dialog, article'))
    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])
  const applyFormat = (format: TextDocumentFormat): void => {
    const editor = editorRef.current
    if (disabled || !editor) return
    const result = applyTextDocumentFormat(documentText, editor.selectionStart, editor.selectionEnd, format)
    onDocumentChange(result.value)
    globalThis.requestAnimationFrame(() => {
      editor.focus({ preventScroll: true })
      editor.setSelectionRange(result.selectionStart, result.selectionEnd)
    })
  }
  const runAction = (action: TextDocumentAction): void => {
    if (actionDisabled || !onDocumentAction) return
    setPendingAction(action)
    void onDocumentAction({ action, content: documentText, title: nodeLabel }).finally(() =>
      setPendingAction(undefined),
    )
  }
  const copyText = (): void => {
    if (disabled || !documentText.trim() || !navigator.clipboard) return
    void navigator.clipboard.writeText(documentText)
  }
  const toggleFullscreen = (): void => {
    const node = toolbarRef.current?.closest<HTMLElement>('dialog, article')
    if (!node) return
    if (document.fullscreenElement === node) void document.exitFullscreen()
    else void node.requestFullscreen?.()
  }
  const formatButtons: readonly Readonly<{ format: TextDocumentFormat; icon: typeof Heading1; label: string }>[] = [
    { format: 'heading-1', icon: Heading1, label: labels.heading1 },
    { format: 'heading-2', icon: Heading2, label: labels.heading2 },
    { format: 'heading-3', icon: Heading3, label: labels.heading3 },
    { format: 'paragraph', icon: Pilcrow, label: labels.paragraph },
    { format: 'ordered-list', icon: ListOrdered, label: labels.orderedList },
    { format: 'quote', icon: Quote, label: labels.quote },
    { format: 'link', icon: Link, label: labels.link },
  ]
  return (
    <section
      aria-label={labels.toolbar}
      className="nodrag nopan nowheel workflow-text-document-toolbar"
      ref={toolbarRef}
      role="toolbar"
    >
      <div className="workflow-text-document-toolbar__group">
        {formatButtons.map(({ format, icon: Icon, label }) => (
          <button
            aria-label={label}
            disabled={disabled}
            key={format}
            onClick={() => applyFormat(format)}
            onMouseDown={(event) => event.preventDefault()}
            title={label}
            type="button"
          >
            <Icon aria-hidden="true" size={14} />
          </button>
        ))}
      </div>
      <div className="workflow-text-document-toolbar__group">
        <button
          aria-label={labels.copy}
          disabled={disabled || !documentText.trim()}
          onClick={copyText}
          onMouseDown={(event) => event.preventDefault()}
          title={labels.copy}
          type="button"
        >
          <Copy aria-hidden="true" size={14} />
        </button>
        <button
          aria-label={labels.exportMarkdown}
          disabled={actionDisabled}
          onClick={() => runAction('markdown')}
          onMouseDown={(event) => event.preventDefault()}
          title={labels.exportMarkdown}
          type="button"
        >
          <FileText aria-hidden="true" size={14} />
        </button>
        <button
          aria-label={labels.save}
          disabled={actionDisabled}
          onClick={() => runAction('library')}
          onMouseDown={(event) => event.preventDefault()}
          title={labels.save}
          type="button"
        >
          <BookOpen aria-hidden="true" size={14} />
        </button>
        <button
          aria-label={labels.fullscreen}
          disabled={disabled}
          onClick={toggleFullscreen}
          onMouseDown={(event) => event.preventDefault()}
          title={labels.fullscreen}
          type="button"
        >
          <Maximize2 aria-hidden="true" size={14} data-fullscreen={fullscreen ? 'true' : 'false'} />
        </button>
      </div>
    </section>
  )
}
