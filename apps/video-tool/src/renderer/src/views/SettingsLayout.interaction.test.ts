import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

describe('nine Settings pages and nonredundant task-panel controls', () => {
  it.each([
    { width: 1280, height: 820, zoom: 1, language: 'zh', theme: 'dark' },
    { width: 1440, height: 900, zoom: 1, language: 'en', theme: 'light' },
    { width: 1000, height: 800, zoom: 1.25, language: 'zh', theme: 'light' },
    { width: 1100, height: 900, zoom: 1.5, language: 'en', theme: 'dark' },
  ] as const)('keeps safe shared content bounds: $width / $zoom / $language / $theme', async (configuration) => {
    const { result } = await runElectronRendererAudit<{
      sections: { page: number; key: string; left: number; right: number; safeEnd: number }[]
      navigation: string[]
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
      failureRetry: boolean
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
      evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui',
      timeoutMs: 120_000,
    })
    expect(result.sections.map((section) => section.key)).toEqual(['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks'])
    expect(result.navigation).toEqual(configuration.language === 'zh'
      ? ['通用', '供应商', '模型管理', '对象存储', '创作助手', '扩展', '动画环境', '网络', '任务']
      : ['General', 'Providers', 'Model management', 'Object storage', 'Creative Assistant', 'Extensions', 'Animation environment', 'Network', 'Tasks'])
    expect(result.sections).toHaveLength(9)
    expect(result.animationEnvironmentReads).toBeGreaterThan(0)
    expect(result.localMcpStatusReads).toBeGreaterThan(1)
    expect(result.densityControls).toBeGreaterThan(20)
    expect(result).toMatchObject({
      nestedDensity: true,
      providerMenuBounded: true,
      diagnosticReads: 0,
      failureRetry: true,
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
