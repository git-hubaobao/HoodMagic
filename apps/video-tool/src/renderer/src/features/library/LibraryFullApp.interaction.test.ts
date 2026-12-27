import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

describe('library status and request ownership in the complete AppShell', () => {
  it.each([
    { width: 1264, height: 781, zoom: 1, language: 'zh', theme: 'dark' },
    { width: 1329, height: 781, zoom: 1, language: 'en', theme: 'light' },
    { width: 880, height: 781, zoom: 1.25, language: 'zh', theme: 'dark' },
    { width: 1100, height: 900, zoom: 1.5, language: 'en', theme: 'light' },
  ] as const)('checks local errors, real clicks and late responses: $width / $zoom / $language / $theme', async (configuration) => {
    const audit = await runElectronRendererAudit<{ checks: string[]; paidRequests: number; exports: number }>({
      label: `library-full-app-${configuration.width}-${configuration.language}`,
      module: `location.hash="language=${configuration.language}&theme=${configuration.theme}&zoom=${configuration.zoom}&width=${configuration.width}&height=${configuration.height}"; await import("/src/renderer/src/features/library/LibraryFullApp.browser.tsx");`,
      ...configuration,
      graphics: 'warp',
      evidenceDirectory: 'library-storyboard-polish-2026-10-19',
      timeoutMs: 90_000,
    })
    expect(audit.result.checks).toContain('late-portrait-errors-dropped')
    expect(audit.result.checks).toContain('preview-bounds-focus-export')
    expect(audit.result.checks).toContain('full-height-library-columns')
    expect(audit.result.checks).toContain('right-toolbar-notification-clearance')
    expect(audit.result.checks).toContain('unsupported-original-metadata-and-preview-help')
    expect(audit.result.paidRequests).toBe(0)
    expect(audit.result.exports).toBe(1)
  }, 120_000)
})
