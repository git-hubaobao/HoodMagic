import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { ArkAssetDraftSettings } from './ArkAssetDraftSettings'

describe('Ark local draft settings boundaries', () => {
  it.each([true, false])('localizes local-only semantics without reading on render (%s)', chinese => {
    const operation = vi.fn()
    const html = renderToStaticMarkup(createElement(ArkAssetDraftSettings, {
      api: { arkAssetDraftOperation: operation }, chinese,
    }))
    expect(operation).not.toHaveBeenCalled()
    expect(html).toContain(chinese ? '不是生成输入' : 'not generation inputs')
    expect(html).toContain(chinese ? '尚未接通官方资产校验' : 'Official asset verification is not connected')
    expect(html).toContain(chinese ? '移除仅删除本地记录，不删除远端资产' : 'never the remote asset')
    expect(html).toContain(chinese ? '保存本地未验证草稿' : 'Save local unverified draft')
    expect(html).toContain(chinese ? '读取已配置 Ark 账号' : 'Read configured Ark accounts')
    expect(html).not.toMatch(/<(?:img|video|audio|iframe|a)\b/u)
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('type="submit"')
    if (!chinese) expect(html).not.toMatch(/[\u3400-\u9fff]/u)
  })

  it('keeps unverified local notes out of the normal model management flow', () => {
    const source = readFileSync(new URL('./MediaCatalogSettings.tsx', import.meta.url), 'utf8')
    for (const flowSource of [source, ...[
      './ProviderInstallationEditor.tsx',
      './MediaCatalogSettingsModelManagement.tsx',
      './VoiceResourceSettings.tsx',
    ].map(file => readFileSync(new URL(file, import.meta.url), 'utf8'))]) {
      expect(flowSource).not.toContain('ArkAssetDraftSettings')
      expect(flowSource).not.toContain('arkAssetDraftOperation')
    }
    expect(source).toContain('createProviderInstallationSettingsApi(api, language)')
    expect(source).toContain('{settings.initialized ? (')
    expect(source).toContain("hidden={activeSection !== 'providers'}")
    expect(source).toContain('<ProviderInstallationEditor')
    expect(source).toContain("{settings.initialized && activeSection === 'models' ? (")
    expect(source).toContain('<MediaCatalogSettingsModelManagement')
    expect(source).toContain('<VoiceResourceSettings')
  })
})
