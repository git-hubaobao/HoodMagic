import { googleGeminiImageCapabilities } from './registry/googleGeminiImageContract'
import { seedreamCapabilities, SEEDREAM_PRO_SIZES, SEEDREAM_LITE_SIZES } from './registry/seedreamImageContract'
import { GPT_IMAGE_PRODUCT_SIZES } from '@hoodmagic/image-core'
import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'

export const IMAGE_SIZING_REVISION = 'gpt-image-product-2026-09-10'
const legacyOfficial = [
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
const legacyFull = [
  ...legacyOfficial,
  '2048x2048',
  '3808x1632',
  '3840x2160',
  '3840x2560',
  '3840x2880',
  '3840x3840',
  '2880x3840',
  '2560x3840',
  '2160x3840',
]
const sameSizes = (value: unknown, expected: readonly string[]): boolean =>
  Array.isArray(value) && value.length === expected.length && expected.every((size) => value.includes(size))

/** Idempotent, identity-preserving upgrade of positively identified built-in snapshots only. */
export const upgradeImageSizingCapabilities = (
  catalog: ProviderConfigurationV5Catalog,
): ProviderConfigurationV5Catalog => {
  let changed = false
  const mediaModelConfigs = catalog.mediaModelConfigs.map((model) => {
    if (model.adapterId === 'google.gemini-images' && ['gemini-3-pro-image-preview','gemini-3.1-flash-image'].includes(model.upstreamModel) && model.capabilityValues.sizingRevision === 'google-gemini-ratio-tier-v1') {
      changed = true
      const { defaultSize2k: _old2k, defaultSize4k: _old4k, ...values } = model.capabilityValues
      return { ...model, capabilityValues: { ...values, ...googleGeminiImageCapabilities(model.upstreamModel, 'generateContent') } }
    }
    const seedreamModel = ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128'].includes(model.upstreamModel)
    const seedreamPro = model.upstreamModel === 'doubao-seedream-5-0-pro-260628'
    const recognizedSeedreamSnapshot =
      (model.capabilityValues.sizingRevision === 'seedream-5-2026-09-12' &&
        sameSizes(model.capabilityValues.supportedSizes, seedreamPro ? SEEDREAM_PRO_SIZES : SEEDREAM_LITE_SIZES)) ||
      (seedreamPro && sameSizes(model.capabilityValues.supportedSizes, ['1024x1024']))
    if (model.adapterId === 'volcengine.ark-images' && seedreamModel && recognizedSeedreamSnapshot &&
      model.capabilityValues.sizingRevision !== 'seedream-5-2026-09-14') {
      changed = true
      return { ...model, capabilityValues: { ...model.capabilityValues, ...seedreamCapabilities(model.upstreamModel) } }
    }
    const reviewedTemplate =
      model.templateId === 'preset.openai-compatible.gpt-image-2.v1' ||
      model.templateId === 'preset:support.preset.openai-compatible.gpt-image-2.v1'
    if (
      model.adapterId !== 'openai.images' ||
      (model.upstreamModel !== 'gpt-image-2' && !reviewedTemplate) ||
      model.mediaKind !== 'image'
    )
      return model
    const values = model.capabilityValues
    if (values.sizingRevision === IMAGE_SIZING_REVISION) return model
    const builtInSource =
      model.catalogSource === 'builtin' ||
      model.catalogSource === 'hybrid' ||
      model.catalogSource === 'remote' ||
      reviewedTemplate
    // Unknown provenance and deliberate custom size lists stay unchanged.
    if (
      !builtInSource ||
      (!sameSizes(values.supportedSizes, legacyOfficial) && !sameSizes(values.supportedSizes, legacyFull))
    )
      return model
    if (
      values.defaultSize2k !== undefined &&
      values.defaultSize2k !== '2048x1152' &&
      values.defaultSize2k !== '2048x2048'
    )
      return model
    if (
      values.defaultSize4k !== undefined &&
      values.defaultSize4k !== '3840x2160' &&
      values.defaultSize4k !== '3840x3840'
    )
      return model
    changed = true
    return {
      ...model,
      capabilityValues: {
        ...values,
        supportedSizes: [...GPT_IMAGE_PRODUCT_SIZES],
        defaultSize2k: '2048x1152',
        defaultSize4k: '3840x2160',
        sizingRevision: IMAGE_SIZING_REVISION,
      },
    }
  })
  return changed ? { ...catalog, mediaModelConfigs } : catalog
}
