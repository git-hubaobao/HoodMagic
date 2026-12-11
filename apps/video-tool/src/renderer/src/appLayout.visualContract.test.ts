import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const styles = readFileSync(new URL('./app-design-system.css', import.meta.url), 'utf8')
const sidebar = readFileSync(new URL('./app/AppSidebar.tsx', import.meta.url), 'utf8')

describe('app-wide layout and typography contract', () => {
  it('provides the shared screen-reader-only utility outside the Canvas', () => {
    expect(styles).toMatch(/(?:^|\n)\.sr-only\s*\{[^}]*position: absolute;[^}]*width: 1px;[^}]*height: 1px;[^}]*overflow: hidden;[^}]*clip-path: inset\(50%\);/su)
  })
  it('defines one compact page and type scale', () => {
    const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')
    expect(tokens).toContain('--app-page-padding: 24px;')
    expect(tokens).toContain('--app-section-gap: 16px;')
    expect(tokens).toContain('--type-page-title: 24px;')
    expect(tokens).toContain('--type-section-title: 18px;')
    expect(tokens).toContain('--type-body: 14px;')
    expect(tokens).toContain('--type-meta: 12px;')
  })

  it('uses the shared composition for page and section headers', () => {
    expect(styles).toMatch(/\.page-panel\s*\{[^}]*padding: var\(--app-page-padding\)/su)
    expect(styles).toMatch(/\.panel-heading\s*\{[^}]*align-items: baseline/su)
  })

  it('keeps shell navigation borderless and tonal', () => {
    expect(styles).toMatch(/\.sidebar\s*\{[^}]*border: 0/su)
    expect(styles).toMatch(/\.nav-button\s*\{[^}]*border: 0/su)
    expect(styles).toMatch(/\.nav-button\[aria-pressed="true"\][^{]*\{[^}]*background:/su)
  })

  it('keeps localized accessible names when narrow navigation hides text', () => {
    expect(sidebar).toContain('aria-label={appCopy.navigation[item.labelKey]}')
    expect(sidebar).toContain(
      'title={reopenPanel ? `${appCopy.navigation[item.labelKey]} · ${t.expandTaskPanel}` : appCopy.navigation[item.labelKey]}',
    )
    expect(sidebar).toContain('aria-description={reopenPanel ? t.expandTaskPanel : undefined}')
    const taskPanel = readFileSync(new URL('./components/workspace/WorkbenchTaskPanel.tsx', import.meta.url), 'utf8')
    expect(taskPanel).toContain('aria-label={copy.workspace.newTask}')
  })

  it('keeps the themeable brand accessible without replacing the OS icon', () => {
    expect(sidebar).toContain('aria-label={appCopy.common.brand}')
    expect(sidebar).toContain('className="brand-mark" role="img"')
    expect(sidebar).not.toContain('icon-36.png')
  })
})
