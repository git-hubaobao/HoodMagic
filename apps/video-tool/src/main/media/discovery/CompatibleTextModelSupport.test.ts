import { describe, expect, it } from 'vitest'
import { isOfficialModelRetired } from '../registry/officialModelRetirements'
import { createBuiltInProviderCapabilityRegistryInput } from '../registry/builtInProviderCapabilityRegistry'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveManualModelSupport } from './CompatibleTextModelSupport'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './ModelSupportRegistry'

const registry = new ModelSupportRegistry(
  createBuiltInModelSupportDescriptors(createBuiltInProviderCapabilityRegistryInput().modelPresets),
)
describe('explicit manual model contracts', () => {
  it.each(['openai-compatible', 'third-party-compatible'])(
    'admits a new literal ID for %s only through a conservative explicit text template',
    (provider) => {
      for (const id of ['neutral-742', 'Org/New-Text.2026', 'gpt-6', 'gpt-6-astra-unreviewed', 'gpt-6.1-sol-alias']) {
        expect(registry.matchRuntime({ providerDefinitionId: provider, upstreamModel: id })).toBeUndefined()
        expect(resolveManualModelSupport(provider, id, COMPATIBLE_TEXT_TEMPLATE_ID, registry)).toMatchObject({
          upstreamModelIds: [id],
          adapterId: 'openai.chat-completions',
          mediaKind: 'text',
          requiredSurfaces: ['canvas'],
          capabilityValues: {
            textToText: true,
            supportsImageInput: false,
            tokenParameter: 'max_completion_tokens',
            supportsTemperature: false,
          },
          evidence: { sourceKind: 'protocol_template' },
        })
      }
    },
  )
  it('rejects invalid IDs, foreign providers and reviewed non-text identities', () => {
    for (const id of ['', ' padded ', 'https://example.test/model', 'line\nbreak', 'gpt-image-1', 'gpt-image-1.5',
      'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'doubao-seedance-2-0-260128'])
      expect(resolveManualModelSupport('openai-compatible', id, COMPATIBLE_TEXT_TEMPLATE_ID, registry), id).toBeUndefined()
    expect(resolveManualModelSupport('google', 'Org/New-Text', COMPATIBLE_TEXT_TEMPLATE_ID, registry)).toBeUndefined()
    expect(resolveManualModelSupport('openai-compatible', 'Org/New-Text', 'retired-template', registry)).toBeUndefined()
  })
  it('does not let arbitrary identities copy a reviewed preset across any provider or media', () => {
    for (const descriptor of registry.list()) {
      expect(
        resolveManualModelSupport(
          descriptor.providerDefinitionId,
          'Org/Neutral-Alias',
          `preset:${descriptor.id}`,
          registry,
        ),
        descriptor.id,
      ).toBeUndefined()
      expect(
        resolveManualModelSupport('foreign', descriptor.upstreamModelIds[0]!, `preset:${descriptor.id}`, registry),
      ).toBeUndefined()
    }
  })
  it('retains the exact capabilities of every reviewed manual text and image identity', () => {
    for (const descriptor of registry.list().filter((item) => ['text', 'image'].includes(item.mediaKind))) {
      const model = resolveManualModelSupport(
        descriptor.providerDefinitionId,
        descriptor.upstreamModelIds[0]!,
        `preset:${descriptor.id}`,
        registry,
      )
      if (isOfficialModelRetired(descriptor.providerDefinitionId, descriptor.upstreamModelIds[0]!)) {
        expect(model, descriptor.id).toBeUndefined()
        continue
      }
      expect(model?.capabilityValues, descriptor.id).toEqual(descriptor.capabilityValues)
      expect(model?.mediaKind).toBe(descriptor.mediaKind)
    }
  })
})

it('preserves an independently reviewed custom text identity including image understanding input', () => {
  const source = registry.list().find((item) => item.mediaKind === 'text')!
  const custom = {
    ...source,
    id: 'support.custom.reviewed',
    providerDefinitionId: 'openai-compatible',
    upstreamModelIds: ['Org/Neutral-Reviewed'],
    adapterId: 'openai.chat-completions',
    capabilityValues: { ...source.capabilityValues, textToText: true, supportsImageInput: true },
  }
  const reviewedRegistry = new ModelSupportRegistry([custom])
  const resolved = resolveManualModelSupport(
    'openai-compatible',
    'Org/Neutral-Reviewed',
    'openai-compatible-text-v1',
    reviewedRegistry,
  )
  expect(resolved?.mediaKind).toBe('text')
  expect(resolved?.capabilityValues.supportsImageInput).toBe(true)
  expect(resolved?.upstreamModelIds).toEqual(['Org/Neutral-Reviewed'])
  expect(
    resolveManualModelSupport(
      'third-party-compatible',
      'Org/Neutral-Reviewed',
      'openai-compatible-text-v1',
      reviewedRegistry,
    ),
  ).toMatchObject({ capabilityValues: { supportsImageInput: false } })
})
