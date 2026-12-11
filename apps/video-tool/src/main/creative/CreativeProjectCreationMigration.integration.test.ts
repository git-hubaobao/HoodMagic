import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'

const repositories = new Set<SqliteGenerationRepository>()
const evidence: Record<string, unknown>[] = []
afterEach(async () => {
  for (const repository of repositories) await repository.close()
  repositories.clear()
})
afterAll(async () => {
  const output = path.resolve('../../output/creative-harness')
  await mkdir(output, { recursive: true })
  await writeFile(path.join(output, 'project-creation-migration-proof.json'), JSON.stringify({
    status: evidence.length === 2 ? 'Passed' : 'Failed',
    evidenceClass: 'Production CreativeProjectService, actual SQLite worker/migrations, atomic V2-to-current workspace JSON and native WorkflowRepository/Chat text histories. No Electron, runtime, model or provider request.',
    paidRequests: 0,
    cases: evidence,
  }, null, 2))
})
async function directory() {
  const parent = path.resolve('../../tmp/creative-runtime/project-creation-migration')
  await mkdir(parent, { recursive: true })
  return mkdtemp(path.join(parent, 'profile-'))
}
function open(root: string) {
  const repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  repositories.add(repository)
  const data = new VideoToolDataStore(path.join(root, 'data.json'))
  return { repository, data, projects: new CreativeProjectService(repository, data) }
}
async function close(repository: SqliteGenerationRepository) {
  await repository.close()
  repositories.delete(repository)
}

describe('P02 and P05 native project creation and legacy startup', () => {
  it('atomically replays concurrent parent creation into one parent, Harness workspace and default primary session across a real reopen', async () => {
    const root = await directory(), current = open(root)
    // Complete normal first-open normalization before measuring project writes.
    // A newly created default document gains optional current collections on read.
    await current.data.read()
    const before = await current.data.read()
    expect((await current.projects.snapshot()).projects).toHaveLength(0)
    const input = { operationId: 'same-parent-create', title: 'One native parent', creationMode: 'mixed' as const }
    const receipts = await Promise.all(Array.from({ length: 5 }, () => current.projects.createProject(input)))
    for (const receipt of receipts) expect(receipt).toEqual(receipts[0])
    const created = receipts[0] as { projectId: string; workspaceId: string; sessionId: string }
    expect(new Set(Object.values(created)).size).toBe(3)
    expect(await current.projects.list('project')).toHaveLength(1)
    expect(await current.projects.list('workspace', created.projectId)).toHaveLength(1)
    expect(await current.projects.list('session', created.projectId)).toHaveLength(1)
    expect((await current.projects.session(created.sessionId)).value).toMatchObject({
      role: 'primary', workspaceId: created.workspaceId, messages: [], draft: '',
    })
    expect((await current.projects.snapshot()).events.filter(event => event.type === 'project_created')).toHaveLength(1)
    expect(await current.data.read()).toEqual(before)
    await close(current.repository)

    const recovered = open(root)
    expect(await recovered.projects.createProject(input)).toEqual(created)
    expect(await recovered.projects.list('project')).toHaveLength(1)
    expect(await recovered.projects.list('workspace')).toHaveLength(1)
    expect(await recovered.projects.list('session')).toHaveLength(1)
    await expect(recovered.projects.createProject({ ...input, title: 'Changed duplicate body' })).rejects.toThrow('different input')
    expect((await recovered.projects.snapshot()).events.filter(event => event.type === 'project_created')).toHaveLength(1)
    expect(await recovered.data.read()).toEqual(before)
    evidence.push({ id: 'P02', status: 'Passed', concurrentSubmissions: 5, created, parents: 1, workspaces: 1, primarySessions: 1, createdEvents: 1, replayAfterDatabaseReopen: true, changedFingerprintRejected: true, nativeWorkspaceJsonUnchanged: true })
  })

  it('migrates real V2 workspace JSON and starts the creative service without reinterpreting legacy folders, workflow owners, content or history as parent projects', async () => {
    const root = await directory(), timestamp = '2026-07-15T09:00:00.000Z'
    const legacy = {
      version: 2,
      settings: createDefaultLegacyVideoToolSettings(),
      folders: [{ id: 'folder-v2', name: 'Legacy independent group', createdAt: timestamp, updatedAt: timestamp, sortOrder: 0 }],
      workspaceItems: [
        { id: 'canvas-v2', kind: 'canvas', title: 'Saved legacy Canvas', folderId: 'folder-v2', workflowOwnerId: 'legacy-canvas-owner', createdAt: timestamp, updatedAt: timestamp, sortOrder: 0 },
        { id: 'chat-v2', kind: 'chat', title: 'Saved legacy Chat', folderId: 'folder-v2', createdAt: timestamp, updatedAt: timestamp, sortOrder: 1, taskIds: [] },
      ],
      activeWorkspaceItem: { id: 'chat-v2', kind: 'chat' }, tasks: [],
      assetCache: { groups: [], items: [], updatedAt: timestamp }, pendingProjectCleanups: [],
    }
    await writeFile(path.join(root, 'data.json'), JSON.stringify(legacy, null, 2))
    const current = open(root), migrated = await current.data.read()
    expect(migrated.version).toBe(4)
    expect(migrated.folders).toEqual(legacy.folders)
    expect(migrated.workspaceItems.map(item => ({ id: item.id, kind: item.kind, folderId: item.folderId, title: item.title, sortOrder: item.sortOrder })))
      .toEqual(legacy.workspaceItems.map(item => ({ id: item.id, kind: item.kind, folderId: item.folderId, title: item.title, sortOrder: item.sortOrder })))
    const workflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => current.data.assertExistingWorkflowOwner(id) })
    const saved = await workflows.getPrimaryWorkflow('legacy-canvas-owner', (owner, createdAt) => ({
      ...createCanvasPrimaryWorkflow(owner, createdAt),
      nodes: [{ id: 'legacy-text', type: 'text_generation', position: { x: 42, y: 71 }, data: { label: 'Saved legacy source', prompt: 'Original brief', documentText: 'Saved editable Canvas body', generationPrompt: '', includeDocumentContext: true, providerId: '', model: '', temperature: 0.4, maxTokens: 1000 } }],
    }))
    expect(saved.projectId).toBe('legacy-canvas-owner')
    expect(migrated.workspaceItems.find(item=>item.id==='canvas-v2')).toMatchObject({workflowOwnerId:'legacy-canvas-owner'})
    const first = await current.repository.workbench({ type: 'chatTextWrite', input: { operationId: 'legacy-message-one', workspaceItemId: 'chat-v2', messageId: 'legacy-message', expectedRevision: 0, role: 'assistant', text: 'Saved generated history' } })
    await current.repository.workbench({ type: 'chatTextWrite', input: { operationId: 'legacy-message-two', workspaceItemId: 'chat-v2', messageId: first.id, expectedRevision: first.revision, role: 'assistant', text: 'Saved human revision' } })
    const history = await current.repository.workbench({ type: 'chatTextMessages', input: { workspaceItemId: 'chat-v2' } })
    const versions = await current.repository.workbench({ type: 'chatTextVersions', input: { workspaceItemId: 'chat-v2', messageId: first.id } })
    const beforeStartup = await current.data.read()
    await close(current.repository)

    const recovered = open(root)
    await recovered.projects.recoverPreparedTasks()
    await recovered.projects.synchronizeDeletedTasks()
    const snapshot = await recovered.projects.snapshot()
    expect(snapshot.projects).toHaveLength(0)
    expect(snapshot.sessions).toHaveLength(0)
    expect(snapshot.tasks).toHaveLength(0)
    expect(await recovered.projects.list('workspace')).toHaveLength(0)
    expect(await recovered.data.read()).toEqual(beforeStartup)
    const reopenedWorkflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => recovered.data.assertExistingWorkflowOwner(id) })
    expect(await reopenedWorkflows.getWorkflow(saved.id)).toEqual(saved)
    expect(await recovered.repository.workbench({ type: 'chatTextMessages', input: { workspaceItemId: 'chat-v2' } })).toEqual(history)
    expect(await recovered.repository.workbench({ type: 'chatTextVersions', input: { workspaceItemId: 'chat-v2', messageId: first.id } })).toEqual(versions)
    evidence.push({ id: 'P05', status: 'Passed', migration: 'V2-to-V4', oldFolderId: 'folder-v2', nativeWorkspaceIds: ['canvas-v2', 'chat-v2'], workflowId: saved.id, workflowProjectId: saved.projectId, messageId: first.id, parentsAfterStartup: 0, harnessWorkspacesAfterStartup: 0, primarySessionsAfterStartup: 0, membershipsAfterStartup: 0, legacyJsonAndCanvasUnchanged: true, nativeChatHistoryAndVersionsUnchanged: true })
  })
})
