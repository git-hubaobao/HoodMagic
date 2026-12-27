import { createHash } from 'node:crypto'
import { appendFileSync, utimesSync } from 'node:fs'
import { link, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { expect, it, vi } from 'vitest'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { captureLegacySource } from './LegacySourceSnapshot'

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
async function inventory(profile: string) {
  const files = await readdir(profile, { recursive: true, withFileTypes: true })
  const entries = await Promise.all(files.filter(file => file.isFile()).map(async file => {
    const path = join(file.parentPath, file.name)
    return [path, sha256(await readFile(path))]
  }))
  return Object.fromEntries(entries)
}

it('freezes both boards, the shared book, ledger and PNGs of A without claiming B or writing the shared source', async () => {
  const f = await createLegacyProjectFixture(), before = await inventory(f.profile), data = structuredClone(f.data)
  const a = await captureLegacySource(f, f.a.projectId), b = await captureLegacySource(f, f.b.projectId)
  expect(a.sourceIdentity).toMatch(/^[0-9a-f]{64}$/u)
  expect(a.sourceRevision).toMatch(/^[0-9a-f]{64}$/u)
  expect(a.sourceIdentity).not.toBe(b.sourceIdentity)
  expect(a).toMatchObject({ originalBytes: data.imageArtifacts.reduce((n, image) => n + image.sizeBytes, 0),
    counts: { boards: 2, chats: 1, books: 1, imageTasks: 1, imageArtifacts: 2, videoTasks: 0, generationRuns: 1 },
    issues: [], pending: [{ id: 'run-0', status: 'running', bound: true }] })
  expect(b).toMatchObject({ originalBytes: 0, issues: [], pending: [{ id: 'run-1', status: 'submission_unknown', bound: false }] })
  expect(Object.isFrozen(a)).toBe(true)
  expect(JSON.stringify([a,b])).not.toMatch(/private-|local-only|remote-only|legacy-|file:|https?:|\.png|sqlite/u)
  expect(await captureLegacySource(f, f.a.projectId)).toEqual(a)
  await expect(captureLegacySource(f, 'same-title-not-an-id')).rejects.toThrow(/unknown legacy project/i)
  expect(await inventory(f.profile)).toEqual(before)
  expect(f.data).toEqual(data)
})

it('changes only the owning revision for committed SQL, old-owner workflow, data and verified original edits', async () => {
  const f = await createLegacyProjectFixture(), capture = () => captureLegacySource(f, f.a.projectId)
  const captureBoth = () => Promise.all([capture(), captureLegacySource(f, f.b.projectId)])
  const [initial, b] = await captureBoth()
  const revisions = new Set([initial.sourceRevision])
  async function advanced() {
    const [next, other] = await captureBoth()
    expect(next.sourceIdentity).toBe(initial.sourceIdentity)
    expect(revisions.has(next.sourceRevision)).toBe(false)
    revisions.add(next.sourceRevision)
    expect(other).toEqual(b)
  }
  const update = (sql: string, id: string) => {
    const db = new DatabaseSync(f.databasePath)
    try { expect(db.prepare(sql).run(id).changes).toBe(1) } finally { db.close() }
  }
  update("UPDATE chat_text_drafts SET text='new private-draft' WHERE workspace_item_id=?", f.a.chat)
  await advanced()
  update('UPDATE storyboard_books SET revision=revision+1 WHERE id=?', f.sharedBook)
  await advanced()
  update("UPDATE provider_bindings SET provider_task_id='changed-remote-only' WHERE run_id=?", 'run-0')
  await advanced()
  const graph = f.a.other!.graph
  await writeFile(getWorkflowFilePath(join(f.profile, 'workflows'), graph.id), JSON.stringify({ ...graph, name: 'changed' }))
  await advanced()
  f.data.imageTasks[0]!.request.prompt = 'changed-private-image'
  await advanced()
  const [first, second] = f.data.imageArtifacts
  const replacement = await readFile(second!.filePath)
  await writeFile(first!.filePath, replacement)
  await expect(capture()).rejects.toThrow(/original changed/i)
  Object.assign(first!, { contentHash: sha256(replacement), contentIdentity: `sha256:${sha256(replacement)}`, sizeBytes: replacement.length })
  await advanced()
})

it('reports a missing indexed candidate and refuses forged PNG bytes even with a matching SHA', async () => {
  const f = await createLegacyProjectFixture()
  const removed = f.data.imageArtifacts.pop()!, image = f.data.imageArtifacts[0]!
  expect(await captureLegacySource(f, f.a.projectId)).toMatchObject({ originalBytes: image.sizeBytes, issues: [{ id: removed.id, reason: 'missing-image-candidate' }] })
  const fake = Buffer.from('not a png')
  await writeFile(image.filePath, fake)
  Object.assign(image, { sizeBytes: fake.length, contentHash: sha256(fake), contentIdentity: `sha256:${sha256(fake)}` })
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/image/i)
})

it.each(['-wal', '-journal', '-shm'])('refuses SQLite %s without checkpointing or cleaning up', async suffix => {
  const f = await createLegacyProjectFixture()
  await writeFile(f.databasePath + suffix, suffix === '-shm' ? '' : 'offline')
  const before = await inventory(f.profile)
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/checkpointed/i)
  expect(await inventory(f.profile)).toEqual(before)
})

it('rejects an in-flight index edit rather than publishing a mixed snapshot', async () => {
  const f = await createLegacyProjectFixture()
  const pending = captureLegacySource(f, f.a.projectId)
  f.data.imageArtifacts.reverse()
  await expect(pending).rejects.toThrow(/changed/i)
})

it.each(['workflow', 'database', 'WAL'])('refuses a %s change during the SQLite history read', async kind => {
  const f = await createLegacyProjectFixture()
  const file = getWorkflowFilePath(join(f.profile, 'workflows'), f.a.main.graph.id)
  const prepare = DatabaseSync.prototype.prepare
  let edited = false
  const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql) {
    if (!edited && sql.includes('chat_text_drafts')) {
      if (kind === 'WAL') appendFileSync(f.databasePath + '-wal', 'new journal')
      else if (kind === 'database') utimesSync(f.databasePath, 1, 1)
      else appendFileSync(file, ' ')
      edited = true
    }
    return prepare.call(this, sql)
  })
  try { await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(kind === 'WAL' ? /checkpointed/i : /changed/i) }
  finally { spy.mockRestore() }
  expect(edited).toBe(true)
})

it('does not take over another board through a duplicate legacy owner or a mismatched run scope', async () => {
  const f = await createLegacyProjectFixture()
  const other = f.data.workspaceItems.find(item => item.id === f.b.main.id)!
  if (other.kind !== 'canvas') throw Error('Missing board')
  const prior = other.workflowOwnerId
  other.workflowOwnerId = f.a.main.graph.projectId
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/ambiguous legacy workflow/i)
  other.workflowOwnerId = prior
  const db = new DatabaseSync(f.databasePath)
  try {
    expect(db.prepare(`UPDATE generation_runs SET owner_json=json_set(owner_json,'$.workspaceItemId',?) WHERE id='run-0'`).run(f.b.main.id).changes).toBe(1)
  } finally { db.close() }
  await expect(captureLegacySource(f, f.a.projectId)).rejects.toThrow(/conflicting legacy run owner/i)
})

it('refuses an external database, original path, hard link and redirected workflow directory before following them', async () => {
  const f = await createLegacyProjectFixture(), other = await createLegacyProjectFixture()
  const capture = () => captureLegacySource(f, f.a.projectId)
  const outside = await inventory(other.profile)
  await expect(captureLegacySource({ ...f, databasePath: other.databasePath }, f.a.projectId)).rejects.toThrow(/unsafe/i)
  const image = f.data.imageArtifacts[0]!, saved = { ...image }
  image.filePath = other.data.imageArtifacts[0]!.filePath
  image.fileUrl = pathToFileURL(image.filePath).href
  await expect(capture()).rejects.toThrow(/unsafe/i)
  expect((await captureLegacySource(f, f.b.projectId)).issues).toEqual([])
  image.filePath = join(f.profile, 'hard-link.png')
  image.fileUrl = pathToFileURL(image.filePath).href
  await link(other.data.imageArtifacts[0]!.filePath, image.filePath)
  await expect(capture()).rejects.toThrow(/unsafe/i)
  Object.assign(image, saved)
  await rename(join(f.profile, 'workflows'), join(f.profile, 'saved-workflows'))
  await symlink(join(other.profile, 'workflows'), join(f.profile, 'workflows'), 'junction')
  await expect(capture()).rejects.toThrow(/unsafe/i)
  expect(await inventory(other.profile)).toEqual(outside)
})
