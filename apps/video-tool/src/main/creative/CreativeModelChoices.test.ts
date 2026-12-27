import { describe, expect, it, vi } from 'vitest'
import type { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Contracts'
import { resolveTextInputPolicy } from '../media/textModelCapabilities'
import { listCreativeModelChoices } from './CreativeModelChoices'
import { agentModelConfigurationFingerprint, resolveAgentModelPolicy } from './runtime/AgentModelPolicy'
import type { AgentModelProbeEvidence } from './runtime/AgentModelProbe'

type Snapshot = Awaited<ReturnType<MediaConfigurationV5Service['inspectRuntimeBindings']>>
function fixture(count = 40) {
  const base: MainOnlyResolvedProviderRuntimeBinding = { providerDefinitionId: 'third-party-compatible', modelConfigId: 'a', providerProfileId: 'provider', providerConnectionId: 'connection', adapterId: 'openai.chat-completions', contractVersion: 1, mediaKind: 'text', upstreamModel: 'gpt-6.1-sol', endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: { baseUrl: 'https://fixture.invalid/v1' }, credentialBindingId: 'credential', credentials: { apiKey: 'private-inspection-secret' }, transport: { endpoint: 'https://fixture.invalid/v1', headers: { authorization: 'private-inspection-secret' }, endpointResolverId: 'test', authenticationStrategyId: 'test' }, capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: { textToText: true, maxOutputTokens: 4096 } }
  const policy = resolveTextInputPolicy(base.upstreamModel, base.capabilityValues, { adapterId: base.adapterId })
  const bindings = new Map(Array.from({ length: count }, (_, i) => [String(i), { ...base, modelConfigId: String(i) }]))
  const snapshot = { catalog: { version: 5, providerProfiles: [{ id: 'provider', name: 'Account', enabled: true }], providerConnections: [{ id: 'connection', providerProfileId: 'provider', enabled: true }], mediaModelConfigs: [...bindings.values()].map(model => ({ ...model, id: model.modelConfigId, label: 'Model ' + model.modelConfigId, enabled: true, textInputPolicy: policy })), retiredModelBindings: [], defaults: {} }, bindings } as unknown as Snapshot
  const fingerprint = (id: string) => agentModelConfigurationFingerprint(bindings.get(id)!, resolveAgentModelPolicy(bindings.get(id)!, policy))
  const proof = (id: string): AgentModelProbeEvidence => ({ evidenceVersion: 2, id: 'probe-' + id, configurationFingerprint: fingerprint(id), providerId: base.providerProfileId, modelId: base.upstreamModel, protocol: 'chat_completions', runtimeVersion: '1.19.5', sdkVersion: '1.19.5', testedAt: '2026-11-09T00:00:00Z', status: 'passed', toolCallCount: 1, correctNonceReturned: true, continuedAfterToolResult: true, returnedNonceVerified: true, nonceHash: 'a'.repeat(64), returnNonceHash: 'b'.repeat(64) })
  return { snapshot, bindings, proof }
}

describe('creative model menu snapshot', () => {
  it('inspects the current catalog once for forty text models and checks each exact model proof without exposing bindings', async () => {
    const f = fixture(), inspect = vi.fn().mockResolvedValue(f.snapshot), evidence = vi.fn(async (id: string) => f.proof(id))
    const choices = await listCreativeModelChoices(inspect, evidence)
    expect(inspect).toHaveBeenCalledTimes(1); expect(evidence).toHaveBeenCalledTimes(40)
    expect(choices).toHaveLength(40); expect(choices.every(choice => choice.state === 'ready')).toBe(true)
    expect(choices[39]).toEqual({ modelConfigId: '39', label: 'Model 39', providerLabel: 'Account', state: 'ready' })
    expect(JSON.stringify(choices)).not.toMatch(/private-inspection-secret|fixture.invalid|credentials|transport/)
  })
  it('offers the configured default first without reordering the stored catalog or inventing verification', async () => {
    const f = fixture(3)
    const catalog = {...f.snapshot.catalog, defaults:{defaultTextModelId:'2'}}
    const choices = await listCreativeModelChoices(async () => ({...f.snapshot,catalog}),async()=>undefined)
    expect(choices.map(m=>m.modelConfigId)).toEqual(['2','0','1'])
    expect(choices[0]?.state).toBe('untested')
    expect(catalog.mediaModelConfigs.map(m=>m.id)).toEqual(['0','1','2'])
  })
  it('keeps missing, stale and invalid nonce proofs separate and observes fresh evidence on every read', async () => {
    const f = fixture(3), evidence = new Map<string, AgentModelProbeEvidence>([['1', { ...f.proof('1'), configurationFingerprint: 'old' }], ['2', { ...f.proof('2'), returnedNonceVerified: false }]])
    const read = () => listCreativeModelChoices(async () => f.snapshot, async id => evidence.get(id))
    expect((await read()).map(choice => choice.state)).toEqual(['untested', 'retest_required', 'retest_required'])
    evidence.set('0', f.proof('0')); evidence.set('1', f.proof('1')); evidence.set('2', f.proof('2'))
    expect((await read()).map(choice => choice.state)).toEqual(['ready', 'ready', 'ready'])
  })
  it('requires a runtime binding and re-expires exact proofs after connection changes', async () => {
    const f = fixture(2), proof = f.proof('0')
    f.bindings.delete('1')
    f.bindings.set('0', { ...f.bindings.get('0')!, transport: { ...f.bindings.get('0')!.transport!, headers: { authorization: 'rotated-account-secret' } } })
    const choices = await listCreativeModelChoices(async () => f.snapshot, async () => proof)
    expect(choices.map(choice => choice.state)).toEqual(['retest_required', 'unavailable'])
  })
})
