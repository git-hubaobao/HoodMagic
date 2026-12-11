import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realClick } from './uiOptimizationAuditHelpers'

const bridge = vi.hoisted(() => ({ input: vi.fn(), nextPaint: vi.fn() }))
vi.mock('../../test-support/rendererAuditClient', () => ({
  auditBridge: () => bridge,
  nextPaint: bridge.nextPaint,
  assertAudit: (condition: unknown, message: string) => {
    if (!condition) throw new Error(message)
  },
  waitForAudit: vi.fn(),
}))

describe('native UI audit click targeting', () => {
  beforeEach(() => {
    bridge.input.mockReset().mockResolvedValue(undefined)
    bridge.nextPaint.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal('innerWidth', 1264)
    vi.stubGlobal('innerHeight', 781)
  })
  afterEach(() => vi.unstubAllGlobals())

  const target = (
    x = 20,
    state: { isConnected?: boolean; blockedBy?: 'inert' | 'hidden'; actor?: HTMLElement } = {},
  ) => {
    const blocker = { className: 'blocked-parent', outerHTML: `<div ${state.blockedBy ?? ''}></div>` }
    const element = {
      isConnected: state.isConnected ?? true,
      textContent: 'Download original',
      outerHTML: '<button type="button">Download original</button>',
      closest: vi.fn((selector: string): unknown => {
        const selectors = selector.split(',').map((part) => part.trim())
        if (selectors.includes('button')) return state.actor ?? element
        if (state.blockedBy && selectors.includes(`[${state.blockedBy}]`)) return blocker
        return null
      }),
      getBoundingClientRect: vi.fn(() => ({ x, y: 40, width: 32, height: 32 })),
      contains: (hit: unknown) => hit === element,
    }
    return element as unknown as HTMLElement
  }

  it('reveals a hover-only media control before hit-testing and still sends native clicks', async () => {
    const element = target()
    let hovered = false
    const elementFromPoint = vi.fn(() => (hovered ? element : null))
    vi.stubGlobal('document', { elementFromPoint })
    bridge.input.mockImplementation(async (event: { type: string }) => {
      if (event.type === 'mouseMove') hovered = true
    })
    await realClick(element)
    expect(elementFromPoint).toHaveBeenCalledWith(36, 56)
    expect(bridge.input.mock.calls.map(([event]) => event.type)).toEqual(['mouseMove', 'mouseDown', 'mouseUp'])
    expect(bridge.input).toHaveBeenNthCalledWith(2, { type: 'mouseDown', x: 36, y: 56, button: 'left' })
  })

  it('does not weaken occlusion checks when another element remains over the control', async () => {
    const overlay = { outerHTML: '<div class="overlay">Covered</div>' }
    const elementFromPoint = vi.fn(() => overlay)
    vi.stubGlobal('document', { elementFromPoint })
    await expect(realClick(target())).rejects.toThrow(
      'Click target occluded: Download original; hit=<div class="overlay">Covered</div>',
    )
    expect(elementFromPoint).toHaveBeenCalledWith(36, 56)
    expect(bridge.input.mock.calls.map(([event]) => event.type)).toEqual(['mouseMove'])
  })

  it('does not move or press an out-of-viewport target', async () => {
    const elementFromPoint = vi.fn()
    vi.stubGlobal('document', { elementFromPoint })
    await expect(realClick(target(-80))).rejects.toThrow('Click target outside viewport')
    expect(bridge.input).not.toHaveBeenCalled()
    expect(elementFromPoint).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'detached', state: { isConnected: false } },
    { label: 'inert ancestor', state: { blockedBy: 'inert' as const } },
    { label: 'hidden ancestor', state: { blockedBy: 'hidden' as const } },
  ])('rejects a $label target before geometry, hover, or native press', async ({ state }) => {
    const element = target(20, state)
    const elementFromPoint = vi.fn(() => element)
    vi.stubGlobal('document', { elementFromPoint })
    await expect(realClick(element)).rejects.toThrow('Native click target is detached or inert')
    expect(element.getBoundingClientRect).not.toHaveBeenCalled()
    expect(bridge.input).not.toHaveBeenCalled()
    expect(bridge.nextPaint).not.toHaveBeenCalled()
    expect(elementFromPoint).not.toHaveBeenCalled()
  })

  it('checks the semantic actor connection even when its child fixture is connected', async () => {
    const actor = target(20, { isConnected: false })
    const child = target(20, { actor })
    vi.stubGlobal('document', { elementFromPoint: vi.fn(() => actor) })
    await expect(realClick(child)).rejects.toThrow('Native click target is detached or inert')
    expect(child.closest).toHaveBeenCalled()
    expect(actor.getBoundingClientRect).not.toHaveBeenCalled()
    expect(bridge.input).not.toHaveBeenCalled()
  })

  it('still rejects a semantic actor covered by a sibling when starting from its child', async () => {
    const actor = target()
    const child = target(20, { actor })
    const sibling = { outerHTML: '<button>Other action</button>' }
    const elementFromPoint = vi.fn(() => sibling)
    vi.stubGlobal('document', { elementFromPoint })
    await expect(realClick(child)).rejects.toThrow(
      'Click target occluded: Download original; hit=<button>Other action</button>',
    )
    expect(actor.getBoundingClientRect).toHaveBeenCalled()
    expect(child.getBoundingClientRect).not.toHaveBeenCalled()
    expect(bridge.input.mock.calls.map(([event]) => event.type)).toEqual(['mouseMove'])
  })

  it('does not press a target that leaves the viewport after native hover', async () => {
    const element = target()
    const elementFromPoint = vi.fn(() => element)
    vi.stubGlobal('document', { elementFromPoint })
    bridge.input.mockImplementation(async (event: { type: string }) => {
      if (event.type === 'mouseMove')
        vi.mocked(element.getBoundingClientRect).mockReturnValue({
          x: -80,
          y: 40,
          width: 32,
          height: 32,
        } as DOMRect)
    })
    await expect(realClick(element)).rejects.toThrow('Click target outside viewport after hover')
    expect(bridge.input.mock.calls.map(([event]) => event.type)).toEqual(['mouseMove'])
    expect(elementFromPoint).not.toHaveBeenCalled()
  })
})
