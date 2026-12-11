import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Contracts'
import { normalizeTextModelCapabilityInput } from '../../../media/textModelCapabilities'
import { resolveTextExecutionBinding } from './TextExecutionBinding'
import { assertTextExecutionScope, parseTextExecutionScope } from './TextExecutionScope'
import { OpenAiTextProviderGateway } from './TextProviderGateway'

const fixtureBinding = (): MainOnlyResolvedProviderRuntimeBinding => ({
  providerDefinitionId: 'openai-compatible',
  modelConfigId: 'test-model',
  providerProfileId: 'test-profile',
  providerConnectionId: 'test-connection',
  upstreamModel: 'Org/Future.Text',
  adapterId: 'openai.chat-completions',
  contractVersion: 1,
  mediaKind: 'text',
  endpointSchemaId: 'endpoint.openai-compatible.v1',
  endpointConfig: { baseUrl: 'https://test-provider.example.test/v1', textProtocol: 'responses' },
  credentialBindingId: 'test-version-1',
  credentials: { apiKey: 'synthetic-never-persist' },
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  capabilityValues: {
    textToText: true,
    tokenParameter: 'max_completion_tokens',
    supportsImageInput: false,
    supportsTemperature: false,
  },
})

describe('Main text execution scope and connection inheritance', () => {
  it.each(['minimax.responses', 'minimax.anthropic'] as const)('freezes the independent %s service identity', adapterId => {
    const execution = resolveTextExecutionBinding({ ...fixtureBinding(),
      providerDefinitionId: 'minimax', upstreamModel: 'MiniMax-M3', adapterId,
      endpointSchemaId: 'endpoint.minimax-h3.v1', endpointConfig: { baseUrl: 'https://api.minimax.cn' },
      capabilitySchemaId: adapterId === 'minimax.responses' ? 'capability.minimax.responses.v1' : 'capability.minimax.chat-completions.v1',
      capabilityValues: { textToText: true },
    })
    expect(execution.snapshot.adapterId).toBe(adapterId)
    expect(execution.executionScope.protocol).toBe(adapterId === 'minimax.responses' ? 'responses' : 'anthropic-messages')
    expect(execution.capabilities.tokenParameter).toBe(adapterId === 'minimax.responses' ? 'max_output_tokens' : 'max_tokens')
    expect(parseTextExecutionScope(JSON.parse(JSON.stringify(execution.executionScope)))).toEqual(execution.executionScope)
  })

  it('inherits Responses and preserves explicit model Chat across normalization/restart', () => {
    const binding = fixtureBinding()
    expect(resolveTextExecutionBinding(binding).capabilities).toMatchObject({
      protocol: 'responses',
      tokenParameter: 'max_output_tokens',
    })
    const capabilityValues = normalizeTextModelCapabilityInput({
      ...binding.capabilityValues,
      protocol: 'chat-completions',
      tokenParameter: 'max_tokens',
    })
    if (!capabilityValues) throw new Error('Fixture capability normalization failed.')
    expect(capabilityValues.protocol).toBe('chat-completions')
    const execution = resolveTextExecutionBinding({ ...binding, capabilityValues })
    expect(execution.executionScope).toMatchObject({ protocol: 'chat-completions', tokenParameter: 'max_tokens' })
    expect(JSON.parse(JSON.stringify(execution.snapshot))).toEqual(execution.snapshot)
  })

  it('inherits a Chat token default for generic models, but keeps reviewed tokens and advanced capabilities', () => {
    const binding = fixtureBinding()
    const endpointConfig = {
      ...binding.endpointConfig,
      textProtocol: 'chat-completions',
      chatTokenParameter: 'max_tokens',
    }
    expect(resolveTextExecutionBinding({ ...binding, endpointConfig }).capabilities.tokenParameter).toBe('max_tokens')
    const exact = resolveTextExecutionBinding({ ...binding, endpointConfig, upstreamModel: 'gpt-5.5' })
    expect(exact.capabilities).toMatchObject({
      tokenParameter: 'max_completion_tokens',
      maxInputChars: 5_000,
      supportsTemperature: false,
    })
    const relayExact = resolveTextExecutionBinding({
      ...binding,
      providerDefinitionId: 'third-party-compatible',
      upstreamModel: 'qwen3.8-max',
      endpointConfig: { ...endpointConfig, chatTokenParameter: 'max_completion_tokens' },
    })
    expect(relayExact.capabilities).toMatchObject({ tokenParameter: 'max_completion_tokens', maxInputChars: 32_000 })
    const responseExact = resolveTextExecutionBinding({ ...binding, upstreamModel: 'gpt-5.5' })
    expect(responseExact.capabilities).toMatchObject({
      protocol: 'responses',
      tokenParameter: 'max_output_tokens',
      maxInputChars: 5_000,
    })
  })

  it('retains relay reviewed tokens when no connection choice is saved and gives an explicit model protocol priority', () => {
    const binding = fixtureBinding()
    const relay = {
      ...binding,
      providerDefinitionId: 'third-party-compatible',
      upstreamModel: 'qwen3.8-max',
      endpointConfig: { ...binding.endpointConfig, textProtocol: 'chat-completions' },
    }
    expect(resolveTextExecutionBinding(relay).capabilities.tokenParameter).toBe('max_tokens')
    expect(
      resolveTextExecutionBinding({
        ...relay,
        endpointConfig: { ...relay.endpointConfig, chatTokenParameter: 'max_completion_tokens' },
        capabilityValues: { ...binding.capabilityValues, protocol: 'chat-completions', tokenParameter: 'max_tokens' },
      }).capabilities.tokenParameter,
    ).toBe('max_tokens')
  })

  it('resolves a fresh relay GPT-5.5 run from current Responses settings without rewriting an older Chat scope', () => {
    const binding = {
      ...fixtureBinding(),
      providerDefinitionId: 'third-party-compatible',
      upstreamModel: 'gpt-5.5',
    }
    const historical = resolveTextExecutionBinding({
      ...binding,
      endpointConfig: { ...binding.endpointConfig, textProtocol: 'chat-completions' },
    })
    const serializedHistorical = JSON.stringify(historical.snapshot)
    const fresh = resolveTextExecutionBinding({
      ...binding,
      endpointConfig: { ...binding.endpointConfig, textProtocol: 'responses', chatTokenParameter: 'max_tokens' },
    })
    expect(fresh.capabilities).toMatchObject({
      protocol: 'responses',
      tokenParameter: 'max_output_tokens',
      supportsTemperature: false,
    })
    expect(historical.executionScope).toMatchObject({
      protocol: 'chat-completions',
      tokenParameter: 'max_completion_tokens',
    })
    expect(JSON.stringify(historical.snapshot)).toBe(serializedHistorical)
    expect(() => assertTextExecutionScope(historical.executionScope, fresh.executionScope)).toThrow()
  })

  it.each(['doubao-seed-2-1-pro-260628', 'doubao-seed-2-1-turbo-260628'])(
    'keeps %s on Ark Chat when the connection has no explicit protocol',
    (upstreamModel) => {
      const binding = fixtureBinding()
      expect(
        resolveTextExecutionBinding({
          ...binding,
          providerDefinitionId: 'volcengine',
          upstreamModel,
          adapterId: 'volcengine.ark-chat-completions',
          endpointSchemaId: 'endpoint.volcengine-ark.v1',
          endpointConfig: { baseUrl: 'https://ark-fixture.invalid/api/v3' },
        }).executionScope,
      ).toMatchObject({ protocol: 'chat-completions', tokenParameter: 'max_tokens' })
    },
  )

  it.each(['gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-5.5'])(
    'preserves saved restrictive character and image limits for reviewed %s',
    (upstreamModel) => {
      const binding = fixtureBinding()
      const execution = resolveTextExecutionBinding({
        ...binding,
        upstreamModel,
        capabilityValues: { ...binding.capabilityValues, maxInputChars: 100, supportsImageInput: false },
      })
      expect(execution.capabilities).toMatchObject({ maxInputChars: 100, supportsImageInput: false })
      expect(JSON.parse(JSON.stringify(execution.snapshot))).toEqual(execution.snapshot)
    },
  )

  it('uses the stricter of saved and reviewed character limits without widening reviewed presets', () => {
    const binding = fixtureBinding()
    const resolveLimit = (maxInputChars: number) =>
      resolveTextExecutionBinding({
        ...binding,
        upstreamModel: 'gpt-5.5',
        capabilityValues: { ...binding.capabilityValues, maxInputChars },
      })
    expect(resolveLimit(4_999).capabilities.maxInputChars).toBe(4_999)
    expect(resolveLimit(5_000).capabilities.maxInputChars).toBe(5_000)
    expect(resolveLimit(50_000).capabilities.maxInputChars).toBe(5_000)
  })

  it('pins the effective saved character budget in the execution scope', () => {
    const binding = fixtureBinding()
    const resolveLimit = (maxInputChars: number) =>
      resolveTextExecutionBinding({
        ...binding,
        upstreamModel: 'gpt-6-astra',
        capabilityValues: { ...binding.capabilityValues, maxInputChars },
      })
    const first = resolveLimit(100)
    const second = resolveLimit(101)
    expect(first.executionScope.endpointRevision).toBe(second.executionScope.endpointRevision)
    expect(first.executionScope.accountRevision).toBe(second.executionScope.accountRevision)
    expect(first.executionScope.evidenceScope).not.toBe(second.executionScope.evidenceScope)
    expect(() => assertTextExecutionScope(first.executionScope, second.executionScope)).toThrow()
  })

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001])(
    'rejects an invalid saved character budget %s before producing an executable scope',
    (maxInputChars) => {
      const binding = fixtureBinding()
      expect(() =>
        resolveTextExecutionBinding({
          ...binding,
          upstreamModel: 'gpt-5.5',
          capabilityValues: { ...binding.capabilityValues, maxInputChars },
        }),
      ).toThrowError(expect.objectContaining({ code: 'text_protocol_unsupported' }))
    },
  )

  it.each([
    { upstreamModel: 'Org/Other.Text' },
    { credentialBindingId: 'test-version-2' },
    { endpointConfig: { baseUrl: 'https://other.example.test/v1', textProtocol: 'responses' } },
    {
      endpointConfig: {
        baseUrl: 'https://test-provider.example.test/v1',
        textProtocol: 'chat-completions',
        chatTokenParameter: 'max_tokens',
      },
    },
    {
      capabilityValues: {
        textToText: true,
        protocol: 'chat-completions',
        tokenParameter: 'max_tokens',
        supportsTemperature: false,
      },
    },
  ] satisfies Partial<MainOnlyResolvedProviderRuntimeBinding>[])(
    'never borrows verification scope across %j',
    (change) => {
      const old = resolveTextExecutionBinding(fixtureBinding())
      const next = resolveTextExecutionBinding({ ...fixtureBinding(), ...change })
      expect(() => assertTextExecutionScope(old.executionScope, next.executionScope)).toThrow()
      expect(next.executionScope.evidenceScope).not.toBe(old.executionScope.evidenceScope)
      const serialized = JSON.stringify(next.snapshot)
      expect(serialized).not.toContain('synthetic-never-persist')
      expect(serialized).not.toContain('https://')
      expect(serialized).not.toContain('test-version-')
    },
  )

  it('separates effective Chat token budgets within the same endpoint/account', () => {
    const binding = fixtureBinding()
    const first = resolveTextExecutionBinding({
      ...binding,
      endpointConfig: { ...binding.endpointConfig, textProtocol: 'chat-completions', chatTokenParameter: 'max_tokens' },
    })
    const second = resolveTextExecutionBinding({
      ...binding,
      endpointConfig: {
        ...binding.endpointConfig,
        textProtocol: 'chat-completions',
        chatTokenParameter: 'max_completion_tokens',
      },
    })
    expect(first.executionScope.endpointRevision).toBe(second.executionScope.endpointRevision)
    expect(first.executionScope.accountRevision).toBe(second.executionScope.accountRevision)
    expect(first.executionScope.evidenceScope).not.toBe(second.executionScope.evidenceScope)
  })

  it('fails closed on missing/forged historical scope or unsupported adapter before sending', async () => {
    const execution = resolveTextExecutionBinding(fixtureBinding())
    expect(() => parseTextExecutionScope({ ...execution.executionScope, tokenParameter: 'max_tokens' })).toThrow()
    expect(() => assertTextExecutionScope(undefined, execution.executionScope)).toThrow()
    expect(() => resolveTextExecutionBinding({ ...fixtureBinding(), adapterId: 'minimax.chat-completions' })).toThrow()
    const request = vi.fn()
    const gateway = new OpenAiTextProviderGateway({
      httpClient: { request },
      resolveBinding: async () => ({
        ...execution.snapshot,
        baseUrl: execution.baseUrl,
        apiKey: 'synthetic-key',
        accountScope: 'test',
        capabilities: execution.capabilities,
        executionScope: { ...execution.executionScope, accountRevision: '0'.repeat(64) },
      }),
    })
    await expect(
      gateway.generate(
        {
          runId: 'test-run',
          providerId: 'test-profile',
          model: 'Org/Future.Text',
          runtimeBinding: execution.snapshot,
          messages: [{ role: 'user', content: 'test' }],
          maxTokens: 77,
          effectiveConfiguration: {},
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'text_binding_scope_changed' })
    expect(request).not.toHaveBeenCalled()
  })
})
