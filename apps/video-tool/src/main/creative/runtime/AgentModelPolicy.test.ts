import { describe, expect, it } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Contracts'
import { resolveTextInputPolicy } from '../../media/textModelCapabilities'
import { AGENT_MODEL_PROBE_EVIDENCE_VERSION, isAgentModelProbeValid, type AgentModelProbeEvidence } from './AgentModelProbe'
import { AGENT_CONTEXT_POLICY, agentModelConfigurationFingerprint, assertAgentModelInputBudget, openCodeAgentModelConfiguration, resolveAgentModelPolicy } from './AgentModelPolicy'
import type { AgentModelBinding } from './contracts'

function fixture(patch: Partial<MainOnlyResolvedProviderRuntimeBinding> = {}): MainOnlyResolvedProviderRuntimeBinding {
  return { providerDefinitionId: 'third-party-compatible', modelConfigId: 'configured-model', providerProfileId: 'provider', providerConnectionId: 'connection', adapterId: 'openai.chat-completions', contractVersion: 1, mediaKind: 'text', upstreamModel: 'gpt-6.1-sol', endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: { baseUrl: 'https://local-fixture.example.test/v1' }, credentialBindingId: 'credential-v1', credentials: {}, transport: { endpoint: 'https://local-fixture.example.test/v1', headers: {}, endpointResolverId: 'test-endpoint', authenticationStrategyId: 'test-authentication' }, capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: { textToText: true, supportsTemperature: false, maxOutputTokens: 12_000 }, ...patch }
}
function resolve(resolved: MainOnlyResolvedProviderRuntimeBinding, basicCompatible = false) {
  const catalog = resolveTextInputPolicy(resolved.upstreamModel, resolved.capabilityValues, { adapterId: resolved.adapterId, basicCompatible, ...(resolved.endpointConfig.textOutputTokenLimit === undefined ? {} : { connectionMaxOutputTokens: Number(resolved.endpointConfig.textOutputTokenLimit) }) })
  return resolveAgentModelPolicy(resolved, catalog)
}
function evidence(configurationFingerprint: string): AgentModelProbeEvidence {
  return { evidenceVersion: AGENT_MODEL_PROBE_EVIDENCE_VERSION, id: 'nonce-round-trip', configurationFingerprint, providerId: 'provider', modelId: 'gpt-6.1-sol', protocol: 'chat_completions', runtimeVersion: '1.19.5', sdkVersion: '1.19.5', testedAt: '2026-11-09T00:00:00Z', status: 'passed', toolCallCount: 1, correctNonceReturned: true, continuedAfterToolResult: true, returnedNonceVerified: true, nonceHash: 'a'.repeat(64), returnNonceHash: 'b'.repeat(64) }
}

describe('Main creative Agent effective model policy', () => {
  it('uses each adapted model output ceiling and keeps the runtime configuration identical to Main', () => {
    for (const maxOutputTokens of [2_048, 12_000]) {
      const effective = resolve(fixture({ capabilityValues: { textToText: true, supportsTemperature: false, maxOutputTokens } }))
      expect(effective.binding).toMatchObject({ maxOutputTokens, outputLimitSource: 'model', contextPolicy: { source: 'conservative_application' } })
      expect(openCodeAgentModelConfiguration({ ...effective.binding, toolCallingVerified: true }).limit).toEqual({ context: effective.binding.contextTokens, output: maxOutputTokens })
    }
  })
  it('honors smaller user connection limits and selected Chat token parameter without protocol fallback', () => {
    const effective = resolve(fixture({ endpointConfig: { baseUrl: 'https://local-fixture.example.test/v1', textOutputTokenLimit: '1500', chatTokenParameter: 'max_tokens' } }))
    expect(effective.binding).toMatchObject({ maxOutputTokens: 1500, outputLimitSource: 'connection', tokenParameter: 'max_tokens', protocol: 'chat_completions' })
    const responses = resolve(fixture({ endpointConfig: { baseUrl: 'https://local-fixture.example.test/v1', textProtocol: 'responses', textOutputTokenLimit: '1800' } }))
    expect(responses.binding).toMatchObject({ maxOutputTokens: 1800, tokenParameter: 'max_output_tokens', protocol: 'responses' })
  })
  it('keeps unknown model capabilities conservative without guessing from a familiar-looking name', () => {
    const effective = resolve(fixture({ upstreamModel: 'gpt-6.1-sol-unverified-new', capabilityValues: { textToText: true, maxOutputTokens: 80_000 } }), true)
    expect(effective.binding).toMatchObject({ maxOutputTokens: 4096, outputLimitSource: 'conservative', supportsImages: false, contextPolicy: AGENT_CONTEXT_POLICY })
    expect(effective.binding.contextPolicy.source).toBe('conservative_application')
    expect(resolve(fixture({ upstreamModel: 'gpt-6.1-sol-unverified-new', endpointConfig: { textOutputTokenLimit: 800 }, capabilityValues: { textToText: true } }), true).binding.maxOutputTokens).toBe(800)
  })
  it('rejects malformed connection limits and unadapted protocols before any model transport', () => {
    for (const value of [0, -1, 'unlimited', 1.5]) expect(() => resolve(fixture({ endpointConfig: { textOutputTokenLimit: value } }))).toThrow()
    expect(() => resolve(fixture({ adapterId: 'google.gemini-text' }))).toThrow('protocol has not been adapted')
  })
  it('expires the actual nonce proof when model metadata, token choice, connection budget or account binding changes', () => {
    const original = fixture(), configurationFingerprint = agentModelConfigurationFingerprint(original, resolve(original)), proof = evidence(configurationFingerprint)
    expect(isAgentModelProbeValid(proof, configurationFingerprint)).toBe(true)
    const changed = [fixture({ capabilityValues: { ...original.capabilityValues, maxOutputTokens: 2000 } }), fixture({ upstreamModel: 'gpt-6-sol' }), fixture({ endpointConfig: { textOutputTokenLimit: 1000 } }), fixture({ endpointConfig: { chatTokenParameter: 'max_tokens' } }), fixture({ credentialBindingId: 'credential-v2' })]
    for (const candidate of changed) expect(isAgentModelProbeValid(proof, agentModelConfigurationFingerprint(candidate, resolve(candidate)))).toBe(false)
    expect(isAgentModelProbeValid({ ...proof, returnedNonceVerified: false }, configurationFingerprint)).toBe(false)
  })
  it('separates latest prompt characters from long tool schemas/history and guards the entire context budget', () => {
    const binding: AgentModelBinding = { ...resolve(fixture({ capabilityValues: { textToText: true, maxInputChars: 1500, maxOutputTokens: 2048 } })).binding, toolCallingVerified: true }
    const body = { messages: [{ role: 'user', content: 'Earlier prompt' }, { role: 'tool', content: 'Long editable business object '.repeat(900) }, { role: 'user', content: 'Continue editing the real object.' }], tools: [{ description: 'Tool schema '.repeat(5500) }] }
    expect(() => assertAgentModelInputBudget(body, binding, 2048)).not.toThrow()
    expect(() => assertAgentModelInputBudget({ messages: [{ role: 'user', content: '中'.repeat(1501) }] }, binding, 2048)).toThrow('agent_input_character_budget_exceeded')
    expect(() => assertAgentModelInputBudget({ messages: [{ role: 'tool', content: '中'.repeat(50_000) }, { role: 'user', content: 'Continue' }] }, binding, 2048)).toThrow('agent_context_budget_exceeded')
  })
  it('keeps full production-sized tools/history admissible when the model allows 32k output', () => {
    const effective = resolve(fixture({ capabilityValues: { textToText: true, maxOutputTokens: 32_768 } }))
    const binding: AgentModelBinding = { ...effective.binding, toolCallingVerified: true }
    expect(binding).toMatchObject({ configuredMaxOutputTokens: 32_768, maxOutputTokens: 16_384, outputLimitSource: 'application' })
    expect(openCodeAgentModelConfiguration(binding).limit.output).toBe(binding.maxOutputTokens)
    const body = { messages: [{ role: 'tool', content: 'Actual editable business object '.repeat(650) }, { role: 'user', content: 'Continue' }], tools: [{ description: 'Production schema '.repeat(3600) }] }
    expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(80_000)
    expect(() => assertAgentModelInputBudget(body, binding, binding.maxOutputTokens)).not.toThrow()
  })
})
