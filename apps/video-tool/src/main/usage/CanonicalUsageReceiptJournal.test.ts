import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { usageFixtureMetric, usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { CanonicalUsageReceiptJournal } from './CanonicalUsageReceiptJournal'
import type { CanonicalUsageStoreMethod, CanonicalUsageStorePort, CanonicalUsageStoreRequest, CanonicalUsageStoreResult } from './CanonicalUsageStoreContracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const operation of cleanup.splice(0).reverse()) await operation() })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-usage-journal-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanup.push(() => store.close())
  let unavailable = true
  const proxy: CanonicalUsageStorePort = {
    canonicalUsage<K extends CanonicalUsageStoreMethod>(request: CanonicalUsageStoreRequest<K>): Promise<CanonicalUsageStoreResult<K>> {
      if (unavailable) return Promise.reject(new Error('fixture database unavailable'))
      return store.canonicalUsage(request)
    },
  }
  return { root, store, directory: join(root, 'canonical-usage', 'receipts'), journal: new CanonicalUsageReceiptJournal(root, proxy), recover: () => { unavailable = false } }
}
const observation = { record: usageFixtureRecord('receipt', { metrics: [usageFixtureMetric('total_tokens', 17)] }), aliases: [] }

describe('durable normalized usage receipts', () => {
  it('persists before database failure, then replays once without requiring generation again', async () => {
    const f = await fixture()
    await f.journal.append(observation)
    const files = await readdir(f.directory)
    expect(files).toHaveLength(1)
    expect(await readFile(join(f.directory, files[0]!), 'utf8')).toContain('total_tokens')
    f.recover()
    await f.journal.reconcile()
    await f.journal.reconcile()
    expect(await readdir(f.directory)).toHaveLength(0)
    expect(await f.store.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).toMatchObject({ totalAttempts: 1, confirmedTokens: 17 })
  })
  it('keeps a corrupted receipt visible for recovery and never clears existing usage', async () => {
    const f = await fixture()
    await f.journal.append(observation)
    const [file] = await readdir(f.directory)
    const altered = { ...observation, record: { ...observation.record, metrics: [usageFixtureMetric('total_tokens', 99)] } }
    await writeFile(join(f.directory, file!), JSON.stringify(altered))
    f.recover()
    await expect(f.journal.reconcile()).rejects.toThrow('hash_mismatch')
    expect(await readdir(f.directory)).toEqual([file])
    expect((await f.store.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
  })
  it('repeated delivery uses an identical file identity while the database is unavailable', async () => {
    const f = await fixture()
    await Promise.all([f.journal.append(observation), f.journal.append(observation), f.journal.append(observation)])
    expect(await readdir(f.directory)).toHaveLength(1)
    f.recover(); await f.journal.reconcile()
    expect((await f.store.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).confirmedTokens).toBe(17)
  })
})
