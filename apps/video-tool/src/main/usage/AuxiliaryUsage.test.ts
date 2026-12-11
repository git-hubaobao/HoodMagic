import { describe, expect, it } from 'vitest'
import { mergeCanonicalUsageRecord, parseCanonicalUsageRecord } from '../../shared/usage/canonicalUsage'
import { auxiliaryUsage, projectAuxiliaryOperation } from './AuxiliaryUsage'
import type { WorkbenchOperation } from '../workbench/WorkbenchStoreContracts'

const time = '2026-10-01T00:00:00.000Z'
const input = { id: 'actual-click', operation: 'chat_audio_lyrics' as const, workspaceItemId: 'chat-A', connectionId: 'account-A', modelConfigId: 'model', model: 'music-3.0', acceptedAt: time, observedAt: time, sequence: 1, status: 'submission_unknown' as const }
describe('auxiliary operation identity and private receipt projection', () => {
  it('replays exactly, scopes same action across accounts, and rejects owner or account mutation', () => {
    const record = auxiliaryUsage(input).record
    expect(mergeCanonicalUsageRecord(record, record)).toEqual(record)
    expect(auxiliaryUsage({ ...input, connectionId: 'account-B' }).record.attemptId).not.toBe(record.attemptId)
    expect(() => mergeCanonicalUsageRecord(record, { ...record, connectionId: 'account-B' })).toThrow('connection')
    expect(() => mergeCanonicalUsageRecord(record, { ...record, auxiliaryWorkspaceItemId: 'chat-B' })).toThrow('owner')
    expect(() => parseCanonicalUsageRecord({ ...record, runId: 'invented-final-audio' })).toThrow('independent helper')
  })
  it('backfills old successful temporary features but never fabricates usage or submits prepared work', () => {
    const operation: WorkbenchOperation = { id: 'old-cover', kind: 'chat_audio_cover', fingerprint: 'a'.repeat(64), state: 'expired', createdAt: time, updatedAt: time, revision: 4,
      privateData: { request: { workspaceItemId: 'original-chat' }, identity: { modelConfigId: 'model', providerConnectionId: 'account', upstreamModel: 'music-cover', endpointConfig: { apiKey: 'private-secret' } }, references: ['private-reference'] },
      publicResult: { state: 'ready', lyrics: 'private-lyrics' },
    }
    const observation = projectAuxiliaryOperation(operation)!
    expect(observation.record).toMatchObject({ status: 'succeeded', auxiliaryWorkspaceItemId: 'original-chat', connectionId: 'account' })
    expect(observation.record.metrics).toContainEqual(expect.objectContaining({ value: null, completeness: 'unknown' }))
    expect(JSON.stringify(observation)).not.toMatch(/private-secret|private-reference|private-lyrics|endpointConfig/)
    expect(projectAuxiliaryOperation({ ...operation, state: 'prepared', publicResult: {} })).toBeUndefined()
    expect(projectAuxiliaryOperation({ ...operation, state: 'cancelled', publicResult: {} })).toBeUndefined()
  })
})

describe('provider-aware voice resource metering', () => {
  const voice = { id: 'voice-one', operation: 'voice_design' as const, connectionId: 'voice-connection', modelConfigId: 'voice-model', model: 'voice-design-service', acceptedAt: time, observedAt: time, sequence: 1, status: 'submission_unknown' as const }
  it('keeps legacy MiniMax defaults while recording the explicit voice provider', () => {
    expect(auxiliaryUsage(input).record).toMatchObject({ providerId: 'minimax', providerLabelSnapshot: 'MiniMax' })
    expect(auxiliaryUsage({ ...voice, providerId: 'bailian', providerLabelSnapshot: 'Alibaba Cloud Bailian' }).record).toMatchObject({
      operation: 'voice_design', providerId: 'bailian', providerLabelSnapshot: 'Alibaba Cloud Bailian', mediaKind: 'audio', owner: null, sourceAvailability: 'unresolved',
    })
    expect(auxiliaryUsage({ ...voice, providerId: 'google' }).record.providerLabelSnapshot).toBe('google')
    expect(auxiliaryUsage({ ...input, providerId: 'minimax', providerLabelSnapshot: 'MiniMax' }).record.attemptId).toBe(auxiliaryUsage(input).record.attemptId)
  })
  it('retains voice-design intent through replay and refuses provider, account, model or operation mutation', () => {
    const record = auxiliaryUsage({ ...voice, providerId: 'volcengine', providerLabelSnapshot: 'Volcengine' }).record
    expect(mergeCanonicalUsageRecord(record, record)).toEqual(record)
    expect(auxiliaryUsage({ ...voice, operation: 'voice_clone' }).record.attemptId).not.toBe(record.attemptId)
    for (const change of [{ providerId: 'minimax' }, { connectionId: 'another-connection' }, { modelConfigId: 'another-model' }, { operation: 'voice_clone' }])
      expect(() => mergeCanonicalUsageRecord(record, { ...record, ...change })).toThrow('accepted action or connection')
    const complete = auxiliaryUsage({ ...voice, providerId: 'volcengine', providerLabelSnapshot: 'Volcengine', status: 'succeeded', sequence: 2 }).record
    expect(mergeCanonicalUsageRecord(record, complete)).toMatchObject({ status: 'succeeded', operation: 'voice_design', providerId: 'volcengine' })
  })
  it('never treats creating a voice as a generated audio message or fabricates usage counts', () => {
    const record = auxiliaryUsage(voice).record
    expect(record.metrics).toContainEqual(expect.objectContaining({ value: null, completeness: 'unknown' }))
    for (const change of [
      { runId: 'invented-run' },
      { owner: { kind: 'chat', workspaceItemId: 'chat', messageId: 'message' } },
      { auxiliaryWorkspaceItemId: 'chat' },
      { mediaKind: 'video' },
    ]) expect(() => parseCanonicalUsageRecord({ ...record, ...change })).toThrow('voice resource action')
  })
})
