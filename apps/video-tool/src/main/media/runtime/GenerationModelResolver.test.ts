import { describe, expect, it } from 'vitest'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveCompatibleTextSupport } from '../discovery/CompatibleTextModelSupport'
import { ModelSupportRegistry, type ModelSupportDescriptor } from '../discovery/ModelSupportRegistry'
import type {
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5ProviderProfile,
} from '../mediaConfigurationV5Contracts'
import { builtInAdapterDefinitions } from '../registry/builtInProviderDefinitions'
import { createBuiltInProviderGenerationAdapterRegistrations } from './builtInProviderGenerationAdapters'
import { GenerationModelResolver } from './GenerationModelResolver'
import { ProviderGenerationAdapterRegistry } from './ProviderGenerationAdapterRegistry'
import { ProviderProtocolAvailabilityMatrix } from './ProviderProtocolAvailabilityMatrix'

const profile: ProviderConfigurationV5ProviderProfile = {
  id: 'profile-openai-compatible',
  providerDefinitionId: 'openai-compatible',
  name: 'OpenAI-compatible',
  enabled: true,
}

const imageModel: ProviderConfigurationV5MediaModelConfig = {
  id: 'model-image',
  providerConnectionId: 'connection-image',
  mediaKind: 'image',
  label: 'Image',
  upstreamModel: 'gpt-image-2',
  adapterId: 'openai.images',
  contractVersion: 1,
  capabilitySchemaId: 'capability.openai-images.v1',
  capabilityValues: { textToImage: true },
  enabled: true,
}

const support: ModelSupportDescriptor = {
  id: 'support-openai-image',
  providerDefinitionId: 'openai-compatible',
  upstreamModelIds: ['gpt-image-2'],
  modelFamily: 'gpt-image',
  adapterId: 'openai.images',
  contractVersion: 1,
  mediaKind: 'image',
  capabilitySchemaId: 'capability.openai-images.v1',
  capabilityValues: { textToImage: true },
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'official_documentation',
    sourceId: 'test-official-contract',
    verifiedAt: '2026-09-05T00:00:00.000Z',
    contractRevision: 'test-v1',
  },
}

describe('GenerationModelResolver surface isolation', () => {
  it('retains a raw-persistence denial even when later values match a reviewed descriptor', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', { surface: 'chat', runtime: Object.freeze({}) })
    const resolver = new GenerationModelResolver([support], new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes))
    expect(resolver.resolve(profile, imageModel).supported).toBe(true)
    expect(resolver.resolve(profile, { ...imageModel, arkRevision3RepairBlocked: true })).toEqual({
      supported: false, reasonCode: 'model_support_evidence_conflict',
      surfaces: {
        chat: { state: 'unavailable', reasonCode: 'model_support_evidence_conflict' },
        canvas: { state: 'unavailable', reasonCode: 'model_support_evidence_conflict' },
      },
    })
  })
  it('admits a bounded explicit text protocol override without relaxing advanced capability evidence', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.chat-completions.v1', { surface: 'canvas', runtime: {} })
    const resolver = new GenerationModelResolver([], new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes))
    const template = resolveCompatibleTextSupport('openai-compatible', 'Org/Protocol.Text')!
    const model: ProviderConfigurationV5MediaModelConfig = {
      ...imageModel, mediaKind: 'text', upstreamModel: 'Org/Protocol.Text', adapterId: template.adapterId,
      capabilitySchemaId: template.capabilitySchemaId, capabilityValues: { ...template.capabilityValues, protocol: 'responses', tokenParameter: 'max_output_tokens' },
      templateId: COMPATIBLE_TEXT_TEMPLATE_ID, templateVersion: 1,
    }
    expect(resolver.resolve(profile, model).supported).toBe(true)
    expect(resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, protocol: 'chat-completions', tokenParameter: 'max_tokens' } }).supported).toBe(true)
    expect(resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, supportsImageInput: true } }).supported).toBe(false)
    expect(resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, protocol: 'automatic' } }).supported).toBe(false)
  })
  it('rejects a forged input/output operation contract even for an exact reviewed model', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', { surface: 'chat', runtime: Object.freeze({}) })
    const resolver = new GenerationModelResolver([support], new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes))
    expect(resolver.resolve(profile, { ...imageModel, capabilityValues: { textToImage: false, maskedEdit: true } }).supported).toBe(false)
    expect(resolver.resolve(profile, { ...imageModel, capabilitySchemaId: 'capability.openai.chat-completions.v1' }).supported).toBe(false)
  })
  it('admits only the explicit basic text template and rejects forged capabilities and retired templates', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.chat-completions.v1', {
      surface: 'canvas',
      runtime: Object.freeze({ kind: 'text-runtime' }),
    })
    const textSupport: ModelSupportDescriptor = { ...support, id: 'custom-text', upstreamModelIds: ['Org/Custom-Model'], mediaKind: 'text', adapterId: 'openai.chat-completions', capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: { textToText: true, supportsImageInput: false }, requiredSurfaces: ['canvas'] }
    const resolver = new GenerationModelResolver(
      [textSupport],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )
    const template = resolveCompatibleTextSupport('openai-compatible', 'Org/Custom-Model', new ModelSupportRegistry([textSupport]))!
    const model: ProviderConfigurationV5MediaModelConfig = {
      ...imageModel,
      upstreamModel: 'Org/Custom-Model',
      mediaKind: 'text',
      adapterId: template.adapterId,
      capabilitySchemaId: template.capabilitySchemaId,
      capabilityValues: template.capabilityValues,
      templateId: COMPATIBLE_TEXT_TEMPLATE_ID,
      templateVersion: 1,
    }
    expect(resolver.resolve(profile, model)).toMatchObject({
      supported: true,
      surfaces: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
    })
    expect(
      resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, supportsImageInput: true } })
        .supported,
    ).toBe(false)
    expect(resolver.resolve(profile, { ...model, mediaKind: 'video' }).supported).toBe(false)
    expect(resolver.resolve(profile, { ...model, templateVersion: 2 }).supported).toBe(false)
    expect(resolver.resolve({ ...profile, providerDefinitionId: 'volcengine' }, model).supported).toBe(false)
    expect(
      resolver.resolve(profile, {
        ...model,
        templateId: 'retired-template-v0',
      } as unknown as ProviderConfigurationV5MediaModelConfig).supported,
    ).toBe(false)
    const { templateId: _templateId, ...withoutTemplate } = model
    expect(resolver.resolve(profile, withoutTemplate).supported).toBe(true)
  })

  it('resolves an unregistered text template on Canvas while refusing an unmarked or escalated binding', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.chat-completions.v1', { surface: 'canvas', runtime: Object.freeze({}) })
    const resolver = new GenerationModelResolver([], new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes))
    const template = resolveCompatibleTextSupport('openai-compatible', 'Org/Arbitrary-New.Text', new ModelSupportRegistry([]))!
    expect(template).toBeDefined()
    const model: ProviderConfigurationV5MediaModelConfig = {
      ...imageModel,
      upstreamModel: 'Org/Arbitrary-New.Text',
      adapterId: 'openai.chat-completions',
      mediaKind: 'text',
      capabilitySchemaId: template.capabilitySchemaId,
      capabilityValues: template.capabilityValues,
      templateId: COMPATIBLE_TEXT_TEMPLATE_ID,
      templateVersion: 1,
    }
    expect(resolver.resolve(profile, model)).toMatchObject({
      supported: true,
      surfaces: { canvas: { state: 'ready' }, chat: { state: 'not_applicable' } },
    })
    const { templateId: _templateId, templateVersion: _templateVersion, ...unmarked } = model
    expect(resolver.resolve(profile, unmarked).supported).toBe(false)
    expect(resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, supportsImageInput: true } }).supported).toBe(false)
    expect(resolver.resolve(profile, { ...model, capabilityValues: { ...model.capabilityValues, supportsTemperature: true } }).supported).toBe(false)
  })

  it('resolves an exact reviewed upstream ID through the canonical support registry', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', {
      surface: 'chat',
      runtime: Object.freeze({ kind: 'image-chat-runtime' }),
    })
    const resolver = new GenerationModelResolver(
      [support],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )

    expect(resolver.resolve(profile, imageModel)).toMatchObject({
      supported: true,
      surfaces: { chat: { state: 'ready' } },
    })
  })

  it('keeps a family-only alias non-runnable until the exact alias is reviewed', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', {
      surface: 'chat',
      runtime: Object.freeze({ kind: 'image-chat-runtime' }),
    })
    const resolver = new GenerationModelResolver(
      [{ ...support, modelFamily: 'gpt-image' }],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )

    expect(
      resolver.resolve(profile, {
        ...imageModel,
        upstreamModel: 'gpt-image-unreviewed',
      }),
    ).toMatchObject({
      supported: false,
      reasonCode: 'model_support_evidence_missing',
    })
  })

  it('does not use a reviewed exact model with a different adapter or media contract', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', {
      surface: 'chat',
      runtime: Object.freeze({ kind: 'image-chat-runtime' }),
    })
    const resolver = new GenerationModelResolver(
      [support],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )

    expect(
      resolver.resolve(profile, {
        ...imageModel,
        adapterId: 'openai.chat-completions',
      }),
    ).toMatchObject({
      supported: false,
      reasonCode: 'model_support_evidence_conflict',
    })
    expect(
      resolver.resolve(profile, {
        ...imageModel,
        mediaKind: 'text',
      }),
    ).toMatchObject({
      supported: false,
      reasonCode: 'model_support_evidence_conflict',
    })
  })

  it('keeps the model usable on Chat when only the concrete Chat runtime is active', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.images.v1', {
      surface: 'chat',
      runtime: Object.freeze({ kind: 'image-chat-runtime' }),
    })
    const resolver = new GenerationModelResolver(
      [support],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )

    expect(resolver.resolve(profile, imageModel)).toEqual({
      supported: true,
      surfaces: {
        chat: { state: 'ready' },
        canvas: { state: 'unavailable', reasonCode: 'adapter_runtime_not_initialized' },
      },
    })
  })

  it('fails closed when none of the model target surfaces has a concrete runtime', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    const resolver = new GenerationModelResolver(
      [support],
      new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes),
    )

    expect(resolver.resolve(profile, imageModel)).toMatchObject({
      supported: false,
      reasonCode: 'adapter_runtime_not_initialized',
      surfaces: {
        chat: { state: 'unavailable' },
        canvas: { state: 'unavailable' },
      },
    })
  })
})
