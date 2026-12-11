import { readFileSync } from 'node:fs'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasMultiSelectionToolbar, resolveCanvasMultiSelectionToolbarPosition } from './CanvasMultiSelectionToolbar'

const canvasCss = readFileSync(new URL('../../canvas.css', import.meta.url), 'utf8')
const source = readFileSync(new URL('./CanvasMultiSelectionToolbar.tsx', import.meta.url), 'utf8')

const renderToolbar = (
  state: Readonly<{
    clientPoint: Readonly<{ x: number; y: number }>
    nodeCount: number
    canGroup: boolean
    canUngroup: boolean
    selectionGroupId?: string
  }>,
): string =>
  renderToStaticMarkup(
    createElement(CanvasMultiSelectionToolbar, {
      disabled: false,
      language: 'zh',
      onArrange: () => undefined,
      onClose: () => undefined,
      onCopy: () => undefined,
      onDelete: () => undefined,
      onGroup: () => undefined,
      onUngroup: () => undefined,
      state,
    }),
  )

const buttonMarkup = (markup: string, label: string): string => {
  const match = markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`, 'u'))
  if (!match) throw new Error(`Expected a button labelled ${label}.`)
  return match[0]
}

describe('CanvasMultiSelectionToolbar positioning', () => {
  it('uses the clear space beside the group title when the lower viewport edge cannot fit the toolbar', () => {
    const stage = { left: 180, top: 48, width: 650, height: 468 }
    const toolbar = { width: 350, height: 77 }
    const frame = { top: 157, bottom: 460 }
    const title = { left: 205, right: 445, top: 119, bottom: 151 }
    const position = resolveCanvasMultiSelectionToolbarPosition({ x: 627, y: 157 }, stage, toolbar, frame, title)
    expect(position.y + stage.top + toolbar.height).toBeLessThanOrEqual(frame.top)
    expect(position.x + stage.left).toBeGreaterThanOrEqual(title.right + 6)
    expect(position.y).toBeGreaterThanOrEqual(12)
    const shifted = resolveCanvasMultiSelectionToolbarPosition({ x: 500, y: 157 }, stage, toolbar, frame, title)
    expect(shifted.x + stage.left).toBeGreaterThanOrEqual(title.right + 6)
    expect(shifted.y + stage.top + toolbar.height).toBeLessThan(frame.top)
    const tightStage = { ...stage, top: 80, height: 436 }
    const tight = resolveCanvasMultiSelectionToolbarPosition({ x: 627, y: 157 }, tightStage, toolbar, frame, title)
    expect(tight.y).toBeGreaterThanOrEqual(0)
    expect(tight.y + tightStage.top + toolbar.height).toBeLessThanOrEqual(frame.top)
  })

  it('anchors above the selection top-center in canvas-stage coordinates', () => {
    expect(
      resolveCanvasMultiSelectionToolbarPosition(
        { x: 300, y: 200 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 500, height: 42 },
      ),
    ).toEqual({ x: 12, y: 96 })
  })

  it('clamps a selection-top toolbar at the bottom-right edge', () => {
    expect(
      resolveCanvasMultiSelectionToolbarPosition(
        { x: 890, y: 640 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 500, height: 78 },
      ),
    ).toEqual({ x: 288, y: 500 })
  })

  it('keeps a visible margin when a selection has no overhead room', () => {
    expect(
      resolveCanvasMultiSelectionToolbarPosition(
        { x: 100, y: 50 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 500, height: 42 },
      ),
    ).toEqual({ x: 12, y: 12 })
  })

  it('places a complete group toolbar below its frame when overhead room is insufficient', () => {
    expect(
      resolveCanvasMultiSelectionToolbarPosition(
        { x: 300, y: 70 },
        { left: 100, top: 50, width: 800, height: 600 },
        { width: 500, height: 78 },
        { bottom: 250, top: 70 },
      ),
    ).toEqual({ x: 12, y: 212 })
  })

  it('uses a compact stage-local two-row grid without a text primary group action', () => {
    const selector = '.canvas-workbench .canvas-multi-selection-toolbar'
    const start = canvasCss.indexOf(selector)
    const rule = canvasCss.slice(start, canvasCss.indexOf('}', start) + 1)
    const rowSelector = '.canvas-workbench .canvas-multi-selection-toolbar__row'
    const rowStart = canvasCss.indexOf(rowSelector)
    const rowRule = canvasCss.slice(rowStart, canvasCss.indexOf('}', rowStart) + 1)

    expect(start).toBeGreaterThanOrEqual(0)
    expect(rule).toContain('position: absolute')
    expect(rule).toContain('display: grid')
    expect(rule).toContain('max-width: min(460px, calc(100% - 24px))')
    expect(rule).toMatch(/grid-template-rows:\s*repeat\(2,/u)
    expect(rowStart).toBeGreaterThanOrEqual(0)
    expect(rowRule).toContain('display: flex')
    expect(source).toContain(
      'className="canvas-multi-selection-toolbar__row canvas-multi-selection-toolbar__row--primary"',
    )
    expect(source).toContain(
      'className="canvas-multi-selection-toolbar__row canvas-multi-selection-toolbar__row--arrange"',
    )
    expect(source.indexOf('canvas-multi-selection-toolbar__row--primary')).toBeLessThan(
      source.indexOf('canvas-multi-selection-toolbar__row--arrange'),
    )
    expect(source).not.toContain('canvas-multi-selection-primary')
  })

  it('renders the explicit grouping state and primary actions in the required DOM order', () => {
    const markup = renderToolbar({
      clientPoint: { x: 320, y: 240 },
      nodeCount: 3,
      canGroup: false,
      canUngroup: true,
      selectionGroupId: 'group-hero-assets',
    })
    const primaryRow = markup.match(
      /<div class="canvas-multi-selection-toolbar__row canvas-multi-selection-toolbar__row--primary">(.*?)<\/div>/u,
    )

    expect(primaryRow?.[1]).toBeDefined()
    const primaryMarkup = primaryRow?.[1] ?? ''
    const sequence = [
      'canvas-multi-selection-count',
      'aria-label="编组"',
      'aria-label="取消编组"',
      'canvas-multi-selection-divider',
      'aria-label="删除所选节点"',
      'aria-label="复制所选节点"',
    ].map((needle) => primaryMarkup.indexOf(needle))

    expect(sequence.every((index) => index >= 0)).toBe(true)
    expect(sequence).toEqual([...sequence].sort((left, right) => left - right))
    expect(markup).toContain('data-selection-group-id="group-hero-assets"')
    expect(buttonMarkup(markup, '编组')).toContain('canvas-multi-selection-structure-action')
    expect(buttonMarkup(markup, '取消编组')).toContain('canvas-multi-selection-structure-action')
    expect(buttonMarkup(markup, '编组')).toContain('disabled')
    expect(buttonMarkup(markup, '取消编组')).not.toContain('disabled')
    expect(primaryMarkup).toContain('lucide-group')
    expect(primaryMarkup).toContain('lucide-ungroup')
    expect(primaryMarkup).toContain('lucide-copy-plus')
  })
})
