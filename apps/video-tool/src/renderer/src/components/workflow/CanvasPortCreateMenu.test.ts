import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'
import { type WorkflowNode } from '@hoodmagic/video-core'
import { canvasPortAssistantAttachmentAvailable } from '../../features/canvas/hooks/useCanvasConnectionActions'

import {
  observeCanvasPortCreateMenuLayout,
  resolveCanvasPortCreateMenuPosition,
  type CanvasPortCreateMenuBounds,
} from './CanvasPortCreateMenu'

const canvasCss = readFileSync(new URL('../../canvas.css', import.meta.url), 'utf8')

describe('Canvas port assistant attachment availability', () => {
  it('only offers authoritatively selected storyboard row ports, without disabling edge creation', () => {
    const storyboard = (rowScope: Extract<WorkflowNode, { type: 'storyboard_source' }>['data']['rowScope']) =>
      ({ type: 'storyboard_source', data: { rowScope } }) as WorkflowNode
    const all = storyboard({ kind: 'all' })
    const selected = storyboard({ kind: 'selected', rowIds: ['row-a'] })
    expect(canvasPortAssistantAttachmentAvailable(all, 'source', 'shot:row-a')).toBe(false)
    expect(canvasPortAssistantAttachmentAvailable(selected, 'source', 'shot:row-a')).toBe(true)
    expect(canvasPortAssistantAttachmentAvailable(selected, 'source', 'shot:row-b')).toBe(false)
    expect(canvasPortAssistantAttachmentAvailable(selected, 'target', 'shot:row-a')).toBe(false)
    expect(canvasPortAssistantAttachmentAvailable(undefined, 'source', 'image')).toBe(false)
  })
})

describe('CanvasPortCreateMenu positioning', () => {
  it('converts window client coordinates into canvas-stage local coordinates', () => {
    expect(
      resolveCanvasPortCreateMenuPosition(
        { x: 300, y: 200 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 286, height: 160 },
      ),
    ).toEqual({ x: 210, y: 122 })
  })

  it('clamps the menu inside the bottom-right canvas edge', () => {
    expect(
      resolveCanvasPortCreateMenuPosition(
        { x: 890, y: 640 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 286, height: 200 },
      ),
    ).toEqual({ x: 502, y: 388 })
  })

  it('keeps the configured margin at the top-left canvas edge', () => {
    expect(
      resolveCanvasPortCreateMenuPosition(
        { x: 100, y: 50 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 286, height: 200 },
      ),
    ).toEqual({ x: 12, y: 12 })
  })

  it('re-measures when the stage or menu ResizeObserver target changes', () => {
    let stageBounds: CanvasPortCreateMenuBounds = {
      left: 100,
      top: 60,
      width: 800,
      height: 600,
    }
    let menuBounds: CanvasPortCreateMenuBounds = {
      left: 0,
      top: 0,
      width: 286,
      height: 200,
    }
    const stage = { getBoundingClientRect: () => stageBounds }
    const menu = { getBoundingClientRect: () => menuBounds }
    const observed: unknown[] = []
    const disconnect = vi.fn()
    const positions: Array<Readonly<{ x: number; y: number }>> = []
    let notifyResize = (): void => undefined
    const stop = observeCanvasPortCreateMenuLayout(
      stage,
      menu,
      { x: 880, y: 620 },
      (position) => positions.push(position),
      (onResize) => {
        notifyResize = onResize
        return { observe: (target) => observed.push(target), disconnect }
      },
    )

    stageBounds = { ...stageBounds, width: 600, height: 500 }
    menuBounds = { ...menuBounds, height: 260 }
    notifyResize()
    stop()

    expect(positions).toEqual([
      { x: 502, y: 388 },
      { x: 302, y: 228 },
    ])
    expect(observed).toEqual([stage, menu])
    expect(disconnect).toHaveBeenCalledOnce()
  })
})

describe('CanvasPortCreateMenu canvas CSS', () => {
  it('uses stage-local absolute positioning and constrains oversized menus', () => {
    const selector = '.canvas-workbench .canvas-port-create-menu'
    const start = canvasCss.indexOf(selector)
    const rule = canvasCss.slice(start, canvasCss.indexOf('}', start) + 1)

    expect(start).toBeGreaterThanOrEqual(0)
    expect(rule).toContain('position: absolute')
    expect(rule).toContain('max-width: calc(100% - 24px)')
    expect(rule).toContain('max-height: calc(100% - 24px)')
    expect(rule).toContain('overflow: auto')
  })

  it('keeps the pane arrow by default and shows grabbing while dragging', () => {
    expect(canvasCss).toMatch(/\.canvas-workbench \.canvas-stage \.react-flow__pane \{\s*cursor: default;/u)
    expect(canvasCss).toContain('[data-space-pan="true"]')
    expect(canvasCss).toMatch(/\.react-flow__pane\.dragging[^\{]*\{\s*cursor: grabbing;/u)
  })
})
