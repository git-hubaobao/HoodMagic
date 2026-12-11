import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAnimationContent } from '../../shared/animation/model'
import type { AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import { ANIMATION_SCHEMA_SQL } from './AnimationStore'
import { SqliteAnimationStore } from './SqliteAnimationStore'

const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })
function fixture() {
  const db = new DatabaseSync(':memory:'); databases.push(db)
  db.exec(`CREATE TABLE workbench_managed_content(id TEXT PRIMARY KEY,content_hash TEXT,mime_type TEXT); CREATE TABLE workbench_content_roots(owner_kind TEXT,owner_id TEXT,reference_id TEXT,content_id TEXT,PRIMARY KEY(owner_kind,owner_id,reference_id)); ${ANIMATION_SCHEMA_SQL}`)
  const store = new SqliteAnimationStore(db, () => '2026-11-07T00:00:00.000Z'), content = createAnimationContent('Original', 'title', (key) => `test-${key}`)
  return { db, store, content }
}
describe('native animation SQLite revisions, receipts and recovery', () => {
  it('replays the same operation, rejects a changed fingerprint and preserves independently edited content', () => {
    const f = fixture(), create = { type: 'create' as const, input: { animationId: 'animation-1', operationId: 'create-1', content: f.content } }
    const first = f.store.execute(create) as AnimationDocument
    expect(f.store.execute(create)).toEqual(first)
    expect(() => f.store.execute({ ...create, input: { ...create.input, content: { ...f.content, title: 'Changed request' } } })).toThrow()
    const edit = { type: 'save' as const, input: { animationId: first.id, operationId: 'human-edit', expectedRevision: 1, content: { ...f.content, title: 'Human title' } } }
    const human = f.store.execute(edit) as AnimationDocument
    expect(human.revision).toBe(2)
    expect(() => f.store.execute({ ...edit, input: { ...edit.input, operationId: 'stale-agent', content: { ...f.content, title: 'Stale agent' } } })).toThrow()
    expect((f.store.execute({ type: 'get', input: { animationId: first.id } }) as AnimationDocument).content.title).toBe('Human title')
    const restored = f.store.execute({ type: 'restore', input: { operationId: 'restore-1', animationId: first.id, expectedRevision: 2, sourceRevision: 1 } }) as AnimationDocument
    expect(restored.revision).toBe(3); expect(restored.content.title).toBe('Original')
    expect(f.store.execute({ type: 'versions', input: { animationId: first.id } })).toHaveLength(3)
  })
  it('rejects missing originals before persisting a version', () => {
    const f = fixture()
    expect(() => f.store.execute({ type: 'create', input: { animationId: 'animation-1', operationId: 'create-1', content: { ...f.content, assets: [{ id: 'asset-1', contentId: 'missing.png', sha256: 'a'.repeat(64), mimeType: 'image/png', name: 'image.png' }] } } })).toThrow()
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM animation_documents').get()?.n).toBe(0)
  })
  it('reopens durable queued/in-progress renders as interrupted without replacing sources or completed results', async () => {
    const parent = resolve('../../tmp/creative-harness/animation-recovery'); await mkdir(parent, { recursive: true }); const directory = await mkdtemp(join(parent, 'run-')), file = join(directory, 'animation.sqlite')
    const db = new DatabaseSync(file)
    db.exec(`CREATE TABLE workbench_managed_content(id TEXT PRIMARY KEY,content_hash TEXT,mime_type TEXT); CREATE TABLE workbench_content_roots(owner_kind TEXT,owner_id TEXT,reference_id TEXT,content_id TEXT,PRIMARY KEY(owner_kind,owner_id,reference_id)); ${ANIMATION_SCHEMA_SQL}`)
    const store = new SqliteAnimationStore(db, () => '2026-11-07T00:00:00Z'), content = createAnimationContent('Human source', 'title', key => `recover-${key}`)
    store.execute({ type: 'create', input: { animationId: 'recover-animation', operationId: 'recover-create', content } })
    for (const state of ['queued', 'compiling', 'rendering', 'encoding', 'verifying', 'publishing', 'succeeded', 'failed', 'cancelled', 'interrupted'] as const) {
      const render: AnimationRender = { id: `recover-${state}`, animationId: 'recover-animation', sourceRevision: 1, sourceHash: 'source-hash', environment: 'legacy-supported-history', format: 'mp4', snapshot: content, state, completedFrames: state === 'succeeded' ? content.frameCount : 0, totalFrames: content.frameCount, ...(state === 'succeeded' ? { contentId: 'preserved-result.mp4', entryId: 'preserved-entry' } : {}), createdAt: '2026-11-07T00:00:00Z', updatedAt: '2026-11-07T00:00:00Z' }
      store.execute({ type: 'renderPut', input: { requestFingerprint: state, render } })
    }
    db.close()
    const reopened = new DatabaseSync(file); databases.push(reopened); const resumed = new SqliteAnimationStore(reopened, () => '2026-11-07T01:00:00Z')
    expect(resumed.execute({ type: 'recover', input: {} })).toBe(6); expect(resumed.execute({ type: 'recover', input: {} })).toBe(0)
    const renders = resumed.execute({ type: 'renders', input: { animationId: 'recover-animation' } }) as AnimationRender[]
    for (const state of ['queued', 'compiling', 'rendering', 'encoding', 'verifying', 'publishing']) expect(renders.find(render => render.id === `recover-${state}`)).toMatchObject({ state: 'interrupted', error: 'animation_app_restarted', sourceRevision: 1, sourceHash: 'source-hash', snapshot: content })
    expect(renders.find(render => render.id === 'recover-succeeded')).toMatchObject({ state: 'succeeded', contentId: 'preserved-result.mp4', entryId: 'preserved-entry' })
    expect((resumed.execute({ type: 'get', input: { animationId: 'recover-animation' } }) as AnimationDocument).content).toEqual(content)
    expect(resumed.execute({ type: 'versions', input: { animationId: 'recover-animation' } })).toHaveLength(1)
  })
})
