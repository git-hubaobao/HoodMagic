import { describe, expect, it } from 'vitest'
import { canonicalUsageAliasKey, mergeCanonicalUsageRecord, parseCanonicalUsageMetric, parseCanonicalUsageQuery, parseCanonicalUsageRecord, summarizeCanonicalUsage, tokenMeasurement } from './canonicalUsage'
import { canonicalUsageAc49Fixture, usageFixtureMetric, usageFixtureRecord } from './canonicalUsageFixtures'

describe('canonical four-media usage evidence', () => {
  it('matches AC49 and remains unchanged through three complete observation replays', () => {
    const records = canonicalUsageAc49Fixture()
    const expected = { totalAttempts: 9, confirmedTokens: 80, estimatedTokens: 80, partialAttempts: 1, unavailableAttempts: 2, estimatedAttempts: 1, reportedAttempts: 5, failedAttempts: 1 }
    expect(summarizeCanonicalUsage(records)).toMatchObject(expected)
    expect(summarizeCanonicalUsage([...records, ...records, ...records, records[1]!])).toMatchObject(expected)
  })
  it('retains explicit zero while native units remain unavailable for Token totals', () => {
    expect(tokenMeasurement(usageFixtureRecord('zero', { metrics: [usageFixtureMetric('total_tokens', 0)] }))).toEqual({ status: 'reported', total: 0 })
    expect(tokenMeasurement(usageFixtureRecord('audio', { mediaKind: 'audio', metrics: [usageFixtureMetric('characters', 120), usageFixtureMetric('audio_duration_ms', 2000)] }))).toEqual({ status: 'unavailable', total: null })
    expect(tokenMeasurement(usageFixtureRecord('image', { mediaKind: 'image', metrics: [usageFixtureMetric('image_count', 3)] }))).toEqual({ status: 'unavailable', total: null })
  })
  it('replaces stream cumulative 5, 9, final 12 rather than adding them to 26', () => {
    const snapshot = (value: number, sequence: number, final: boolean) => usageFixtureRecord('stream', { observationSequence: sequence, metrics: [usageFixtureMetric('total_tokens', value, final ? 'complete' : 'partial')] })
    const partial = mergeCanonicalUsageRecord(snapshot(5, 1, false), snapshot(9, 2, false))
    expect(tokenMeasurement(partial)).toEqual({ status: 'partial', total: null })
    const final = mergeCanonicalUsageRecord(partial, snapshot(12, 3, true))
    expect(summarizeCanonicalUsage([final]).confirmedTokens).toBe(12)
    expect(summarizeCanonicalUsage([mergeCanonicalUsageRecord(final, snapshot(5, 1, false))]).confirmedTokens).toBe(12)
  })
  it('does not erase reported consumption when local saving fails or later polling omits usage', () => {
    const reported = usageFixtureRecord('saved-later', { status: 'finalizing', metrics: [usageFixtureMetric('total_tokens', 17)] })
    const failedSave = usageFixtureRecord('saved-later', { status: 'failed', observationSequence: 2 })
    expect(summarizeCanonicalUsage([mergeCanonicalUsageRecord(reported, failedSave)])).toMatchObject({ confirmedTokens: 17, totalAttempts: 1, failedAttempts: 1 })
  })
  it('uses the provider total without double-counting its input/output components', () => {
    const raw = usageFixtureRecord('mismatch', { metrics: [usageFixtureMetric('input_tokens', 30), usageFixtureMetric('output_tokens', 20), usageFixtureMetric('total_tokens', 45)] })
    const merged = mergeCanonicalUsageRecord(raw, raw)
    expect(merged.warnings).toContain('total_components_mismatch')
    expect(summarizeCanonicalUsage([merged]).confirmedTokens).toBe(45)
  })
  it('counts an explicit retry as a new attempt but excludes imported history', () => {
    const original = usageFixtureRecord('A', { metrics: [usageFixtureMetric('total_tokens', 10)] })
    const retry = usageFixtureRecord('B', { logicalTaskId: 'A', parentAttemptId: 'A', metrics: [usageFixtureMetric('total_tokens', 11)] })
    const imported = usageFixtureRecord('imported', { origin: 'external_history', metrics: [usageFixtureMetric('total_tokens', 999)] })
    expect(summarizeCanonicalUsage([original, retry, imported])).toMatchObject({ totalAttempts: 2, confirmedTokens: 21 })
  })
  it('scopes provider IDs by provider and account, without heuristic prompt matching', () => {
    const a = canonicalUsageAliasKey({ kind: 'provider_task', id: 'same', providerId: 'vendor', accountScope: 'account-A' })
    const b = canonicalUsageAliasKey({ kind: 'provider_task', id: 'same', providerId: 'vendor', accountScope: 'account-B' })
    expect(a).not.toBe(b)
    expect(() => canonicalUsageAliasKey({ kind: 'provider_task', id: 'same', providerId: 'vendor', accountScope: '' })).toThrow()
    expect(canonicalUsageAliasKey({ kind: 'legacy_image_task', id: 'same' })).not.toBe(canonicalUsageAliasKey({ kind: 'legacy_video_task', id: 'same' }))
  })
  it('rejects forged owners, credentials, NaN, negative and unbounded measurements', () => {
    expect(() => parseCanonicalUsageRecord({ ...usageFixtureRecord('bad'), apiKey: 'test-not-a-secret' })).toThrow('Unexpected')
    expect(() => parseCanonicalUsageRecord({ ...usageFixtureRecord('bad'), owner: { kind: 'chat', workspaceItemId: 'chat', messageId: 'message', workflowId: 'fake' } })).toThrow('cannot contain canvas')
    for (const value of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => parseCanonicalUsageMetric(usageFixtureMetric('total_tokens', value))).toThrow('safe integers')
    expect(() => parseCanonicalUsageMetric({ ...usageFixtureMetric('total_tokens', 0), value: null })).toThrow('Missing usage')
  })
  it('keeps deletion tombstones and refuses delivery to another Chat', () => {
    const original = usageFixtureRecord('A')
    const deleted = mergeCanonicalUsageRecord(original, usageFixtureRecord('A', { sourceAvailability: 'deleted', observationSequence: 2 }))
    expect(mergeCanonicalUsageRecord(deleted, usageFixtureRecord('A', { observationSequence: 3 })).sourceAvailability).toBe('deleted')
    expect(() => mergeCanonicalUsageRecord(original, usageFixtureRecord('A', { owner: { kind: 'chat', workspaceItemId: 'another-chat', messageId: 'message-A' } }))).toThrow('identity')
  })
  it('validates bounded history queries and half-open UTC time windows', () => {
    expect(parseCanonicalUsageQuery({ timezone: 'America/Los_Angeles', acceptedFrom: '2026-09-30T00:00:00-07:00', acceptedTo: '2026-10-01T00:00:00-07:00' })).toMatchObject({ acceptedFrom: '2026-09-30T07:00:00.000Z', acceptedTo: '2026-10-01T07:00:00.000Z', limit: 50 })
    expect(() => parseCanonicalUsageQuery({ timezone: 'not/a-zone' })).toThrow('timezone')
    expect(() => parseCanonicalUsageQuery({ timezone: 'UTC', limit: 101 })).toThrow('page size')
    expect(() => parseCanonicalUsageQuery({ timezone: 'UTC', acceptedFrom: '2026-10-01T00:00:00Z', acceptedTo: '2026-09-30T00:00:00Z' })).toThrow('after')
  })
})
