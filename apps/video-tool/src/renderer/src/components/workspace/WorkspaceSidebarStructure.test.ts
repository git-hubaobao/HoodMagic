import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readWorkspaceModule = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
const lineCount = (source: string): number => source.split(/\r?\n/u).length

describe('WorkspaceSidebar structure', () => {
  it('keeps view, controller, actions, and dialog modules within renderer budgets', () => {
    expect(lineCount(readWorkspaceModule('WorkspaceSidebar.tsx'))).toBeLessThanOrEqual(300)
    expect(lineCount(readWorkspaceModule('useWorkspaceSidebarController.ts'))).toBeLessThanOrEqual(300)
    expect(lineCount(readWorkspaceModule('workspaceSidebarActions.ts'))).toBeLessThanOrEqual(300)
    expect(lineCount(readWorkspaceModule('WorkspaceSidebarDialog.tsx'))).toBeLessThanOrEqual(300)
  })

  it('preserves action and dialog contracts through the sidebar facade', () => {
    const source = readWorkspaceModule('WorkspaceSidebar.tsx')
    expect(source).toContain('executeWorkspaceItemMove')
    expect(source).toContain('submitWorkspaceTextDialog')
    expect(source).toContain('<WorkspaceSidebarDialog')
  })
})
