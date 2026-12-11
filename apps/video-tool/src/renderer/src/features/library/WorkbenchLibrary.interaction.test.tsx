import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

describe('workbench library in an isolated real Electron renderer', () => {
  it('waits for the first cloud status, selects its scope, and drops stale navigation', async () => {
    const audit = await runElectronRendererAudit<{ checks: string[] }>({
      label: 'library-cloud-navigation',
      module: 'import "/src/renderer/src/features/library/LibraryCloudNavigation.browser.tsx";',
      evidenceDirectory: 'library-cell-refinement-2026-10-19',
      timeoutMs: 30_000,
    })
    expect(audit.result.checks).toEqual([
      'first-cloud-status-automatically-selects-scope',
      'late-cloud-status-keeps-newer-local-navigation',
      'cloud-status-failure-has-real-retry',
    ])
  }, 45_000)
  it('preserves interaction ownership, original preview, explicit import retry, and bounded 125/150 percent layouts', async () => {
    const audit = await runElectronRendererAudit<{ checks: string[]; mutationCount: number; nativeSelections: number; textSaveAttempts: number }>({
      label: 'workbench-library',
      module: 'import "/src/renderer/src/features/library/WorkbenchLibrary.browser.tsx";',
      evidenceDirectory: 'library-cell-refinement-2026-10-19',
      timeoutMs: 60_000,
    })
    expect(audit.result.checks).toEqual([
      'three-library-roots', 'strict-mode-single-subscription', 'full-height-library-columns', 'right-toolbar-notification-clearance', 'audio-only-category',
      'safe-original-text-preview', 'copy-full-original', 'escape-focus-restoration', 'closed-preview-stays-closed',
      'rename-retains-captured-revision', 'shift-selection', 'cancelled-trash-is-not-a-mutation',
      'failed-text-save-preserves-draft', 'leave-confirmation-blocks-close', 'retry-preserves-operation-identity',
      'one-native-selection', 'complete-per-item-progress', 'progress-close-does-not-cancel', 'explicit-unfinished-retry',
      'cloud-header-connection-switch', 'cloud-empty-setup', 'scoped-cloud-query', 'portrait-domain-separation',
      'all-sources-narrow-layout', 'cloud-setup-import-history',
      '125-percent-layout', '150-percent-layout', 'bounded-action-menu', 'light-and-dark-theme', 'unmount-cleans-listeners',
    ])
    expect(audit.result.nativeSelections).toBe(1)
    expect(audit.result.textSaveAttempts).toBe(2)
    expect(audit.result.mutationCount).toBe(1)
  }, 75_000)
})
