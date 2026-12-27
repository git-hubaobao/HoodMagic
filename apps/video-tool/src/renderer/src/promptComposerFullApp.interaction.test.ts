import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

describe('unified prompt composers in the complete application', () => {
  it('keeps four Canvas composers anchored through real node changes and preference changes', async () => {
    const { result } = await runElectronRendererAudit<{ geometry: unknown[]; providerCalls: number }>({
      label: 'prompt-composer-fullapp',
      graphics: 'warp',
      width: 1264,
      height: 781,
      timeoutMs: 120_000,
      module: 'import "/src/renderer/src/promptComposerFullApp.browser.tsx";',
    })
    expect(result.geometry).toHaveLength(23)
    expect(result.providerCalls).toBe(0)
  }, 150_000)
})
