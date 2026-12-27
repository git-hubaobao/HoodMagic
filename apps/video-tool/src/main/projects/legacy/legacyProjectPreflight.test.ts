import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { legacyVideoPolicy, preflightLegacyProjects } from './legacyProjectPreflight'

async function hashes(profile: string) {
  const files = await readdir(profile, { recursive: true, withFileTypes: true })
  return Promise.all(files.filter(file => file.isFile()).map(async file => {
    const path = join(file.parentPath, file.name)
    return [path, createHash('sha256').update(await readFile(path)).digest('hex')]
  }))
}

it('inventories native history without rewriting the shared database, workflows, originals or DTOs', async () => {
  const f = await createLegacyProjectFixture()
  const before = await hashes(f.profile), data = structuredClone(f.data)
  const report = await preflightLegacyProjects(f)
  expect(await preflightLegacyProjects(f)).toEqual(report)
  expect(await hashes(f.profile)).toEqual(before)
  expect(f.data).toEqual(data)
  expect(report.issues).toEqual([])
  expect(report.counts).toEqual({ projects: 2, boards: 3, books: 2, chats: 3, imageTasks: 1,
    imageArtifacts: 2, videoTasks: 1, generationRuns: 2, issues: 0 })
  expect(report.projects.sort()).toEqual([f.a.projectId, f.b.projectId].sort())
  expect(report.boards).toHaveLength(3)
  for (const project of [f.a, f.b]) {
    expect(report.boards.find(board => board.id === project.main.id)).toMatchObject({
      destination: { kind: 'project', projectId: project.projectId },
      videos: [{ nodeId: 'same-node', mode: 'first_last_frame', policy: 'preserve-frame-constraints' }],
    })
  }
  expect(report.books.find(book => book.id === f.sharedBook)).toEqual({ id: f.sharedBook, policy: 'project',
    projectIds: [f.a.projectId], boardIds: [f.a.main.id, f.a.other!.id] })
  expect(report.books.find(book => book.id === f.independentBook)?.policy).toBe('independent')
  expect(report.chats.find(chat => chat.id === f.a.chat)).toMatchObject({ messages: 1, draft: true, policy: 'read-only-history' })
  expect(report.images).toMatchObject([{ destination: { projectId: f.a.projectId }, candidateIds: ['image-a-0', 'image-a-1'] }])
  expect(report.videos).toMatchObject([{ destination: { kind: 'independent' }, mode: 'avatar', policy: 'read-only', action: 'unknown-no-retry' }])
  expect(report.runs).toMatchObject([
    { destination: { projectId: f.a.projectId }, status: 'running', action: 'reconcile-original' },
    { destination: { projectId: f.b.projectId }, status: 'submission_unknown', action: 'unknown-no-retry' },
  ])
  expect(JSON.stringify(report)).not.toMatch(/private-|local-only|remote-only|file:|https?:/u)
})

it('keeps cross-project book copies separate and discovers unmounted books by durable write links', async () => {
  const f = await createLegacyProjectFixture()
  const db = new SqliteGenerationRepository(f.databasePath)
  try {
    const projects = new CreativeProjectService(db, { read: async () => f.data, transact: async () => { throw Error('Unexpected workspace write') } })
    await projects.commit('links', {}, [f.sharedBook, f.independentBook].map(id => ({ kind: 'link', id, projectId: f.b.projectId,
      expectedRevision: 0, value: { objectKind: 'storyboard_book', objectId: id, relation: 'owned', access: 'write' } })), {})
  } finally { await db.close() }
  const { books } = await preflightLegacyProjects(f)
  expect(books.find(book => book.id === f.sharedBook)).toMatchObject({ policy: 'copy-per-owner', projectIds: [f.a.projectId, f.b.projectId] })
  expect(books.find(book => book.id === f.independentBook)).toMatchObject({ policy: 'project', projectIds: [f.b.projectId], boardIds: [] })
})

it('flags conflicting or missing roots and candidates instead of using the active project', async () => {
  const f = await createLegacyProjectFixture()
  f.data.workspaceItems = f.data.workspaceItems.filter(item => item.id !== f.a.chat).map(item =>
    item.id === f.b.main.id && item.kind === 'canvas' ? { ...item, workflowOwnerId: f.a.main.id } : item)
  f.data.imageArtifacts.pop()
  f.data.tasks[0]!.origin = { kind: 'quick_generate', conversationId: f.b.chat }
  const report = await preflightLegacyProjects(f)
  expect(report.issues).toEqual(expect.arrayContaining([
    { id: 'image-a-1', reason: 'missing-image-candidate' }, { id: 'image-a', reason: 'missing-chat' },
    { id: 'old-video', reason: 'chat-owner-conflict' }, { id: f.a.chat, reason: 'missing-workspace-item' },
    { id: f.a.main.id, reason: 'ambiguous-workflow' }, { id: f.b.main.id, reason: 'ambiguous-workflow' },
  ]))
  expect(report.runs.map(run => run.destination.kind)).toEqual(['repair', 'repair'])
  expect(report.runs.every(run => run.action === 'review-owner')).toBe(true)
})

it('refuses uncheckpointed databases without recovering or deleting journals', async () => {
  const f = await createLegacyProjectFixture()
  await writeFile(`${f.databasePath}-wal`, 'synthetic-uncheckpointed')
  const before = await hashes(f.profile)
  await expect(preflightLegacyProjects(f)).rejects.toThrow('checkpointed')
  expect(await hashes(f.profile)).toEqual(before)
})

it('never automatically remaps frame, extension or unknown modes to ordinary references', () => {
  for (const mode of ['reference', 'edit']) expect(legacyVideoPolicy(mode)).toBe('revalidate-binding')
  expect(legacyVideoPolicy('text_only')).toBe('draft-only')
  for (const mode of ['first_frame', 'last_frame', 'first_last_frame']) expect(legacyVideoPolicy(mode)).toBe('preserve-frame-constraints')
  for (const mode of ['extend', 'avatar', 'lip_sync', 'motion_control', 'future', undefined]) expect(legacyVideoPolicy(mode)).toBe('read-only')
})

it('keeps unsent and bound queues distinct, even with the same legacy Chat owner', async () => {
  const f = await createLegacyProjectFixture()
  const old = f.data.tasks[0]!
  f.data.tasks = [{ ...old, status: 'queued' }, { ...old, id: 'bound', status: 'queued', providerTaskId: 'remote-only' }]
  const result = await preflightLegacyProjects(f)
  expect(result.videos.map(task => task.action)).toEqual(['do-not-submit', 'reconcile-original'])
  expect(JSON.stringify(result)).not.toContain('remote-only')
})
