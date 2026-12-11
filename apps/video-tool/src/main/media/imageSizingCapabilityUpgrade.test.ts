import { GPT_IMAGE_PRODUCT_SIZES } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'
import { upgradeImageSizingCapabilities } from './imageSizingCapabilityUpgrade'
import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'

const oldSizes = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '2016x864',
  '2048x1152',
  '2016x1344',
  '2048x1536',
  '1536x2048',
  '1344x2016',
  '1152x2048',
]
const catalog = (source?: string, sizes = oldSizes): ProviderConfigurationV5Catalog =>
  ({
    version: 5,
    providerProfiles: [],
    providerConnections: [{ id: 'connection-kept', credentialBindingId: 'key-kept' }],
    mediaModelConfigs: [
      {
        id: 'model-kept',
        providerConnectionId: 'connection-kept',
        mediaKind: 'image',
        adapterId: 'openai.images',
        upstreamModel: 'gpt-image-2',
        catalogSource: source,
        capabilityValues: { supportedSizes: sizes, defaultSize2k: '2048x1152' },
      },
    ],
    retiredModelBindings: [],
    defaults: { defaultImageModelId: 'model-kept' },
  }) as unknown as ProviderConfigurationV5Catalog

describe('image capability snapshot upgrade', () => {
  it.each(['builtin', 'hybrid', 'remote'])(
    'upgrades recognized %s preset once, keeping connection, key, model identity and default binding',
    (source) => {
      const before = catalog(source)
      const next = upgradeImageSizingCapabilities(before)
      expect(next.mediaModelConfigs[0]?.capabilityValues).toMatchObject({
        supportedSizes: GPT_IMAGE_PRODUCT_SIZES,
        defaultSize4k: '3840x2160',
        sizingRevision: 'gpt-image-product-2026-09-10',
      })
      expect(next.mediaModelConfigs[0]?.id).toBe('model-kept')
      expect(next.providerConnections).toBe(before.providerConnections)
      expect(next.defaults).toBe(before.defaults)
      expect(upgradeImageSizingCapabilities(next)).toBe(next)
      expect(before.mediaModelConfigs[0]?.capabilityValues.supportedSizes).toEqual(oldSizes)
    },
  )
  it('does not expand unknown provenance, manual limits or custom finite catalogs', () => {
    for (const source of [undefined, 'manual']) {
      const value = catalog(source)
      expect(upgradeImageSizingCapabilities(value)).toBe(value)
    }
    const custom = catalog('builtin', ['1024x1024'])
    expect(upgradeImageSizingCapabilities(custom)).toBe(custom)
  })
})

it.each(['preset.openai-compatible.gpt-image-2.v1', 'preset:support.preset.openai-compatible.gpt-image-2.v1'])(
  'upgrades an alias only when its explicit reviewed template %s and full legacy fingerprint match',
  (templateId) => {
    const base = catalog('manual')
    const alias = {
      ...base,
      mediaModelConfigs: base.mediaModelConfigs.map((model) => ({
        ...model,
        upstreamModel: 'private-image-alias',
        templateId,
        templateVersion: 1,
      })),
    }
    expect(upgradeImageSizingCapabilities(alias).mediaModelConfigs[0]).toMatchObject({
      upstreamModel: 'private-image-alias',
      id: 'model-kept',
      capabilityValues: { supportedSizes: GPT_IMAGE_PRODUCT_SIZES },
    })
    const unknown = {
      ...alias,
      mediaModelConfigs: alias.mediaModelConfigs.map(({ templateId: _templateId, ...model }) => ({
        ...model,
        catalogSource: 'remote' as const,
      })),
    }
    expect(upgradeImageSizingCapabilities(unknown)).toBe(unknown)
    const restricted = {
      ...alias,
      mediaModelConfigs: alias.mediaModelConfigs.map((model) => ({
        ...model,
        capabilityValues: { ...model.capabilityValues, supportedSizes: ['1024x1024'] },
      })),
    }
    expect(upgradeImageSizingCapabilities(restricted)).toBe(restricted)
  },
)

it.each(['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128'])(
  'upgrades only recognized Seedream snapshot %s without replacing identities or user state',
  async (upstreamModel) => {
    const { SEEDREAM_PRO_SIZES, SEEDREAM_LITE_SIZES, seedreamCapabilities } = await import('./registry/seedreamImageContract')
    const base = catalog('builtin')
    const model = { ...base.mediaModelConfigs[0]!, adapterId: 'volcengine.ark-images', upstreamModel, enabled: false,
      capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false,
        sizingRevision: 'seedream-5-2026-09-12', supportedSizes: [...(upstreamModel.includes('-pro-') ? SEEDREAM_PRO_SIZES : SEEDREAM_LITE_SIZES)] } }
    const before = { ...base, mediaModelConfigs: [model] }
    const next = upgradeImageSizingCapabilities(before)
    expect(next.mediaModelConfigs[0]).toEqual({ ...model, capabilityValues: seedreamCapabilities(upstreamModel) })
    expect(next.providerConnections).toBe(before.providerConnections)
    expect(next.defaults).toBe(before.defaults)
    expect(next.mediaModelConfigs[0]?.enabled).toBe(false)
    expect(upgradeImageSizingCapabilities(next)).toBe(next)
    const custom = { ...before, mediaModelConfigs: [{ ...model, capabilityValues: { ...model.capabilityValues, supportedSizes: ['2048x2048'] } }] }
    expect(upgradeImageSizingCapabilities(custom)).toBe(custom)
  },
)


it('upgrades old Gemini pixel tokens without changing model/connection identity and only once',()=>{
  const before=catalog('builtin')
  const source={...before,mediaModelConfigs:before.mediaModelConfigs.map(model=>({...model,adapterId:'google.gemini-images' as const,upstreamModel:'gemini-3.1-flash-image',capabilityValues:{supportedSizes:['1536x2048'],defaultSize2k:'1536x2048',sizingRevision:'google-gemini-ratio-tier-v1'}}))}
  const next=upgradeImageSizingCapabilities(source)
  expect(next.mediaModelConfigs[0]?.capabilityValues.supportedSizes).toContain('448x600')
  expect(next.mediaModelConfigs[0]?.capabilityValues).not.toHaveProperty('defaultSize2k')
  expect(next.mediaModelConfigs[0]?.id).toBe(source.mediaModelConfigs[0]?.id)
  expect(next.providerConnections).toBe(source.providerConnections)
  expect(upgradeImageSizingCapabilities(next)).toBe(next)
})
