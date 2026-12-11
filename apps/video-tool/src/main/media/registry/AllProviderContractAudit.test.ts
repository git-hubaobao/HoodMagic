import { describe, expect, it } from 'vitest'
import { isOfficialModelRetired } from './officialModelRetirements'
import { builtInModelPresets } from './builtInProviderPresets'
import { builtInAdapterDefinitions, builtInProviderDefinitions } from './builtInProviderDefinitions'
import { createBuiltInProviderGenerationAdapterRegistrations } from '../runtime/builtInProviderGenerationAdapters'
import { createBuiltInModelSupportDescriptors, findExactModelSupportDescriptor } from '../discovery/ModelSupportRegistry'

describe('all provider exact operation contracts', () => {
  const presets = builtInModelPresets()
  const adapters = builtInAdapterDefinitions()
  const providers = builtInProviderDefinitions()
  const runtimes = createBuiltInProviderGenerationAdapterRegistrations()
  const descriptors = createBuiltInModelSupportDescriptors(presets)

  it.each(presets)('$providerDefinitionId / $upstreamModel / $adapterId has matching media and executor', preset => {
    const adapter = adapters.find(value => value.adapterId === preset.adapterId)!
    const runtime = runtimes.find(value => value.adapterId === preset.adapterId)!
    expect(adapter.mediaKind).toBe(preset.mediaKind)
    expect(runtime.mediaKind).toBe(preset.mediaKind)
    expect(adapter.supportedProviderDefinitionIds).toContain(preset.providerDefinitionId)
    const provider = providers.find(value => value.id === preset.providerDefinitionId)!
    expect(provider.connectionSlots.some(slot => slot.allowedAdapterIds.includes(preset.adapterId) && slot.mediaKinds.includes(preset.mediaKind))).toBe(true)
    if (isOfficialModelRetired(preset.providerDefinitionId, preset.upstreamModel)) {
      expect(findExactModelSupportDescriptor(descriptors, preset)).toBeUndefined()
      expect(descriptors.find(descriptor => descriptor.id === 'support.' + preset.id)?.evidence).toEqual(preset.evidence)
    } else expect(findExactModelSupportDescriptor(descriptors, preset)?.evidence).toEqual(preset.evidence)
    for (const mediaKind of ['text', 'image', 'video', 'audio'] as const) {
      if (mediaKind !== preset.mediaKind) expect(findExactModelSupportDescriptor(descriptors, { ...preset, mediaKind })).toBeUndefined()
    }
    expect(findExactModelSupportDescriptor(descriptors, { ...preset, upstreamModel: `${preset.upstreamModel}(按次)` })).toBeUndefined()
    expect(findExactModelSupportDescriptor(descriptors, { ...preset, upstreamModel: `namespace/${preset.upstreamModel}` })).toBeUndefined()
  })

  it.each(providers)('$id does not acquire generation capability from neutral or non-generative IDs', provider => {
    for (const upstreamModel of ['candidate-742', 'embedding-742', 'rerank-742', 'asr-742']) {
      expect(findExactModelSupportDescriptor(descriptors, { providerDefinitionId: provider.id, upstreamModel })).toBeUndefined()
    }
  })

  it('does not reclassify speech and music because both produce audio', () => {
    for (const upstreamModel of ['music-3.0', 'music-2.6', 'music-cover']) {
      expect(findExactModelSupportDescriptor(descriptors, { providerDefinitionId: 'minimax', upstreamModel, adapterId: 'minimax.speech', mediaKind: 'audio' })).toBeUndefined()
      expect(findExactModelSupportDescriptor(descriptors, { providerDefinitionId: 'minimax', upstreamModel, adapterId: 'minimax.music', mediaKind: 'audio' })).toBeDefined()
    }
  })
})
