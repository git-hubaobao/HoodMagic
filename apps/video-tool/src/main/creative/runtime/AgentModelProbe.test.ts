import { describe, expect, it } from 'vitest'
import { AGENT_MODEL_PROBE_EVIDENCE_VERSION, agentModelProbeStatus, isAgentModelProbeValid, type AgentModelProbeEvidence } from './AgentModelProbe'
const valid: AgentModelProbeEvidence = { evidenceVersion: AGENT_MODEL_PROBE_EVIDENCE_VERSION, id: 'probe', configurationFingerprint: 'configuration-one', providerId: 'provider', modelId: 'model', protocol: 'chat_completions', runtimeVersion: '1.19.5', sdkVersion: '1.19.5', testedAt: '2026-11-07T00:00:00+08:00', status: 'passed', toolCallCount: 1, correctNonceReturned: true, continuedAfterToolResult: true, returnedNonceVerified: true, nonceHash: 'a'.repeat(64), returnNonceHash: 'b'.repeat(64) }
describe('Agent model capability admission', () => {
  it('requires a passed nonce tool round trip and final continuation for this exact configuration', () => {
    expect(isAgentModelProbeValid(valid, 'configuration-one')).toBe(true)
    expect(isAgentModelProbeValid(valid, 'changed-provider-or-key-or-model')).toBe(false)
    expect(isAgentModelProbeValid(undefined, 'configuration-one')).toBe(false)
    for (const patch of [{ status: 'reconciliation_required' as const }, { toolCallCount: 0 }, { toolCallCount: 2 }, { correctNonceReturned: false }, { continuedAfterToolResult: false }, { returnedNonceVerified: false }, { returnNonceHash: valid.nonceHash }, { returnNonceHash: 'not-a-sha256' }]) expect(isAgentModelProbeValid({ ...valid, ...patch }, 'configuration-one')).toBe(false)
  })
  it('retains historical evidence as readable data but requires an explicit new return-nonce test before admission', () => {
    const { evidenceVersion: _version, returnedNonceVerified: _verified, returnNonceHash: _returnHash, ...historical } = valid
    expect(historical.status).toBe('passed')
    expect(isAgentModelProbeValid(historical, 'configuration-one')).toBe(false)
    const missingVersion = { ...valid }, missingReturnVerification = { ...valid }
    delete missingVersion.evidenceVersion; delete missingReturnVerification.returnedNonceVerified
    expect(isAgentModelProbeValid(missingVersion, 'configuration-one')).toBe(false)
    expect(isAgentModelProbeValid(missingReturnVerification, 'configuration-one')).toBe(false)
    expect(agentModelProbeStatus(historical, 'configuration-one')).toEqual({ state: 'retest_required' })
    expect(agentModelProbeStatus(valid, 'configuration-one')).toEqual({ state: 'passed', evidenceVersion: AGENT_MODEL_PROBE_EVIDENCE_VERSION })
    expect(agentModelProbeStatus(valid, 'changed-configuration')).toEqual({ state: 'retest_required', evidenceVersion: AGENT_MODEL_PROBE_EVIDENCE_VERSION })
    expect(agentModelProbeStatus(undefined, 'configuration-one')).toEqual({ state: 'untested' })
  })
})
