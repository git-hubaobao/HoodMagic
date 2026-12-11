import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

describe('UI optimization in the complete application shell', () => {
  it('bounds project dialogs and controls without moving the application, and restores focus', async () => {
    const audit = await runElectronRendererAudit<{ checks: string[] }>({
      label: 'ui-optimization-shell',
      module: 'import "/src/renderer/src/uiOptimization.browser.tsx";',
      width: 1264,
      height: 781,
      timeoutMs: 120_000,
      evidenceDirectory: 'ui-optimization',
    })
    expect(audit.result.checks).toContain('project-modal-does-not-move-shell')
    expect(audit.result.checks).toContain('original-artifact-window-intent')
    expect(audit.result.checks).toContain('main-remains-interactive')
  }, 150_000)
  it('checks nine-page Settings and the real Canvas recovery toolbar across window and zoom states', async () => {
    const audit = await runElectronRendererAudit<{ checks: string[]; pageKeys: string[]; navigation: { zh: string[]; en: string[] }; creativeMutationCalls: number; animationManagementCalls: number; supplierCalls: number }>({
      label: 'ui-optimization-settings-canvas',
      module: 'import "/src/renderer/src/uiOptimizationSettingsCanvas.browser.tsx";',
      width: 1264,
      height: 781,
      timeoutMs: 120_000,
      evidenceDirectory: 'ui-optimization',
    })
    expect(audit.result.checks).toContain('complete-app-recovery-toolbar')
    expect(audit.result.checks).toContain('complete-app-nine-page-settings')
    expect(audit.result.pageKeys).toEqual(['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks'])
    expect(audit.result.navigation).toEqual({
      zh: ['通用', '供应商', '模型管理', '对象存储', '创作助手', '扩展', '动画环境', '网络', '任务'],
      en: ['General', 'Providers', 'Model management', 'Object storage', 'Creative Assistant', 'Extensions', 'Animation environment', 'Network', 'Tasks'],
    })
    expect(audit.result).toMatchObject({ creativeMutationCalls: 0, animationManagementCalls: 0, supplierCalls: 0 })
  }, 150_000)
  it('keeps compact Chat audio controls and retry actions reachable in the complete App', async () => {
    const audit = await runElectronRendererAudit<{ checks: string[]; generationRequests: number }>({
      label: 'ui-optimization-audio',
      module: 'import "/src/renderer/src/uiOptimizationAudio.browser.tsx";',
      width: 1264,
      height: 781,
      timeoutMs: 120_000,
      evidenceDirectory: 'ui-optimization',
    })
    expect(audit.result.checks).toContain('native-status-retry')
    expect(audit.result.checks).toContain('native-nested-parameter-escape')
    expect(audit.result.checks).toContain('three-single-column-audio-messages')
    expect(audit.result.checks).toContain('native-audio-playback')
    expect(audit.result.generationRequests).toBe(0)
  }, 150_000)
})
