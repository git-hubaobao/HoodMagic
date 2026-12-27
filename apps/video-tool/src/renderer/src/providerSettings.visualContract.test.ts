import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const source = [
  './components/settings/MediaCatalogSettings.tsx',
  './components/settings/ProviderInstallationEditor.tsx',
  './components/settings/ProviderModelDialogs.tsx',
  './components/settings/useProviderInstallationSettings.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const css = readFileSync(new URL('./management.css', import.meta.url), 'utf8')

const fixedProviderName = /\b(?:fal\.ai|hailuo|kling|luma|midjourney|pika|replicate|runway|sora|veo)\b/iu

const hasFixedProviderIdentifier = (text: string): boolean => fixedProviderName.test(text)

describe('provider settings visual contract', () => {
  it('renders manifest-controlled write-only credentials with a draft-only reveal action', () => {
    expect(source).toContain("field.control === 'secret'")
    expect(source).toContain("type={field.control === 'secret' && !showDraft ? 'password' : 'text'}")
    expect(source).toContain('copy.showDraft')
    expect(source).toContain('copy.hideDraft')
    expect(source).toContain('copy.keepExistingValue')
    expect(source).toContain('setValues({})')
    expect(source).not.toContain('getProviderCredential')
  })

  it('uses list/detail layout and scrollable dialogs with a fixed confirmation footer', () => {
    expect(source).toContain('className="settings-provider-sidebar"')
    expect(source).toContain('className="settings-provider-detail"')
    expect(source).toContain('className="settings-dialog-footer"')
    expect(source).toContain('ModalSurface')
    expect(css).toMatch(/\.settings-provider-workspace\s*\{[^}]*display:\s*grid/u)
    expect(css).toMatch(/\.settings-dialog\s*\{[^}]*max-height:/u)
    expect(css).toMatch(/\.settings-dialog-footer\s*\{[^}]*justify-content:\s*flex-end/u)
    expect(css).toContain('@media (max-width: 760px)')
  })

  it('keeps discovery preview and explicit add separate from configuration saving', () => {
    expect(source).toContain('publicApi.previewProviderModels({ installationId })')
    expect(source).toContain('publicApi.addSelectedProviderModels')
    expect(source).toContain('publicApi.cancelProviderModelPreview')
    expect(source).toContain('selectedModelIds: [...selected]')
    expect(source).not.toContain('publicApi.syncProviderModels')
    expect(source.match(/publicApi\.testProviderInstallation/g)).toHaveLength(1)
    expect(source).toContain("dialog === 'test' && installation")
    expect(source).toContain('Usage or charges may apply.')
    expect(source).toContain('copy.previewHint')
    expect(source).toContain('copy.alreadyAdded')
  })

  it('keeps the installation facade generic without legacy settings UI branches', () => {
    expect(hasFixedProviderIdentifier(source)).toBe(false)
    expect(hasFixedProviderIdentifier(css)).toBe(false)
    for (const name of [
      'ProviderProfileConfigurationForm',
      'ProviderConnectionConfigurationForm',
      'ProviderModelConfigurationForm',
      'ProviderConfigurationStatus',
      'createProviderProfile',
      'configureProviderConnectionEndpoint',
      'setProviderConnectionCredentials',
    ]) {
      expect(source).not.toContain(name)
    }
  })

  it('detects fixed provider names outside provider identifier comparisons', () => {
    for (const hardCodedProvider of [
      '<p>Runway connection</p>',
      'const config = { provider: "fal.ai" };',
      'const providerLabel = "Replicate";',
    ]) {
      expect(hasFixedProviderIdentifier(hardCodedProvider)).toBe(true)
    }
  })
})
