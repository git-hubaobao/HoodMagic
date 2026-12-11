import { describe, expect, it } from 'vitest'
import { projectProviderInstallationDefinitions } from '../installations/ProviderInstallationProjection'
import { MediaConfigurationV5CatalogValidator } from '../MediaConfigurationV5CatalogValidator'
import { createBuiltInProviderTransportBindingResolver } from '../runtime/ProviderTransportBindingResolver'
import { resolveTextConnectionDefaults } from '../textModelCapabilities'
import { createBuiltInProviderCapabilityRegistry } from './builtInProviderCapabilityRegistry'
import { validateEndpointSchema } from './RegistryValidation'

describe('connection-level text selectors', () => {
  const registry = createBuiltInProviderCapabilityRegistry()
  const schema = registry.endpointSchemas.get('endpoint.openai-compatible.v1')
  if (!schema) throw new Error('Missing fixture endpoint schema.')
  const validator = new MediaConfigurationV5CatalogValidator(registry)

  it('keeps old baseUrl-only catalogs valid and defaults to Chat without rewriting configuration', () => {
    const endpointConfig = { baseUrl: 'https://fixture.example.test/v1' }
    expect(validator.validateEndpointConfig(schema, endpointConfig)).toEqual(endpointConfig)
    expect(resolveTextConnectionDefaults({})).toEqual({
      protocol: 'chat-completions',
      chatTokenParameter: 'max_completion_tokens',
    })
    expect(schema.fields.slice(1)).toMatchObject([
      { key: 'textOutputTokenLimit', control: 'text', advanced: true, required: false },
      { key: 'textProtocol', control: 'select', advanced: true, required: false },
      { key: 'chatTokenParameter', control: 'select', advanced: true, required: false },
    ])
  })

  it('projects advanced selects only to installations with a Main Responses-capable adapter', () => {
    const projections = projectProviderInstallationDefinitions(registry.toPublicManifest())
    for (const id of ['openai-compatible', 'third-party-compatible']) {
      expect(projections.find((item) => item.definition.id === id)?.definition.setupFields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: 'textProtocol', defaultValue: 'chat-completions', advanced: true }),
          expect.objectContaining({ key: 'textOutputTokenLimit', control: 'text', advanced: true, required: false }),
          expect.objectContaining({ key: 'chatTokenParameter', defaultValue: 'max_completion_tokens', advanced: true }),
        ]),
      )
    }
    for (const id of ['deepseek', 'bailian', 'minimax', 'volcengine', 'google']) {
      expect(
        projections
          .find((item) => item.definition.id === id)
          ?.definition.setupFields.some((field) => field.key === 'textProtocol'),
      ).toBe(false)
    }
  })

  it('accepts only the reviewed optional selectors and retains endpoint TLS/URL policy', () => {
    const endpointConfig = {
      baseUrl: 'https://fixture.example.test/v1',
      textProtocol: 'responses',
      chatTokenParameter: 'max_tokens',
      textOutputTokenLimit: '9000',
    }
    expect(validator.validateEndpointConfig(schema, endpointConfig)).toEqual(endpointConfig)
    expect(validator.validateEndpointConfig(schema, { ...endpointConfig, textOutputTokenLimit: '' })).toEqual({ baseUrl: endpointConfig.baseUrl, textProtocol: endpointConfig.textProtocol, chatTokenParameter: endpointConfig.chatTokenParameter })
    for (const extra of [
      { textProtocol: 'auto' },
      { chatTokenParameter: 'max_output_tokens' },
      { unsafe: 'enabled' },
      { baseUrl: 'http://fixture.example.test/v1' },
    ])
      expect(() => validator.validateEndpointConfig(schema, { ...endpointConfig, ...extra })).toThrow()
    const transport = createBuiltInProviderTransportBindingResolver(registry).resolve({
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      endpointSchemaId: schema.id,
      endpointConfig,
      credentialSchemaId: 'credential.openai-bearer.v1',
      credentials: { apiKey: 'synthetic' },
    })
    expect(transport.endpoint).toBe(endpointConfig.baseUrl)
    expect(() =>
      validateEndpointSchema({
        ...schema,
        fields: [
          ...schema.fields,
          { key: 'unsafe', labelKey: 'unsafe', control: 'text', required: false, maxLength: 1 },
        ],
      }),
    ).toThrow()
  })
})
