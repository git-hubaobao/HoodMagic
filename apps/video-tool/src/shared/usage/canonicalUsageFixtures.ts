import type { CanonicalUsageMetric, CanonicalUsageRecord, UsageMetricName } from './canonicalUsageTypes'

/** Synthetic AC49 evidence. Never loaded into the user's history. */
export const usageFixtureMetric = (name: UsageMetricName, value: number, completeness: CanonicalUsageMetric['completeness'] = 'complete'): CanonicalUsageMetric => ({ name, value, completeness, evidence: { kind: 'reported', sourcePath: `usage.${name}`, receiptRevision: 'fixture-final' } })
export const usageFixtureRecord = (attemptId: string, overrides: Partial<CanonicalUsageRecord> = {}): CanonicalUsageRecord => ({
  schemaVersion: 1, attemptId, logicalTaskId: attemptId, owner: { kind: 'chat', workspaceItemId: 'fixture-chat', messageId: `message-${attemptId}` }, sourceAvailability: 'available',
  mediaKind: 'text', operation: 'generate', providerId: 'fixture-provider', connectionId: 'fixture-connection', modelConfigId: 'fixture-model', providerLabelSnapshot: 'Fixture Provider', modelLabelSnapshot: 'Fixture Model',
  acceptedAt: '2026-09-30T00:00:00.000Z', completedAt: '2026-09-30T00:00:01.000Z', status: 'succeeded', metrics: [], warnings: [], observationSequence: 1, observedAt: '2026-09-30T00:00:01.000Z', origin: 'local_generation', ...overrides,
})
export function canonicalUsageAc49Fixture(): readonly CanonicalUsageRecord[] {
  return [
    usageFixtureRecord('A', { metrics: [usageFixtureMetric('input_tokens', 30), usageFixtureMetric('output_tokens', 20), usageFixtureMetric('total_tokens', 50)] }),
    usageFixtureRecord('B', { mediaKind: 'image', metrics: [usageFixtureMetric('total_tokens', 12)] }),
    usageFixtureRecord('C', { mediaKind: 'video', metrics: [{ name: 'total_tokens', value: 80, completeness: 'complete', evidence: { kind: 'estimated', policyId: 'fixture-formula', policyVersion: '1' } }] }),
    usageFixtureRecord('D', { mediaKind: 'audio', metrics: [usageFixtureMetric('characters', 120), usageFixtureMetric('audio_duration_ms', 2000)] }),
    usageFixtureRecord('E', { mediaKind: 'video' }),
    usageFixtureRecord('F', { mediaKind: 'image', metrics: [usageFixtureMetric('total_tokens', 0)] }),
    usageFixtureRecord('G', { status: 'failed', metrics: [usageFixtureMetric('total_tokens', 7)] }),
    usageFixtureRecord('H', { parentAttemptId: 'A', logicalTaskId: 'A', metrics: [usageFixtureMetric('total_tokens', 11)] }),
    usageFixtureRecord('J', { metrics: [usageFixtureMetric('input_tokens', 13, 'partial')] }),
  ]
}
