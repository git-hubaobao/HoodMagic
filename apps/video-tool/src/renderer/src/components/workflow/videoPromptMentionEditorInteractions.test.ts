import { describe, expect, it, vi } from 'vitest'

import { findPromptMentionQuery } from '../../workflow/promptMentionQuery'
import type { VideoPromptMentionSelectionResult } from './videoPromptMentionEditorContracts'
import {
  createVideoPromptMentionEditorInteractions,
  type VideoPromptMentionMenuQuery,
} from './videoPromptMentionEditorInteractions'

const candidate = {
  bindingId: 'edge:reference',
  mediaKind: 'image' as const,
  targetHandle: 'referenceImages' as const,
  name: 'Reference',
  connected: true,
  group: 'connected' as const,
  available: true,
  ordinal: 1,
}

const harness = (value = '', menuQuery?: VideoPromptMentionMenuQuery) => {
  const options = {
    anchorRef: { current: undefined },
    closeMenu: vi.fn(),
    composingRef: { current: false },
    cursorAnchorRectRef: { current: undefined },
    disabled: false,
    editorRef: { current: null },
    language: 'en' as const,
    lastSelectionRef: { current: undefined as Readonly<{ start: number; end: number }> | undefined },
    menuQuery,
    onChange: vi.fn(),
    onMentionSelect: vi.fn(async (): Promise<VideoPromptMentionSelectionResult> => ({ ok: true })),
    open: Boolean(menuQuery),
    pendingCaretRef: { current: undefined },
    setActiveIndex: vi.fn(),
    setAnnouncement: vi.fn(),
    setDomRevision: vi.fn(),
    setMenuPosition: vi.fn(),
    setMenuQuery: vi.fn(),
    setTransientValue: vi.fn(),
    triggerRef: { current: null },
    valueRef: { current: value },
  }
  return { options, interactions: () => createVideoPromptMentionEditorInteractions(options) }
}

describe('video prompt material mention edit boundaries', () => {
  it('closes a stale native selection after the controlled prompt becomes shorter without querying outside the text', () => {
    const { options, interactions } = harness('短')
    expect(() => interactions().updateMenuQuery('短', { start: 12, end: 12 })).not.toThrow()
    expect(options.closeMenu).toHaveBeenCalledOnce()
    expect(options.lastSelectionRef.current).toBeUndefined()
    // The public query remains strict: only the UI event boundary recovers stale selection.
    expect(() => findPromptMentionQuery('短', 12)).toThrow(RangeError)
  })

  it('does not retain native IME selection or reopen a menu until composition has committed', () => {
    const { options, interactions } = harness('@')
    options.composingRef.current = true
    interactions().updateMenuQuery('@', { start: 1, end: 1 })
    expect(options.closeMenu).toHaveBeenCalledOnce()
    expect(options.lastSelectionRef.current).toBeUndefined()
    expect(options.setMenuQuery).not.toHaveBeenCalled()
  })

  it('rejects a menu query left over from a different controlled prompt before rendering or selecting', async () => {
    const { options, interactions } = harness('另一个节点', {
      query: { start: 6, end: 11, text: 'image' },
      replaceAtTrigger: true,
      serializedValue: 'Earlier @image',
    })
    let actions: ReturnType<typeof createVideoPromptMentionEditorInteractions> | undefined
    expect(() => {
      actions = interactions()
    }).not.toThrow()
    expect(actions?.libraryPrompt).toBeUndefined()
    await actions?.selectCandidate(candidate)
    expect(options.onMentionSelect).not.toHaveBeenCalled()
    expect(options.onChange).not.toHaveBeenCalled()
  })

  it('does not apply an asynchronous material selection to a newer prompt', async () => {
    const { options, interactions } = harness('@', {
      query: { start: 0, end: 1, text: '' },
      replaceAtTrigger: true,
      serializedValue: '@',
    })
    let finish: ((result: VideoPromptMentionSelectionResult) => void) | undefined
    options.onMentionSelect.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const pending = interactions().selectCandidate(candidate)
    options.valueRef.current = 'New prompt typed while material binding was pending'
    finish?.({ ok: true, persisted: true, serializedPrompt: '{{hoodmagic:material:old}}' })
    await pending
    expect(options.setTransientValue).not.toHaveBeenCalled()
    expect(options.onChange).not.toHaveBeenCalled()
    expect(options.valueRef.current).toBe('New prompt typed while material binding was pending')
  })
})
