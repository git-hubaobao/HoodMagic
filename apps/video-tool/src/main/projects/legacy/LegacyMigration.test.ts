import { createHash } from 'node:crypto'
import { link, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { runLocalVideoFfmpeg } from '../../videos/localVideoFfmpeg'
import { SqliteChatAudioCatalog } from '../../workbench/chatAudio/SqliteChatAudioCatalog'
import { readLegacyHistory } from './LegacyHistory'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import * as writer from '../../workbench/projects/ProjectContainerWriter'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { LegacyMigration } from './LegacyMigration'
import { captureLegacySource } from './LegacySourceSnapshot'

const write = writer.writeProjectContainer
const handles = new Set<LegacyMigration>()
afterEach(() => {
  vi.restoreAllMocks()
  for (const handle of handles) handle.close()
  handles.clear()
})

it.each(['corrupt', 'ambiguous', 'remote-only'])('rejects %s historical video before publishing', async kind => {
  const { f, id, migration, copies, receipt } = await setup()
  const path = join(f.profile, 'invalid.mp4')
  await writeFile(path, 'invalid media')
  f.data.tasks.push({ ...f.data.tasks[0]!, id: 'clip', status: 'succeeded', conversationId: f.a.chat,
    ...(kind === 'remote-only' ? { videoUrl: 'https://example.invalid/video' } : { localFilePath: path }) })
  if (kind === 'ambiguous') f.data.tasks.push({ ...f.data.tasks[1]!, id: 'clip-b', conversationId: f.b.chat })
  await expect(migration.copy(f, id)).rejects.toThrow(kind === 'remote-only' ? /unresolved-video-history/ : /unsafe/i)
  expect(await copies()).toEqual([])
  expect(receipt()).toBeUndefined()
})

it('keeps a verified file-only sample for the isolated Electron rehearsal', async () => {
  const { f, id, migration, destination } = await setup()
  const db = new DatabaseSync(f.databasePath)
  try {
    const audio = new SqliteChatAudioCatalog(db, () => '2026-01-01T00:00:00.000Z')
    const { draft: { draft } } = audio.ensure({ workspaceItemId: f.a.chat, proposedExecutionScopeId: 'audio-a' })
    audio.save({ workspaceItemId: f.a.chat, expectedRevision: 0, operationId: 'audio-draft', draft: { ...draft,
      music: { ...draft.music, prompt: 'private-music', lyrics: 'private-lyrics', modelConfigId: 'hidden-music-model' },
      speech: { ...draft.speech, speechInstruction: 'private-instruction' } } })
    db.prepare('UPDATE chat_text_messages SET revision=2 WHERE workspace_item_id=?').run(f.a.chat)
    db.prepare(`INSERT OR REPLACE INTO chat_text_versions(message_id,revision,text,saved_at)
      SELECT id,1,'earlier-message','2026' FROM chat_text_messages WHERE workspace_item_id=?`).run(f.a.chat)
  } finally { db.close() }
  const history = await readLegacyHistory(f, id)
  expect(history.chats[0]!.audio?.map(note => note.mode)).toEqual(['speech', 'music'])
  expect(history.chats[0]!.messages[0]!.versions).toEqual([{ revision: 1, text: 'earlier-message' }])
  expect(JSON.stringify(history)).not.toContain('hidden-music-model')
  expect(JSON.stringify(await readLegacyHistory(f, f.b.projectId))).not.toMatch(/earlier-message|private-lyrics/)
  const workflows = new WorkflowRepository({ dataDirectory: f.profile })
  const graph = f.a.main.graph
  await workflows.saveWorkflow({ expectedRevision: graph.revision, workflow: { ...graph, nodes: [...graph.nodes,
    { type: 'prompt', id: 'legacy-prompt', position: { x: -380, y: 0 }, data: { label: 'Prompt', text: 'Old input' } }],
    edges: [{ id: 'old-input', sourceNodeId: 'legacy-prompt', sourceHandle: 'text', targetNodeId: 'same-node', targetHandle: 'prompt', order: 0 }] } })
  const localFilePath = join(f.profile, 'legacy-sample.mp4')
  await runLocalVideoFfmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=192x256:r=24:d=0.25', '-c:v', 'libx264', localFilePath])
  const localFileUrl = pathToFileURL(localFilePath).href
  const sha256 = createHash('sha256').update(await readFile(localFilePath)).digest('hex')
  f.data.tasks.push({ ...f.data.tasks[0]!, id: 'result-a', status: 'succeeded', conversationId: f.a.chat,
    prompt: 'historical-result-a', localFilePath, localFileUrl, providerTaskId: 'remote-only' })
  const item = f.data.workspaceItems.find(row => row.id === f.a.chat)
  if (item?.kind !== 'chat') throw new Error('Missing chat fixture')
  item.taskIds.push('result-a')
  const before = await captureLegacySource(f, id)
  expect(before.videos).toEqual([{ id: 'result-a', chatId: f.a.chat, sha256, sizeBytes: expect.any(Number) }])
  expect((await captureLegacySource(f, f.b.projectId)).videos).toEqual([])
  const { receipt } = await migration.copy(f, id)
  expect(receipt.sourceRevision).toBe(before.sourceRevision)
  expect(receipt.originalBytes).toBe(before.originalBytes)
  expect(receipt.idMap['video:result-a']).toBe(sha256 + '.mp4')
  expect(receipt.pending).toEqual(before.pending)
  if (process.env.HOODMAGIC_LEGACY_REHEARSAL === '1') {
    console.log('LEGACY_SAMPLE=' + JSON.stringify({ destination, digest: receipt.digest, projectId: receipt.projectId,
      originals: [...f.data.imageArtifacts.map(a => a.contentHash), sha256].sort() }))
  }
})

async function setup() {
  const f = await createLegacyProjectFixture(), id = f.a.projectId
  const root = await mkdtemp(join(dirname(f.profile), 'migration-'))
  const open = async () => {
    const handle = await LegacyMigration.open(root)
    handles.add(handle)
    return handle
  }
  const restart = async () => {
    for (const handle of handles) handle.close()
    handles.clear()
    return open()
  }
  function receipt() {
    const db = new DatabaseSync(join(root, 'receipts.sqlite'), { readOnly: true })
    try {
      const rows = db.prepare('SELECT receipt FROM receipts').all()
      expect(rows.length).toBeLessThanOrEqual(1)
      return rows.length ? JSON.parse(String(rows[0]!.receipt)) : undefined
    } finally { db.close() }
  }
  const before = await captureLegacySource(f, id)
  const destination = join(root, before.sourceIdentity + '.hoodcreative')
  return { f, id, before, open, restart, receipt, destination, migration: await open(),
    copies: async () => (await readdir(root)).filter(name => name.endsWith('.hoodcreative')) }
}

it.each(['before-prepare', 'prepared', 'after-link'])('recovers after interruption at %s without replay', async point => {
  const { f, id, before, restart, receipt, destination, copies, migration } = await setup()
  const stop = new AbortController()
  const spy = vi.spyOn(writer, 'writeProjectContainer').mockImplementationOnce(async request => {
    const result = await write({ ...request, beforePublish: async part => {
      if (point === 'before-prepare') throw new Error('interrupted')
      await request.beforePublish!(part)
      if (point === 'prepared') stop.abort(new Error('interrupted'))
    } })
    if (point === 'after-link') throw new Error('interrupted')
    return result
  })
  await expect(migration.copy(f, id, stop.signal)).rejects.toThrow(/interrupted/)
  const previous = receipt()
  expect(previous?.phase).toBe(point === 'before-prepare' ? undefined : 'prepared')
  expect(await copies()).toHaveLength(point === 'after-link' ? 1 : 0)
  if (previous) await expect(migration.returnToOriginal(f, id)).rejects.toThrow(/changed/)
  const recovered = await (await restart()).copy(f, id)
  expect(recovered.destination).toBe(destination)
  expect(recovered.receipt.phase).toBe('published')
  if (previous) expect(recovered.receipt.fileId).toBe(previous.fileId)
  const bytes = await readFile(destination)
  expect(recovered.receipt.digest).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(recovered.receipt.pending).toEqual(before.pending)
  expect(await (await restart()).copy(f, id)).toEqual(recovered)
  expect(spy).toHaveBeenCalledTimes(point === 'after-link' ? 1 : 2)
  expect(await copies()).toHaveLength(1)
  expect(await readFile(destination)).toEqual(bytes)
  expect(await captureLegacySource(f, id)).toEqual(before)
})

it.each(['extra-link','replaced-part'])('keeps all files and the prepared receipt on a conflicting %s',async kind=>{
  const { f, id, restart, receipt, destination, migration } = await setup()
  vi.spyOn(writer, 'writeProjectContainer').mockImplementationOnce(async request=>{
    await write(request)
    throw new Error('interrupted')
  })
  await expect(migration.copy(f,id)).rejects.toThrow(/interrupted/)
  const previous=receipt()
  expect(previous.phase).toBe('prepared')
  const part=join(dirname(destination),previous.staging.name)
  const other=join(dirname(destination),'protected-file')
  const saved=await readFile(destination)
  await link(destination,other)
  if (kind==='extra-link') await link(destination,part)
  else await writeFile(part,'another-work',{flag:'wx'})
  await expect((await restart()).copy(f,id)).rejects.toThrow(/changed/)
  expect(receipt()).toEqual(previous)
  expect(await readFile(part)).toEqual(kind==='extra-link'?saved:Buffer.from('another-work'))
  expect(await readFile(other)).toEqual(saved)
  expect(await readFile(destination)).toEqual(saved)
})

it('excludes another ledger connection while prepared and releases the reservation after publishing', async () => {
  const { f, id, open, copies, migration } = await setup()
  const other = await open()
  let busy = false
  vi.spyOn(writer, 'writeProjectContainer').mockImplementationOnce(request => write({ ...request, beforePublish: async part => {
    await request.beforePublish!(part)
    await expect(other.copy(f, id)).rejects.toThrow(/locked/)
    busy = true
  } }))
  const result = await migration.copy(f, id)
  expect(busy).toBe(true)
  expect(await other.copy(f, id)).toEqual(result)
  expect(await copies()).toHaveLength(1)
})

it('never replaces an edited file or resumes the new route after rollback', async () => {
  const { f, id, restart, migration, destination } = await setup()
  await migration.copy(f, id)
  await writeFile(destination, 'user edit')
  await expect((await restart()).copy(f, id)).rejects.toThrow(/changed/)
  const original = await (await restart()).returnToOriginal(f, id)
  expect(original.phase).toBe('original')
  expect(await (await restart()).returnToOriginal(f, id)).toEqual(original)
  await expect((await restart()).copy(f, id)).rejects.toThrow(/changed/)
  expect(await readFile(destination, 'utf8')).toBe('user edit')
})

it('refuses to publish if a source edit lands during staging', async () => {
  const { f, id, migration, receipt, copies } = await setup()
  vi.spyOn(writer, 'writeProjectContainer').mockImplementationOnce(request => write({ ...request, beforePublish: async part => {
    f.data.imageTasks[0]!.request.prompt = 'revised'
    await request.beforePublish!(part)
  } }))
  await expect(migration.copy(f, id)).rejects.toThrow(/changed/)
  expect(receipt()).toBeUndefined()
  expect(await copies()).toEqual([])
})

it.each(['video', 'missing-output', 'finished-run', 'unresolved-task'])('blocks a partial copy: %s', async kind => {
  const { f, id, migration, receipt, copies } = await setup()
  if (kind === 'video') Object.assign(f.data.tasks[0]!, { conversationId: f.a.chat, status: 'succeeded' })
  if (kind === 'missing-output') f.data.imageTasks[0]!.result!.outputCount = 3
  if (kind === 'finished-run') {
    const db = new DatabaseSync(f.databasePath)
    try { db.exec("UPDATE generation_runs SET status='succeeded',completed_at='2026-01-02T03:05:00.000Z' WHERE id='run-0'") } finally { db.close() }
  }
  if (kind === 'unresolved-task') {
    const item = f.data.workspaceItems.find(row => row.id === f.a.chat)
    if (item?.kind !== 'chat') throw new Error('Missing chat fixture')
    item.taskIds.push('missing-video')
  }
  await expect(migration.copy(f, id)).rejects.toThrow(/unresolved history/)
  expect(receipt()).toBeUndefined()
  expect(await copies()).toEqual([])
})
