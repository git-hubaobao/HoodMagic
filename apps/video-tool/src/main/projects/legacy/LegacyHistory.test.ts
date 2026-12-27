import { createHash } from 'node:crypto'
import { link, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { readLegacyHistory } from './LegacyHistory'

type Fixture = Awaited<ReturnType<typeof createLegacyProjectFixture>>
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
async function inventory(profile: string) {
  const files = await readdir(profile, { recursive: true, withFileTypes: true })
  return Object.fromEntries(await Promise.all(files.filter(f => f.isFile()).map(async file => {
    const path = join(file.parentPath, file.name)
    return [path, hash(await readFile(path))]
  })))
}

function editFixture(f: Fixture, edit: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(f.databasePath)
  try { edit(db) } finally { db.close() }
}

it('projects only the selected project, including unselected originals, without touching the shared profile', async () => {
  const f = await createLegacyProjectFixture()
  const originals = await Promise.all(f.data.imageArtifacts.map(async ({ id, outputId, outputIndex, filePath }) => {
    const bytes = await readFile(filePath)
    return { id, outputId, outputIndex, sha256: hash(bytes), sizeBytes: bytes.length }
  }))
  f.data.imageArtifacts.reverse()
  f.data.imageTasks[0]!.result!.artifactIds.pop()
  const data = structuredClone(f.data), before = await inventory(f.profile)
  const a = await readLegacyHistory(f, f.a.projectId), b = await readLegacyHistory(f, f.b.projectId)
  expect(a).toStrictEqual({
    projectId: f.a.projectId,
    chats: [{ id: f.a.chat, draft: 'private-a-draft', messages: [{ id: expect.any(String), role: 'user', text: 'private-a-message' }] }],
    images: [{ id: 'image-a', chatId: f.a.chat, prompt: 'private-a-image', candidates: originals }],
    runs: [{ id: 'run-0', status: 'running', action: 'reconcile-original' }],
  })
  expect(b).toStrictEqual({
    projectId: f.b.projectId, chats: [{ id: f.b.chat, draft: '', messages: [] }], images: [],
    runs: [{ id: 'run-1', status: 'submission_unknown', action: 'unknown-no-retry' }],
  })
  expect(JSON.stringify([a, b])).not.toMatch(/offline|remote-only|local-only|private-run|file:|\.png|sqlite|commandId|provider|workflowId|snapshot/iu)
  for (const value of [a, a.chats, a.chats[0], a.chats[0]!.messages[0], a.images, a.images[0]!.candidates[1], a.runs[0]])
    expect(Object.isFrozen(value)).toBe(true)
  expect(await readLegacyHistory(f, f.a.projectId)).toStrictEqual(a)
  expect(f.data).toStrictEqual(data)
  expect(await inventory(f.profile)).toStrictEqual(before)
  await expect(readLegacyHistory(f, 'not-a-project')).rejects.toThrow(/project/i)
})

it('uses live bodies in native order, never sibling, deleted, independent or provenance fields', async () => {
  const f = await createLegacyProjectFixture()
  editFixture(f, db => {
    const draft = db.prepare(`INSERT INTO chat_text_drafts(workspace_item_id,text,updated_at) VALUES(?,?,'2025')`)
    const message = db.prepare(`INSERT INTO chat_text_messages(id,workspace_item_id,revision,role,text,created_at,updated_at,deleted_at,provenance_json)
      VALUES(?,?,1,'assistant',?,'2025','2025',?,'{"key":"hidden-provenance"}')`)
    for (const id of [f.b.chat, f.independentChat]) {
      draft.run(id, 'hidden-draft')
      message.run(`other-${id}`, id, 'hidden-body', null)
    }
    message.run('deleted', f.a.chat, 'hidden-deleted', '2026')
    message.run('second', f.a.chat, 'Second', null)
    message.run('first', f.a.chat, 'First', null)
  })
  const a = await readLegacyHistory(f, f.a.projectId)
  expect(a.chats[0]!.messages.map(m => [m.role, m.text])).toEqual([
    ['assistant', 'First'], ['assistant', 'Second'], ['user', 'private-a-message'],
  ])
  expect(JSON.stringify(a)).not.toContain('hidden-')
  editFixture(f, db => { db.prepare(`UPDATE chat_text_drafts SET deleted_at='2026' WHERE workspace_item_id=?`).run(f.a.chat) })
  expect((await readLegacyHistory(f, f.a.projectId)).chats).toEqual([{ id: f.a.chat, draft: '', messages: [] }])
})

it('removes paths and secret-bearing text even when supplied inside user prose', async () => {
  const f = await createLegacyProjectFixture()
  f.data.imageTasks[0]!.request.prompt = 'Scene API_KEY=hidden-key\nfile:///hidden-path\nhttps://example.invalid/?token=hidden-link'
  editFixture(f, db => {
    db.prepare('UPDATE chat_text_messages SET text=?').run('Body Bearer hidden-bearer\nC:\\hidden-file\\photo.png')
    db.prepare('UPDATE chat_text_drafts SET text=?').run('Draft password="hidden-password"\n/home/hidden-user/photo.png')
  })
  const history = await readLegacyHistory(f, f.a.projectId)
  expect(history.images[0]!.prompt).toContain('Scene')
  expect(history.chats[0]!.draft).toContain('Draft')
  expect(history.chats[0]!.messages[0]!.text).toContain('Body')
  expect(JSON.stringify(history)).not.toMatch(/hidden-|file:|https?:|\.png/u)
})

it('omits unresolved roots and run owners rather than inheriting matching titles or local node IDs', async () => {
  const f = await createLegacyProjectFixture()
  f.data.workspaceItems = f.data.workspaceItems.filter(w => w.id !== f.a.chat)
  editFixture(f, db => {
    db.prepare(`UPDATE generation_runs SET owner_json=json_set(owner_json,'$.workspaceItemId',?) WHERE id='run-0'`).run(f.b.main.id)
  })
  expect(await readLegacyHistory(f, f.a.projectId)).toEqual({ projectId: f.a.projectId, chats: [], images: [], runs: [] })
  expect((await readLegacyHistory(f, f.b.projectId)).runs.map(r => r.id)).toEqual(['run-1'])
})

it('includes unbound queues as do-not-submit and excludes terminal native runs', async () => {
  const f = await createLegacyProjectFixture()
  editFixture(f, db => {
    db.exec(`UPDATE generation_runs SET status='queued' WHERE id='run-1'; UPDATE generation_runs SET status='succeeded',completed_at='2026-01-02T03:05:00.000Z' WHERE id='run-0'`)
  })
  expect((await readLegacyHistory(f, f.a.projectId)).runs).toEqual([])
  expect((await readLegacyHistory(f, f.b.projectId)).runs).toEqual([{ id: 'run-1', status: 'queued', action: 'do-not-submit' }])
})

it('keeps workflow-origin history separate from Chat and rejects a mismatched native run', async () => {
  const f = await createLegacyProjectFixture()
  const request = f.data.imageTasks[0]!.request
  request.origin = { kind: 'workflow', workflowId: f.a.main.graph.id, nodeId: 'same-node', runId: 'run-0' }
  const a = await readLegacyHistory(f, f.a.projectId)
  expect(a.images[0]).not.toHaveProperty('chatId')
  expect(a.images[0]!.candidates).toHaveLength(2)
  expect((await readLegacyHistory(f, f.b.projectId)).images).toEqual([])
  request.origin = { ...request.origin, runId: 'run-1' }
  await expect(readLegacyHistory(f, f.a.projectId)).rejects.toThrow(/identity/i)
})

it.each(['missing', 'duplicate-id', 'duplicate-index', 'duplicate-task', 'foreign-claim'] as const)(
  'refuses ambiguous candidate ownership: %s', async kind => {
    const f = await createLegacyProjectFixture()
    const images = f.data.imageArtifacts, task = f.data.imageTasks[0]!
    if (kind === 'missing') images.pop()
    if (kind === 'duplicate-id') images.push({ ...images[0]!, taskId: 'orphan' })
    if (kind === 'duplicate-index') images[1]!.outputIndex = 0
    if (kind === 'duplicate-task' || kind === 'foreign-claim') f.data.imageTasks.push({
      ...task, id: kind === 'duplicate-task' ? task.id : 'other-task',
      request: { ...task.request, origin: { kind: 'chat', workspaceItemId: f.b.chat } },
    })
    await expect(readLegacyHistory(f, f.a.projectId)).rejects.toThrow(/identity/i)
  },
)

it.each(['bytes', 'size', 'identity', 'hash', 'fake'] as const)('verifies %s against the original, not a cached claim', async kind => {
  const f = await createLegacyProjectFixture(), image = f.data.imageArtifacts[1]!
  const bytes = await readFile(image.filePath)
  bytes[0] = 0
  if (kind === 'bytes' || kind === 'fake') await writeFile(image.filePath, bytes)
  if (kind === 'size') image.sizeBytes++
  if (kind === 'identity') image.contentIdentity = `sha256:${hash(bytes)}`
  if (kind === 'hash' || kind === 'fake') image.contentHash = hash(bytes)
  if (kind === 'fake') image.contentIdentity = `sha256:${hash(bytes)}`
  await expect(readLegacyHistory(f, f.a.projectId)).rejects.toThrow(/legacy history/i)
  expect((await readLegacyHistory(f, f.b.projectId)).images).toEqual([])
})

it('rejects a different profile, redirected workflow directory, external original, hardlink and offline journals', async () => {
  const f = await createLegacyProjectFixture(), other = await createLegacyProjectFixture()
  const read = () => readLegacyHistory(f, f.a.projectId)
  await expect(readLegacyHistory({ ...f, databasePath: other.databasePath }, f.a.projectId)).rejects.toThrow(/unsafe/i)
  const original = f.data.imageArtifacts[0]!, path = original.filePath
  original.filePath = other.data.imageArtifacts[0]!.filePath
  original.fileUrl = pathToFileURL(original.filePath).href
  await expect(read()).rejects.toThrow(/unsafe/i)
  await rename(path, `${path}.saved`)
  await link(original.filePath, path)
  original.filePath = path
  original.fileUrl = pathToFileURL(path).href
  await expect(read()).rejects.toThrow(/unsafe/i)
  await rename(join(f.profile, 'workflows'), join(f.profile, 'saved-workflows'))
  await symlink(join(other.profile, 'workflows'), join(f.profile, 'workflows'), 'junction')
  await expect(readLegacyHistory(f, f.b.projectId)).rejects.toThrow(/unsafe/i)
  await writeFile(other.databasePath + '-wal', 'uncheckpointed')
  await expect(readLegacyHistory(other, other.a.projectId)).rejects.toThrow(/checkpointed/i)
})

it('does not publish a stale projection if the in-memory source changes while reading', async () => {
  const f = await createLegacyProjectFixture()
  const pending = readLegacyHistory(f, f.a.projectId)
  f.data.imageTasks[0]!.request.origin = { kind: 'chat', workspaceItemId: f.b.chat }
  await expect(pending).rejects.toThrow(/changed/i)
})
