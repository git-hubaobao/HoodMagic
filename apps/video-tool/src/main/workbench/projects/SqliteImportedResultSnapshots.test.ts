import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseImportedResultSnapshot, type ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { ManagedContentStore } from '../library/ManagedContentStore'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-imported-results-')); cleanups.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanups.push(() => db.close())
  const content = await new ManagedContentStore(root, db).importText('Historical text', 'An immutable historical result. 历史结果。', 'plain')
  const snapshot = (suffix = 'A'): ImportedResultSnapshot => ({
    id: `snapshot-${suffix}`, workflowId: `workflow-${suffix}`, workspaceItemId: `canvas-${suffix}`, sourceNodeId: `text-node-${suffix}`, mediaKind: 'text', name: 'Imported version',
    outputs: [{ id: `output-${suffix}`, index: 0, role: 'primary', mediaKind: 'text', name: 'Historical text', content: { kind: 'managed', contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes } }], selectedOutputId: `output-${suffix}`,
    sourceSummary: { label: 'Imported project', modelLabel: 'Original source model' }, createdAt: '2026-09-30T00:00:00.000Z',
  })
  const begin = (id = 'import-A') => db.workbench({ type: 'beginOperation', input: { id, kind: 'project_import', fingerprint: workbenchFingerprint(id), state: 'allocating', privateData: { version: 1 }, publicResult: {} } })
  const commit = async (suffix = 'A') => {
    const operation = await db.workbench({ type: 'getOperation', input: { id: `import-${suffix}` } })
    const publishing = await db.workbench({ type: 'updateOperation', input: { id: operation!.id, expectedRevision: operation!.revision, state: 'publishing', privateData: operation!.privateData, publicResult: {} } })
    return db.workbench({ type: 'commitImportedPublication', input: { operationId: publishing.id, expectedRevision: publishing.revision, publicResult: { workflowId: `workflow-${suffix}`, workspaceItemId: `canvas-${suffix}` } } })
  }
  return { root, db, content, snapshot, begin, commit }
}

describe('independent imported result snapshot storage', () => {
  it('keeps prepared output and its retention root durable but invisible until an atomic publication', async () => {
    const f = await fixture(); await f.begin()
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [f.snapshot()] } })
    expect(await f.db.workbench({ type: 'getImportedSnapshot', input: { snapshotId: 'snapshot-A' } })).toBeUndefined()
    expect((await f.db.workbench({ type: 'listImportedSnapshots', input: {} })).items).toEqual([])
    expect(await f.db.workbench({ type: 'getImportedSnapshot', input: { snapshotId: 'snapshot-A', includePrepared: true } })).toEqual(f.snapshot())
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([f.content])
    const published = await f.commit()
    expect(published.state).toBe('published')
    expect(await f.db.workbench({ type: 'getImportedSnapshot', input: { snapshotId: 'snapshot-A', workflowId: 'workflow-A' } })).toEqual(f.snapshot())
    expect(await f.db.workbench({ type: 'getImportedSnapshot', input: { snapshotId: 'snapshot-A', workflowId: 'workflow-B' } })).toBeUndefined()
    expect((await f.db.readAtomicProjection('workflow-A')).runs).toEqual([])
    expect((await f.db.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(await f.db.workbench({ type: 'commitImportedPublication', input: { operationId: 'import-A', expectedRevision: 0, publicResult: { workflowId: 'workflow-A', workspaceItemId: 'canvas-A' } } })).toEqual(published)
  })
  it('replays preparation identically but refuses a different body under an existing snapshot ID', async () => {
    const f = await fixture(); await f.begin(); const snapshots = [f.snapshot()]
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots } })
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots } })
    await expect(f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [{ ...f.snapshot(), name: 'Overwritten historical result' }] } })).rejects.toMatchObject({ code: 'imported_identity_conflict' })
    expect((await f.db.workbench({ type: 'listImportedSnapshots', input: { includePrepared: true } })).items).toEqual(snapshots)
  })
  it('allows independent projects to share verified immutable bytes, never their logical output IDs', async () => {
    const f = await fixture(); await f.begin('import-A'); await f.begin('import-B')
    for (const suffix of ['A', 'B']) { await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: `import-${suffix}`, snapshots: [f.snapshot(suffix)] } }); await f.commit(suffix) }
    const all = await f.db.workbench({ type: 'listImportedSnapshots', input: { limit: 1 } })
    expect(all.items).toHaveLength(1); expect(all.nextCursor).toBe('snapshot-A')
    expect((await f.db.workbench({ type: 'listImportedSnapshots', input: { limit: 1, cursor: all.nextCursor! } })).items[0]!.id).toBe('snapshot-B')
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(1)
    expect((await f.db.readAtomicProjection('workflow-A')).runs).toHaveLength(0)
    expect((await f.db.readAtomicProjection('workflow-B')).runs).toHaveLength(0)
  })
  it('rolls back a batch with a conflicting output identity instead of publishing a partially prepared snapshot', async () => {
    const f = await fixture(); await f.begin(); const first = f.snapshot()
    const other = { ...f.snapshot('B'), outputs: [{ ...f.snapshot('B').outputs[0]!, id: first.outputs[0]!.id }], selectedOutputId: first.outputs[0]!.id }
    await expect(f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [first, other] } })).rejects.toThrow()
    expect((await f.db.workbench({ type: 'listImportedSnapshots', input: { includePrepared: true } })).items).toEqual([])
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
  })
  it('requires verified content identity, bytes and media kind before accepting an output reference', async () => {
    const f = await fixture(); await f.begin()
    for (const change of [{ sizeBytes: 1 }, { sha256: '0'.repeat(64), contentId: `${'0'.repeat(64)}.txt` }, { mimeType: 'image/png' }]) {
      const original = f.snapshot(), output = original.outputs[0]!
      await expect(f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [{ ...original, outputs: [{ ...output, content: { ...output.content, ...change } as typeof output.content }] }] } })).rejects.toThrow()
    }
    const wrongMedia = { ...f.snapshot(), mediaKind: 'image' as const, outputs: [{ ...f.snapshot().outputs[0]!, mediaKind: 'image' as const }] }
    await expect(f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [wrongMedia] } })).rejects.toMatchObject({ code: 'imported_content_mismatch' })
    expect((await f.db.workbench({ type: 'listImportedSnapshots', input: { includePrepared: true } })).items).toEqual([])
  })
  it('discards only unpublished ownership, preserves original bytes, and refuses cleanup of a published project', async () => {
    const f = await fixture(); await f.begin(); await f.begin('import-B')
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [f.snapshot()] } })
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-B', snapshots: [f.snapshot('B')] } }); await f.commit('B')
    expect(await f.db.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: 'import-A' } })).toBe(1)
    expect(await f.db.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: 'import-A' } })).toBe(0)
    await expect(f.db.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: 'import-B' } })).rejects.toMatchObject({ code: 'published_import_cannot_discard' })
    expect(await new ManagedContentStore(f.root, f.db).resolve(f.content.id)).toMatchObject({ content: f.content })
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(1)
  })
  it('keeps explicit missing historical outputs instead of inventing successful local content or generation', async () => {
    const f = await fixture(); await f.begin(); const original = f.snapshot()
    const missing = { ...original, outputs: [{ ...original.outputs[0]!, content: { kind: 'missing' as const, dependencyId: 'missing-source', label: 'Original unavailable on export' } }] }
    await f.db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: [missing] } }); await f.commit()
    expect(await f.db.workbench({ type: 'getImportedSnapshot', input: { snapshotId: original.id } })).toEqual(missing)
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
  })
  it('rejects undeclared credentials, transport locators and invalid selected-output IDs', async () => {
    const f = await fixture()
    for (const value of [{ ...f.snapshot(), apiKey: 'never-persist-this-key' }, { ...f.snapshot(), sourceSummary: { label: 'Source', privateReceipt: 'do-not-import' } }, { ...f.snapshot(), selectedOutputId: 'absent-output' }]) expect(() => parseImportedResultSnapshot(value)).toThrow()
  })
})
