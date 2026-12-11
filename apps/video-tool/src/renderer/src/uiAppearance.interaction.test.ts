import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

describe('appearance semantics with the actual renderer CSS in isolated Electron', () => {
  it.each(['portrait', 'template', 'fields', 'editor', 'brand'] as const)('%s retains behavior and theme semantics', async (scope) => {
    const audit = await runElectronRendererAudit<{ checks: string[] }>({
      label: `appearance-${scope}`,
      module: `location.hash="scope=${scope}"; await import("/src/renderer/src/uiAppearance.browser.tsx");`,
      width: 1264,
      height: 781,
      evidenceDirectory: scope === 'portrait' ? 'library-storyboard-polish-2026-10-19' : 'ui-interaction-2026-10-06/appearance',
      timeoutMs: 90_000,
    })
    expect(audit.result.checks.length).toBeGreaterThan(0)
    if (scope === 'editor') {
      expect(audit.result.checks).toEqual(expect.arrayContaining([
        'editor-modal-embedded-live-theme-and-geometry',
        'editor-public-composer-dom-order-and-stable-prompt-focus',
        'editor-real-model-body-portal-theme-and-true-selection',
        'editor-embedded-parent-modal-and-popover-boundary',
        'real-brush-history-zoom-draft-live-theme-persistence',
        'actual-ui-local-mask-export-theme-invariance',
        'local-raster-mask-alpha-annotation-and-source-theme-invariance',
        'real-pointer-notification-dismiss-editor-modal-owned-layer',
      ]))
    }
  }, 120_000)
})
