import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { applyTextDocumentFormat, TextDocumentToolbar } from './TextDocumentToolbar'

describe('TextDocumentToolbar', () => {
  it('writes safe Markdown for the retained structural formats', () => {
    expect(applyTextDocumentFormat('Title', 0, 5, 'heading-2')).toMatchObject({ value: '## Title' })
    expect(applyTextDocumentFormat('Alpha', 0, 5, 'ordered-list')).toMatchObject({ value: '1. Alpha' })
    expect(applyTextDocumentFormat('Quote', 0, 5, 'quote')).toMatchObject({ value: '> Quote' })
    expect(applyTextDocumentFormat('Site', 0, 4, 'link')).toMatchObject({ value: '[Site](https://)' })
  })

  it('renders the retained compact editing toolbar above the text node', () => {
    const markup = renderToStaticMarkup(
      createElement(TextDocumentToolbar, {
        disabled: false,
        documentText: 'Draft',
        editorRef: createRef<HTMLTextAreaElement>(),
        language: 'en',
        nodeLabel: 'Draft',
        onDocumentAction: async () => undefined,
        onDocumentChange: () => undefined,
      }),
    )

    expect(markup).toContain('role="toolbar"')
    expect(markup).toContain('aria-label="Heading 1"')
    expect(markup).toContain('aria-label="Ordered list"')
    expect(markup).toContain('aria-label="Export Markdown"')
    expect(markup).toContain('aria-label="Save to text library"')
    expect(markup).toContain('aria-label="Fullscreen edit"')
  })

  it('keeps only structural Markdown controls and a single Markdown export', () => {
    const markup = renderToStaticMarkup(
      createElement(TextDocumentToolbar, {
        disabled: false,
        documentText: 'Draft',
        editorRef: createRef<HTMLTextAreaElement>(),
        language: 'en',
        nodeLabel: 'Draft',
        onDocumentAction: async () => undefined,
        onDocumentChange: () => undefined,
      }),
    )

    expect(markup).not.toContain('aria-label="Bold"')
    expect(markup).not.toContain('aria-label="Italic"')
    expect(markup).not.toContain('aria-label="Unordered list"')
    expect(markup).not.toContain('aria-label="Export TXT"')
    expect(markup).toContain('aria-label="Export Markdown"')
  })
})
