import { describe, expect, it } from 'vitest'
import { type ModelSupportDescriptor, ModelSupportRegistry } from './ModelSupportRegistry'

const descriptor = (overrides: Partial<ModelSupportDescriptor> = {}): ModelSupportDescriptor => ({
  id: 'support.reviewed-model',
  providerDefinitionId: 'provider-1',
  upstreamModelIds: ['reviewed-model'],
  modelFamily: 'reviewed-family',
  adapterId: 'adapter-1',
  contractVersion: 1,
  mediaKind: 'image',
  capabilitySchemaId: 'capability.image.v1',
  capabilityValues: { textToImage: true },
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'official_documentation',
    sourceId: 'official-model-contract',
    verifiedAt: '2026-09-01T00:00:00.000Z',
    contractRevision: '2026-09-01',
  },
  ...overrides,
})

describe('ModelSupportRegistry', () => {
  it('prefers an exact reviewed upstream ID over conflicting family metadata', () => {
    const exact = descriptor()
    const family = descriptor({
      id: 'support.family-only',
      upstreamModelIds: ['different-reviewed-model'],
      modelFamily: 'different-family',
      adapterId: 'adapter-2',
    })
    const registry = new ModelSupportRegistry([exact, family])

    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model',
        modelFamily: 'different-family',
      }),
    ).toEqual(exact)
  })

  it('requires full adapter identity when a literal upstream name has distinct reviewed contracts', () => {
    const first = descriptor()
    const second = descriptor({ id: 'support.second-contract', adapterId: 'adapter-2' })
    const registry = new ModelSupportRegistry([first, second])
    expect(registry.match({ providerDefinitionId: 'provider-1', upstreamModel: 'reviewed-model' })).toBeUndefined()
    expect(
      registry.matchRuntime({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model',
        adapterId: 'adapter-2',
      }),
    ).toEqual(second)
    expect(() => new ModelSupportRegistry([first, { ...first, id: 'duplicate' }])).toThrowError(
      'model_support_descriptor_upstream_duplicate',
    )
  })

  it('rejects incomplete evidence and never matches model-name heuristics', () => {
    expect(
      () =>
        new ModelSupportRegistry([
          descriptor({
            evidence: {
              ...descriptor().evidence,
              sourceId: ' ',
            },
          }),
        ]),
    ).toThrowError('model_support_descriptor_invalid')

    const registry = new ModelSupportRegistry([descriptor()])
    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model-preview',
      }),
    ).toBeUndefined()
  })

  it('keeps a provider-supplied family as discovery metadata rather than admitting an unreviewed alias', () => {
    const registry = new ModelSupportRegistry([descriptor()])

    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model-revision',
        modelFamily: 'reviewed-family',
      }),
    ).toBeUndefined()
  })

  it('admits an explicitly reviewed family member only by its exact registered upstream ID', () => {
    const registry = new ModelSupportRegistry([
      descriptor({
        upstreamModelIds: ['reviewed-model', 'reviewed-model-2026-09'],
        modelFamily: 'reviewed-family',
      }),
    ])

    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model-2026-09',
        modelFamily: 'reviewed-family',
      }),
    ).toMatchObject({
      id: 'support.reviewed-model',
      upstreamModelIds: ['reviewed-model', 'reviewed-model-2026-09'],
    })
    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model-unregistered',
        modelFamily: 'reviewed-family',
      }),
    ).toBeUndefined()
  })

  it('uses the same exact identity rule for runtime matching', () => {
    const registry = new ModelSupportRegistry([descriptor()])

    expect(
      registry.matchRuntime({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model',
        adapterId: 'adapter-1',
        contractVersion: 1,
        mediaKind: 'image',
      }),
    ).toMatchObject({ id: 'support.reviewed-model' })
    expect(
      registry.matchRuntime({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model',
        adapterId: 'adapter-2',
        contractVersion: 1,
        mediaKind: 'image',
      }),
    ).toBeUndefined()
  })

  it('owns an immutable copy of reviewed descriptors', () => {
    const upstreamModelIds = ['reviewed-model']
    const capabilityValues = { textToImage: true }
    const input = descriptor({ upstreamModelIds, capabilityValues })
    const registry = new ModelSupportRegistry([input])

    upstreamModelIds[0] = 'mutated-model'
    capabilityValues.textToImage = false

    expect(
      registry.match({
        providerDefinitionId: 'provider-1',
        upstreamModel: 'reviewed-model',
      }),
    ).toMatchObject({
      upstreamModelIds: ['reviewed-model'],
      capabilityValues: { textToImage: true },
    })
    expect(Object.isFrozen(registry.list()[0])).toBe(true)
  })
})
