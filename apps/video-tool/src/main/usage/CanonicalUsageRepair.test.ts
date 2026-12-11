import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'
import { mergeCanonicalUsageRecord, tokenMeasurement } from '../../shared/usage/canonicalUsage'
import { usageFixtureMetric, usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import { normalizeProviderUsage } from './CanonicalUsageNormalization'
import { projectDurableUsage } from './CanonicalUsageProjection'

describe('item 8 canonical usage regressions', () => {
  it('replaces estimates with a reported zero instead of retaining both measurements', () => {
    const estimate = usageFixtureRecord('A', { metrics: [{ name: 'total_tokens', value: 100, completeness: 'complete', evidence: { kind: 'estimated', policyId: 'fixture', policyVersion: '1' } }] })
    const reported = usageFixtureRecord('A', { observationSequence: 2, metrics: [usageFixtureMetric('total_tokens', 0)] })
    const merged = mergeCanonicalUsageRecord(estimate, reported)
    expect(tokenMeasurement(merged)).toEqual({ status: 'reported', total: 0 })
    expect(merged.metrics).toHaveLength(1)
    expect(mergeCanonicalUsageRecord(merged, estimate).metrics).toHaveLength(1)
  })
  it('does not present a complete estimate over a partial provider total', () => {
    const record = usageFixtureRecord('partial', { metrics: [
      usageFixtureMetric('total_tokens', 8, 'partial'),
      { name: 'total_tokens', value: 100, completeness: 'complete', evidence: { kind: 'estimated', policyId: 'fixture', policyVersion: '1' } },
    ] })
    expect(tokenMeasurement(record)).toEqual({ status: 'partial', total: null })
  })
  it('freezes readable historical labels through a later renamed configuration', () => {
    const before = usageFixtureRecord('A', { modelLabelSnapshot: 'Original readable model' })
    const after = usageFixtureRecord('A', { observationSequence: 2, modelLabelSnapshot: 'Renamed configuration' })
    expect(mergeCanonicalUsageRecord(before, after).modelLabelSnapshot).toBe('Original readable model')
  })
  it('does not show an opaque model configuration ID when the historical name is absent', () => {
    const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'command-A', workflowId: 'workflow-A', nodeId: 'node-A', mediaKind: 'audio', inputSnapshot: {}, configurationSnapshot: { modelConfigId: 'model-3fae63767ba535d30ca', providerProfileId: 'provider' }, submittedBy: 'user', expectedNodeRevision: 0 }, 1, { clock: { now: () => '2026-10-10T00:00:00.000Z' }, ids: { nextId: () => 'run-A' } })
    expect(projectDurableUsage({ run, source: { owner: null, sourceAvailability: 'unresolved' } }).record.modelLabelSnapshot).toBe('Unknown model')
  })
  it('retains snake-case video receipts and marks visible Gemini candidates as partial', () => {
    expect(normalizeProviderUsage({ contract: 'ark-video', payload: { usage: { completion_tokens: 0, total_tokens: 0 } }, receiptRevision: 'r' }).map(metric => [metric.name, metric.value])).toEqual([['output_tokens', 0], ['total_tokens', 0]])
    expect(normalizeProviderUsage({ contract: 'gemini-generate-content', payload: { usageMetadata: { candidatesTokenCount: 10, thoughtsTokenCount: 3, totalTokenCount: 20 } }, receiptRevision: 'r' }).find(metric => metric.name === 'output_tokens')).toMatchObject({ value: 10, completeness: 'partial' })
  })
  it.each(['chat-completions', 'openai-images', 'ark-video', 'legacy-video'] as const)('preserves zero, total-only, missing and partial snapshots for %s', contract => {
    const totalKey = contract === 'legacy-video' ? 'totalTokens' : 'total_tokens'
    const normalized = (payload: unknown, completeness: 'complete' | 'partial' = 'complete') => normalizeProviderUsage({ contract, payload, completeness, receiptRevision: 'receipt-8' })
    const zero = normalized({ usage: { [totalKey]: 0 } })
    expect(zero).toHaveLength(1)
    expect(tokenMeasurement({ metrics: zero })).toEqual({ status: 'reported', total: 0 })
    expect(tokenMeasurement({ metrics: normalized({ usage: { [totalKey]: 7 } }, 'partial') })).toEqual({ status: 'partial', total: null })
    expect(tokenMeasurement({ metrics: normalized({}) })).toEqual({ status: 'unavailable', total: null })
  })
})
