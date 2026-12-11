import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CanvasNodeKeyboardIntent } from '../application/canvasKeyboardNodeActions'
import { useCanvasStageKeyboardActions } from './useCanvasStageKeyboardActions'

class FakeHTMLElement {
  readonly classList: string[]
  readonly hasEditableAncestor: boolean
  readonly hasNoKeyAncestor: boolean
  readonly hasModalAncestor: boolean
  readonly isContentEditable: boolean
  readonly tagName: string

  constructor({
    classNames = [],
    contentEditable = false,
    hasEditableAncestor = false,
    hasNoKeyAncestor = false,
    hasModalAncestor = false,
    tagName = 'DIV',
  }: Readonly<{
    classNames?: string[]
    contentEditable?: boolean
    hasEditableAncestor?: boolean
    hasNoKeyAncestor?: boolean
    hasModalAncestor?: boolean
    tagName?: string
  }> = {}) {
    this.classList = classNames
    this.hasEditableAncestor = hasEditableAncestor
    this.hasNoKeyAncestor = hasNoKeyAncestor
    this.hasModalAncestor = hasModalAncestor
    this.isContentEditable = contentEditable
    this.tagName = tagName
  }

  closest(selector: string): FakeHTMLElement | null {
    if (selector === '.nokey' && (this.classList.includes('nokey') || this.hasNoKeyAncestor)) return this
    if (selector === '[contenteditable="true"]' && (this.isContentEditable || this.hasEditableAncestor)) return this
    if (selector === 'dialog, [role="dialog"][aria-modal="true"]' && this.hasModalAncestor) return this
    return null
  }
}

type StageKeydown = ReturnType<typeof useCanvasStageKeyboardActions>

const renderHandler = (
  executeNodeKeyboardIntent: (intent: CanvasNodeKeyboardIntent) => boolean,
  mutationsDisabled = false,
  executeCanvasCommand = vi.fn(),
): StageKeydown => {
  let handler: StageKeydown | undefined
  const Harness = () => {
    handler = useCanvasStageKeyboardActions({
      canvasElementRef: { current: null },
      executeCanvasCommand,
      executeNodeKeyboardIntent,
      historyRef: {
        current: {
          past: [],
          pastOperations: [],
          present: {
            version: 1,
            id: 'workflow-1',
            projectId: 'project-1',
            name: 'Keyboard workflow',
            revision: 0,
            nodes: [],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
            createdAt: '2026-07-29T00:00:00.000Z',
            updatedAt: '2026-07-29T00:00:00.000Z',
          },
          future: [],
          futureOperations: [],
        },
      },
      mutationsDisabled,
      showCanvasMenu: vi.fn(),
      stageCenterClientPoint: () => ({ x: 0, y: 0 }),
    })
    return createElement('output')
  }
  renderToStaticMarkup(createElement(Harness))
  if (!handler) throw new Error('keyboard handler was not captured')
  return handler
}

const keydown = (target: FakeHTMLElement, composing = false): Parameters<StageKeydown>[0] =>
  ({
    altKey: false,
    ctrlKey: false,
    key: 'i',
    metaKey: false,
    nativeEvent: { isComposing: composing },
    preventDefault: vi.fn(),
    shiftKey: false,
    stopPropagation: vi.fn(),
    target,
  }) as unknown as Parameters<StageKeydown>[0]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useCanvasStageKeyboardActions', () => {
  it.each(['Delete', 'Backspace'])('never dispatches %s while text editing or Chinese composition owns the keyboard', key => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const executeCanvasCommand = vi.fn()
    const handler = renderHandler(vi.fn(() => true), false, executeCanvasCommand)
    for (const target of [new FakeHTMLElement({ tagName: 'INPUT' }), new FakeHTMLElement({ tagName: 'TEXTAREA' }), new FakeHTMLElement({ hasEditableAncestor: true }), new FakeHTMLElement({ hasNoKeyAncestor: true })]) {
      const event = { ...keydown(target), key } as Parameters<StageKeydown>[0]
      handler(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
    }
    handler({ ...keydown(new FakeHTMLElement(), true), key } as Parameters<StageKeydown>[0])
    expect(executeCanvasCommand).not.toHaveBeenCalled()
  })
  it('leaves modal Escape and mutation shortcuts to the modal, not Canvas commands', () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const executeCanvasCommand = vi.fn()
    const executeNodeKeyboardIntent = vi.fn(() => true)
    const handler = renderHandler(executeNodeKeyboardIntent, false, executeCanvasCommand)
    for (const key of ['Escape', 'Delete', 'i', 'z']) {
      const event = {
        ...keydown(new FakeHTMLElement({ hasModalAncestor: true })),
        key,
        ctrlKey: key === 'z',
      } as Parameters<StageKeydown>[0]
      handler(event)
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(event.stopPropagation).not.toHaveBeenCalled()
    }
    expect(executeCanvasCommand).not.toHaveBeenCalled()
    expect(executeNodeKeyboardIntent).not.toHaveBeenCalled()
  })
  it('isolates editable, nokey, and IME targets before dispatching node intents', () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const executeNodeKeyboardIntent = vi.fn(() => true)
    const handler = renderHandler(executeNodeKeyboardIntent)

    handler(keydown(new FakeHTMLElement({ tagName: 'INPUT' })))
    handler(keydown(new FakeHTMLElement({ hasEditableAncestor: true })))
    handler(keydown(new FakeHTMLElement({ hasNoKeyAncestor: true })))
    handler(keydown(new FakeHTMLElement(), true))

    expect(executeNodeKeyboardIntent).not.toHaveBeenCalled()
  })

  it('dispatches a supported node intent and owns the handled key event', () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const executeNodeKeyboardIntent = vi.fn(() => true)
    const handler = renderHandler(executeNodeKeyboardIntent)
    const event = keydown(new FakeHTMLElement())

    handler(event)

    expect(executeNodeKeyboardIntent).toHaveBeenCalledExactlyOnceWith('open-inspector')
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
  })

  it('keeps Inspector access available while the mutation kill switch blocks paid node actions', () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const executeNodeKeyboardIntent = vi.fn(() => true)
    const handler = renderHandler(executeNodeKeyboardIntent, true)
    const runEvent = {
      ...keydown(new FakeHTMLElement()),
      ctrlKey: true,
      key: 'Enter',
    } as Parameters<StageKeydown>[0]
    const inspectorEvent = keydown(new FakeHTMLElement())

    handler(runEvent)
    handler(inspectorEvent)

    expect(executeNodeKeyboardIntent).toHaveBeenCalledExactlyOnceWith('open-inspector')
    expect(runEvent.preventDefault).toHaveBeenCalledOnce()
    expect(runEvent.stopPropagation).not.toHaveBeenCalled()
    expect(inspectorEvent.preventDefault).toHaveBeenCalledOnce()
    expect(inspectorEvent.stopPropagation).toHaveBeenCalledOnce()
  })
})
