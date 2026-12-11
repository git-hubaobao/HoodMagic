import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { canonicalUsageAc49Fixture, usageFixtureMetric, usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import type { CanonicalUsageRecord } from '../../shared/usage/canonicalUsageTypes'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import type { CanonicalUsageObservation } from './CanonicalUsageStoreContracts'

const roots: string[] = [], stores: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(stores.splice(0).map((store) => store.close())); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-canonical-usage-')); roots.push(root)
  const path = join(root, 'generation.sqlite')
  const store = new SqliteGenerationRepository(path); stores.push(store)
  return { store, path }
}
const observe = (store: SqliteGenerationRepository, record: CanonicalUsageRecord, aliases: CanonicalUsageObservation['aliases'] = []) => store.canonicalUsage({ type: 'observe', input: { record, aliases } })
const query = { timezone: 'UTC' }

describe('canonical usage inside the existing SQLite worker repository', () => {
  it('persists AC49 through three replays and two fresh repository restarts with unchanged revision', async () => {
    const f = await fixture()
    let store = f.store
    const records = canonicalUsageAc49Fixture()
    const observations = records.map((record) => ({ record, aliases: [] }))
    await store.canonicalUsage({ type: 'observeBatch', input: { observations } })
    const first = await store.canonicalUsage({ type: 'query', input: query })
    for (let replay = 0; replay < 3; replay += 1) await store.canonicalUsage({ type: 'observeBatch', input: { observations } })
    for (let restart = 0; restart < 2; restart += 1) {
      await store.close(); stores.splice(stores.indexOf(store), 1)
      store = new SqliteGenerationRepository(f.path); stores.push(store)
      await store.canonicalUsage({ type: 'observeBatch', input: { observations } })
      const page = await store.canonicalUsage({ type: 'query', input: query })
      expect(page.revision).toBe(first.revision)
      expect(page.summary).toMatchObject({ totalAttempts: 9, confirmedTokens: 80, estimatedTokens: 80, partialAttempts: 1, unavailableAttempts: 2 })
    }
  })
  it('collapses exact legacy/run aliases and preserves old links without adding another billable attempt', async () => {
    const { store } = await fixture()
    const owner = { kind: 'chat' as const, workspaceItemId: 'chat', messageId: 'same-message' }
    const legacy = usageFixtureRecord('legacy-attempt', { owner, metrics: [usageFixtureMetric('total_tokens', 12)], observationSequence: 9999 })
    const durable = usageFixtureRecord('durable-attempt', { owner, runId: 'real-run', metrics: [usageFixtureMetric('total_tokens', 12)] })
    await observe(store, legacy, [{ kind: 'legacy_image_task', id: 'legacy-task' }])
    await observe(store, durable)
    expect((await store.canonicalUsage({ type: 'summary', input: query })).totalAttempts).toBe(2)
    const merged = await observe(store, durable, [{ kind: 'legacy_image_task', id: 'legacy-task' }])
    expect((await store.canonicalUsage({ type: 'summary', input: query }))).toMatchObject({ totalAttempts: 1, confirmedTokens: 12 })
    expect((await store.canonicalUsage({ type: 'get', input: { attemptId: 'legacy-attempt' } }))?.attemptId).toBe(merged.attemptId)
    // A legacy timestamp cannot freeze later durable observations or overwrite the current snapshot.
    await observe(store, legacy, [{ kind: 'legacy_image_task', id: 'legacy-task' }])
    await observe(store, { ...durable, observationSequence: 2, metrics: [usageFixtureMetric('total_tokens', 15)] })
    expect((await store.canonicalUsage({ type: 'summary', input: query })).confirmedTokens).toBe(15)
  })
  it('does not merge matching provider IDs from different accounts', async () => {
    const { store } = await fixture()
    for (const accountScope of ['A', 'B']) await observe(store, usageFixtureRecord(accountScope), [{ kind: 'provider_task', id: 'same-request', providerId: 'vendor', accountScope }])
    expect((await store.canonicalUsage({ type: 'summary', input: query })).totalAttempts).toBe(2)
  })
  it('rolls back an entire observation batch when an alias would merge unrelated real runs', async () => {
    const { store } = await fixture()
    await observe(store, usageFixtureRecord('A', { runId: 'run-A' }), [{ kind: 'provider_task', id: 'provider-request', providerId: 'vendor', accountScope: 'account' }])
    const observations = [
      { record: usageFixtureRecord('valid-new'), aliases: [] },
      { record: usageFixtureRecord('B', { runId: 'run-B' }), aliases: [{ kind: 'provider_task' as const, id: 'provider-request', providerId: 'vendor', accountScope: 'account' }] },
    ]
    await expect(store.canonicalUsage({ type: 'observeBatch', input: { observations } })).rejects.toThrow('identity')
    expect((await store.canonicalUsage({ type: 'summary', input: query })).totalAttempts).toBe(1)
    expect(await store.canonicalUsage({ type: 'get', input: { attemptId: 'valid-new' } })).toBeUndefined()
  })
  it('filters and pages tied timestamps with the same summary and rejects stale or different-scope cursors', async () => {
    const { store } = await fixture()
    await store.canonicalUsage({ type: 'observeBatch', input: { observations: canonicalUsageAc49Fixture().map((record) => ({ record, aliases: [] })) } })
    const first = await store.canonicalUsage({ type: 'query', input: { ...query, limit: 3 } })
    const second = await store.canonicalUsage({ type: 'query', input: { ...query, limit: 3, cursor: first.nextCursor! } })
    expect(new Set([...first.items, ...second.items].map((record) => record.attemptId)).size).toBe(6)
    expect(second.summary).toEqual(first.summary)
    await expect(store.canonicalUsage({ type: 'query', input: { ...query, limit: 3, mediaKind: 'image', cursor: first.nextCursor! } })).rejects.toThrow('Refresh')
    expect((await store.canonicalUsage({ type: 'query', input: { ...query, tokenStatus: 'unavailable' } })).items).toHaveLength(2)
    expect((await store.canonicalUsage({ type: 'summary', input: { ...query, acceptedTo: '2026-09-30T00:00:00Z' } })).totalAttempts).toBe(0)
    expect((await store.canonicalUsage({ type: 'summary', input: { ...query, search: "%' OR 1=1 --" } })).totalAttempts).toBe(0)
    await observe(store, usageFixtureRecord('new'))
    await expect(store.canonicalUsage({ type: 'query', input: { ...query, limit: 3, cursor: first.nextCursor! } })).rejects.toThrow('Refresh')
  })
  it('retains consumption when a Chat is deleted and cannot revive it with replay', async () => {
    const { store } = await fixture()
    const record = usageFixtureRecord('A', { metrics: [usageFixtureMetric('total_tokens', 25)] })
    await observe(store, record)
    expect(await store.canonicalUsage({ type: 'tombstoneSource', input: { workspaceItemId: 'fixture-chat' } })).toBe(1)
    await observe(store, { ...record, observationSequence: 10 })
    expect((await store.canonicalUsage({ type: 'get', input: { attemptId: 'A' } }))?.sourceAvailability).toBe('deleted')
    expect((await store.canonicalUsage({ type: 'summary', input: query })).confirmedTokens).toBe(25)
  })
  it('excludes externally imported history and rejects integer overflow rather than rounding totals', async () => {
    const { store } = await fixture()
    await observe(store, usageFixtureRecord('external', { origin: 'external_history', metrics: [usageFixtureMetric('total_tokens', 100)] }))
    expect((await store.canonicalUsage({ type: 'summary', input: query })).totalAttempts).toBe(0)
    await observe(store, usageFixtureRecord('huge-A', { metrics: [usageFixtureMetric('total_tokens', Number.MAX_SAFE_INTEGER)] }))
    await observe(store, usageFixtureRecord('huge-B', { metrics: [usageFixtureMetric('total_tokens', 1)] }))
    await expect(store.canonicalUsage({ type: 'summary', input: query })).rejects.toThrow('exact integer range')
  })
})
