import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readView = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
const lineCount = (source: string): number => source.split(/\r?\n/u).length

describe('TaskHistoryView structure', () => {
  it('keeps the public view and extracted row/support modules within renderer budgets', () => {
    expect(lineCount(readView('TaskHistoryView.tsx'))).toBeLessThanOrEqual(300)
    expect(lineCount(readView('TaskHistoryVideoRow.tsx'))).toBeLessThanOrEqual(300)
    expect(lineCount(readView('taskHistorySupport.ts'))).toBeLessThanOrEqual(300)
  })

  it('preserves the legacy image action controller export through the view facade', () => {
    const source = readView('TaskHistoryView.tsx')
    expect(source).toContain('export { createTaskHistoryImageActionController }')
    expect(source).toContain('export type { TaskHistoryImageActionController }')
  })
})
