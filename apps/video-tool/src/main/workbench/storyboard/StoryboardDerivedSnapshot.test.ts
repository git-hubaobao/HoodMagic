import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateGenerationDatabase } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import { SqliteStoryboardGeneration } from './SqliteStoryboardGeneration'
import { SqliteStoryboardHistory } from './SqliteStoryboardHistory'

const databases: DatabaseSync[] = []
afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})
const now = () => '2026-10-17T05:45:00.000Z'
function fixture() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('PRAGMA foreign_keys=ON')
  migrateGenerationDatabase(db)
  const store = new SqliteStoryboardGeneration(db, now),
    history = new SqliteStoryboardHistory(db, now)
  const doc = store.create({ commandId: 'book', title: 'retained' }),
    bookId = doc.book.bookId
  const row = doc.rows[0]
  if (!row) throw new Error('Fixture requires its initial row')
  const rowId = row.rowId
  const sha256 = 'a'.repeat(64),
    contentId = `${sha256}.png`
  new SqliteWorkbenchOperations(db, now).putContent({
    id: contentId,
    sha256,
    relativePath: `blobs/${contentId}`,
    mimeType: 'image/png',
    sizeBytes: 100,
    contentKind: 'image',
    originalName: 'frame.png',
    createdAt: now(),
  })
  const acceptedRevisions = { structure: 1, defaults: 1 }
  const compiled = {
    compilerVersion: 'storyboard-shot/1',
    acceptedRevisions,
    references: [
      {
        cellId: 'cell',
        columnId: 'column',
        slotId: 'slot',
        versionId: 'version',
        role: 'reference_image',
        order: 0,
        original: { contentId, sha256, mediaKind: 'image', mimeType: 'image/png', sizeBytes: 100 },
        source: { contentId, mediaKind: 'image', name: 'frame', availability: 'available' },
      },
    ],
    preview: {
      bookId,
      rowId,
      state: 'blocked',
      prompt: 'frozen prompt',
      segments: [{ columnId: 'column', role: 'action', text: 'frozen prompt' }],
      configuration: { modelConfigId: 'foreign-model', duration: 5 },
      diagnostics: [],
      semanticHash: 'b'.repeat(64),
    },
  }
  const source = {
    snapshotId: 'source',
    bookId,
    rowId,
    acceptedRevisions,
    compilerVersion: 'storyboard-shot/1',
    semanticHash: 'b'.repeat(64),
    contentIds: [contentId],
    snapshot: {
      foreignHistory: true,
      canvasOwner: { workflowId: 'workflow', nodeId: 'node', modelConfigId: 'foreign-model' },
      compiled,
    },
  }
  store.putSnapshot(source)
  const next = {
    ...structuredClone(source),
    snapshotId: 'derived',
    compilerVersion: 'storyboard-shot/2',
    semanticHash: 'c'.repeat(64),
    snapshot: {
      foreignHistory: false,
      historySource: { snapshotId: 'source' },
      canvasOwner: { workflowId: 'workflow', nodeId: 'node', modelConfigId: 'selected-model' },
      compiled: {
        ...structuredClone(compiled),
        compilerVersion: 'storyboard-shot/2',
        promptSource: 'frozen prompt',
        preview: {
          ...structuredClone(compiled.preview),
          state: 'ready',
          configuration: { modelConfigId: 'selected-model', duration: 5 },
          semanticHash: 'c'.repeat(64),
        },
      },
    },
  }
  const derive = () => store.putSnapshot({ ...next, sourceSnapshotId: 'source' })
  return { db, store, history, source, next, derive, bookId, rowId, contentId }
}
describe('retained storyboard snapshot explicit-model derivation', () => {
  it('rejects changing frozen extra Canvas references during a model-only rebind',()=>{
    const f=fixture()
    Object.assign(f.next.snapshot,{canvasReferences:[{role:'reference_image',original:{contentId:f.contentId,sha256:'a'.repeat(64),mediaKind:'image',mimeType:'image/png',sizeBytes:100}}]})
    expect(()=>f.derive()).toThrow('exact retained recipe')
  })
  it('retains immutable originals after source deletion, with idempotent persistence and no generation', () => {
    const f = fixture()
    f.history.apply({
      commandId: 'delete-row',
      clientId: 'test',
      bookId: f.bookId,
      guard: { structureRevision: 1 },
      operation: { kind: 'deleteRows', rowIds: [f.rowId] },
    })
    const saved = f.derive()
    expect(f.derive()).toEqual(saved)
    expect(saved).not.toHaveProperty('sourceSnapshotId')
    expect(f.store.getSnapshot('source')).toEqual(f.source)
    expect(
      f.db
        .prepare(
          "SELECT content_id FROM workbench_content_roots WHERE owner_kind='storyboard_snapshot' AND owner_id='derived'",
        )
        .all(),
    ).toEqual([{ content_id: f.contentId }])
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n).toBe(0)
    expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(() => f.store.putSnapshot({ ...f.source, snapshotId: 'normal-after-delete' })).toThrow()
  })
  it('does not need a live or untrashed source book', () => {
    const f = fixture(),
      book = f.store.book(f.bookId)
    f.store.trash({ commandId: 'trash', bookId: f.bookId, expectedRevision: book.revision, restore: false })
    expect(f.derive().snapshotId).toBe('derived')
  })
  it.each(['owner', 'prompt', 'parameter', 'reference', 'revisions', 'history', 'state', 'hash', 'model'] as const)(
    'rejects changed %s without saving a derived snapshot',
    (kind) => {
      const f = fixture()
      switch (kind) {
        case 'owner':
          f.next.snapshot.canvasOwner.nodeId = 'other'
          break
        case 'prompt':
          f.next.snapshot.compiled.promptSource = 'changed'
          break
        case 'parameter':
          f.next.snapshot.compiled.preview.configuration.duration = 9
          break
        case 'reference':
          f.next.snapshot.compiled.references.forEach((ref) => {
            ref.original.sha256 = 'd'.repeat(64)
          })
          break
        case 'revisions':
          f.next.acceptedRevisions.structure = 9
          break
        case 'history':
          f.next.snapshot.historySource.snapshotId = 'other'
          break
        case 'state':
          f.next.snapshot.compiled.preview.state = 'blocked'
          break
        case 'hash':
          f.next.semanticHash = 'd'.repeat(64)
          break
        case 'model':
          f.next.snapshot.canvasOwner.modelConfigId = 'other'
          break
      }
      expect(f.derive).toThrow()
      expect(f.store.getSnapshot('derived')).toBeUndefined()
    },
  )
  it('rejects a missing source and conflicting immutable replay', () => {
    const f = fixture()
    expect(() => f.store.putSnapshot({ ...f.next, sourceSnapshotId: 'missing' })).toThrow()
    f.derive()
    f.next.snapshot.compiled.preview.prompt = 'different compiled text'
    expect(f.derive).toThrowError(expect.objectContaining({ code: 'storyboard_command_conflict' }))
  })
})
