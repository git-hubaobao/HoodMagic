import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

describe('ten Settings categories from Creative Assistant', () => {
  it.each([
    { width: 1280, height: 820, zoom: 1, language: 'zh', theme: 'dark' },
    { width: 1440, height: 900, zoom: 1, language: 'en', theme: 'light' },
    { width: 1000, height: 800, zoom: 1.25, language: 'zh', theme: 'light' },
    { width: 1100, height: 900, zoom: 1.5, language: 'en', theme: 'dark' },
  ] as const)('keeps safe shared content bounds: $width / $zoom / $language / $theme', async (configuration) => {
    const { result } = await runElectronRendererAudit<{
      sections: { page: number; key: string; left: number; right: number; safeEnd: number }[]
      navigation: string[]
      compact: boolean
      draftSaves: number
      creativePagesSafe: boolean
      creativeMutationCalls: number
      localMcpStatusReads: number
      localMcpControlsSafe: boolean
      animationManagementCalls: number
      animationEnvironmentReads: number
      densityControls: number
      nestedDensity: boolean
      providerMenuBounded: boolean
      diagnosticReads: number
      diagnosticExports: number
      storageSaveAttempts: number
      networkSaveAttempts: number
      failureRetry: boolean
      failures: { name: string; centerCovered: boolean; notificationHit: boolean; dismissHit: boolean; overlap: boolean }[]
      draftsRetained: boolean
      nativeClicks: boolean
      editorRetained: boolean
      networkSaves: number
      storageSaves: number
      supplierCalls: number
    }>({
      label: `settings-layout-${configuration.width}-${configuration.language}-${configuration.theme}`,
      module: `location.hash=${JSON.stringify(new URLSearchParams(Object.entries(configuration).map(([key, value]) => [key, String(value)])).toString())}; await import("/src/renderer/src/views/SettingsLayout.browser.tsx");`,
      ...configuration,
      graphics: 'warp',
      timeoutMs: 120_000,
    })
    expect(result.sections.map((section) => section.key)).toEqual(['general', 'creation', 'api', 'models', 'storage', 'shortcuts', 'extensions', 'animation', 'network', 'diagnostics'])
    expect(result.navigation).toEqual(configuration.language === 'zh'
      ? ['通用', '创作偏好', '供应商', '模型管理', '对象存储', '快捷键', '扩展', '动画环境', '网络', '关于与诊断']
      : ['General', 'Creation defaults', 'Providers', 'Model management', 'Object storage', 'Shortcuts', 'Extensions', 'Animation environment', 'Network', 'About & diagnostics'])
    expect(result.sections).toHaveLength(10)
    expect(result.animationEnvironmentReads).toBeGreaterThan(0)
    expect(result.localMcpStatusReads).toBeGreaterThan(1)
    expect(result.densityControls).toBeGreaterThan(20)
    expect(result).toMatchObject({
      compact: configuration.width / configuration.zoom <= 860,
      draftSaves: 1,
      nestedDensity: true,
      providerMenuBounded: true,
      diagnosticReads: 1,
      diagnosticExports: 0,
      networkSaveAttempts: 2,
      storageSaveAttempts: 2,
      failureRetry: true,
      failures: ['network', 'storage'].map(name => ({
        name, centerCovered: false, notificationHit: true, dismissHit: true, overlap: false,
      })),
      draftsRetained: true,
      nativeClicks: true,
      editorRetained: true,
      networkSaves: 1,
      storageSaves: 1,
      supplierCalls: 0,
      creativePagesSafe: true,
      creativeMutationCalls: 0,
      localMcpControlsSafe: true,
      animationManagementCalls: 0,
    })
  }, 150_000)
})
