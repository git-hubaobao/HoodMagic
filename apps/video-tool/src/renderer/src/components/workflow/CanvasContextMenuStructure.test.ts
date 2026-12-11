import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readComponent = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
const lineCount = (source: string): number => source.split(/\r?\n/u).length

describe('CanvasContextMenu structure', () => {
  it('keeps the facade, item policy, and DOM runtime modules within renderer budgets', () => {
    expect(lineCount(readComponent('CanvasContextMenu.tsx'))).toBeLessThanOrEqual(300)
    expect(lineCount(readComponent('canvasContextMenuItems.ts'))).toBeLessThanOrEqual(300)
    expect(lineCount(readComponent('canvasContextMenuRuntime.ts'))).toBeLessThanOrEqual(300)
  })

  it('preserves the runtime helper exports through the component facade', () => {
    const source = readComponent('CanvasContextMenu.tsx')
    expect(source).toContain('observeCanvasStageBounds')
    expect(source).toContain('focusCanvasMenuAvailability')
  })
})
