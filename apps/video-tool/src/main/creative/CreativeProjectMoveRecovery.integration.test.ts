import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createVideoFolder, createWorkspaceItem } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

describe('P06 production project membership and restart', () => {
  it('guards a distinct legacy graph alias during move and refuses ambiguous reverse ownership without rewriting tasks', async () => {
    const tmp = resolve('../../tmp/creative-runtime/project-move'); await mkdir(tmp, { recursive: true })
    const root = await mkdtemp(join(tmp, 'legacy-')), store = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => store.close())
    const data = new VideoToolDataStore(join(root, 'data.json')), projects = new CreativeProjectService(store, data)
    await data.transact(current => { const created = createWorkspaceItem(current, { kind: 'canvas', title: 'Legacy task' }, { id: 'legacy-task', createdAt: '2026-11-07T00:00:00.000Z' }); return { ...created.data, workspaceItems: created.data.workspaceItems.map(item => item.kind === 'canvas' ? { ...item, workflowOwnerId: 'legacy-owner' } : item) } })
    const original = await data.read(), parent = await projects.createProject({ operationId: 'legacy-parent', title: 'Parent', creationMode: 'mixed' }) as { projectId: string }
    expect(await projects.canvasWorkflowOwnerId('legacy-task')).toBe('legacy-owner')
    expect(await projects.canvasWorkspaceItemId('legacy-owner')).toBe('legacy-task')
    const workflowId = createPrimaryWorkflow('legacy-owner').id
    await projects.commit('legacy-lease', {}, [{ kind: 'lease', id: 'legacy-lease', projectId: parent.projectId, expectedRevision: 0, value: { targetId: workflowId, active: true } }], null)
    await expect(projects.moveTask({ operationId: 'legacy-blocked-move', workspaceItemId: 'legacy-task', projectId: parent.projectId, expectedRevision: 0 })).rejects.toThrow('manual takeover')
    expect(await projects.list('task')).toEqual([])
    expect((await data.read()).workspaceItems).toEqual(original.workspaceItems)
    await data.transact(current => ({ ...current, workspaceItems: [...current.workspaceItems, { ...current.workspaceItems[0]!, id: 'ambiguous-other-task' }] }))
    await expect(projects.canvasWorkspaceItemId('legacy-owner')).rejects.toThrow('ambiguous')
    await expect(projects.canvasWorkflowOwnerId('legacy-task')).rejects.toThrow('ambiguous')
    await expect(projects.moveTask({ operationId: 'ambiguous-blocked', workspaceItemId: 'legacy-task', projectId: parent.projectId, expectedRevision: 0 })).rejects.toThrow('ambiguous')
  })
  it('joins, moves and detaches the same native identities with active guards, stable order and exact receipts across a real SQLite/JSON reopen', async () => {
    const tmp = resolve('../../tmp/creative-runtime/project-move'); await mkdir(tmp, { recursive: true })
    const root = await mkdtemp(join(tmp, 'profile-')), databasePath = join(root, 'generation.sqlite'), dataPath = join(root, 'data.json')
    let database = new SqliteGenerationRepository(databasePath); cleanup.push(() => database.close())
    let data = new VideoToolDataStore(dataPath), active = new Set<string>()
    let projects = new CreativeProjectService(database, data, async id => active.has(id))
    await data.transact(current => {
      const folder = createVideoFolder(current, 'Legacy group')
      const first = createWorkspaceItem(folder.data, { kind: 'canvas', title: 'Original Canvas', folderId: folder.folder.id })
      const second = createWorkspaceItem(first.data, { kind: 'chat', title: 'Original Chat', folderId: folder.folder.id })
      return { ...second.data, workspaceItems: second.data.workspaceItems.map((item, index) => ({ ...item, sortOrder: 100 + index * 10 })) }
    })
    const original = await data.read(), items = original.workspaceItems, first = items[0]!, second = items[1]!
    const one = await projects.createProject({ operationId: 'move-parent-one', title: 'Project one', creationMode: 'mixed' }) as { projectId: string }
    const two = await projects.createProject({ operationId: 'move-parent-two', title: 'Project two', creationMode: 'mixed' }) as { projectId: string }
    const secondProject = await projects.requireProject(two.projectId)
    await projects.updateProject({ operationId: 'move-parent-order', projectId: two.projectId, expectedRevision: secondProject.revision, sortOrder: 0 })
    const joinFirst = { operationId: 'join-first', workspaceItemId: first.id, projectId: one.projectId, expectedRevision: 0 }
    const joined = await projects.moveTask(joinFirst)
    await projects.moveTask({ operationId: 'join-second', workspaceItemId: second.id, projectId: one.projectId, expectedRevision: 0 })
    const membership = (await projects.list('task')).find(task => task.value.workspaceItemId === first.id)!
    active.add(first.id)
    await expect(projects.moveTask({ operationId: 'reject-active-move', workspaceItemId: first.id, projectId: two.projectId, expectedRevision: membership.revision })).rejects.toThrow('active generation')
    active.delete(first.id)
    await projects.commit('takeover-first', {}, [{ kind: 'lease', id: 'lease-first', projectId: one.projectId, expectedRevision: 0, value: { targetId: first.id, active: true } }], null)
    await expect(projects.moveTask({ operationId: 'reject-taken-over-detach', workspaceItemId: first.id, expectedRevision: membership.revision })).rejects.toThrow('manual takeover')
    await projects.commit('release-first', {}, [{ kind: 'lease', id: 'lease-first', projectId: one.projectId, expectedRevision: 1, value: { targetId: first.id, active: false } }], null)
    const moveRequest = { operationId: 'move-first', workspaceItemId: first.id, projectId: two.projectId, expectedRevision: membership.revision }, moved = await projects.moveTask(moveRequest)
    const afterMove = (await projects.list('task')).find(task => task.value.workspaceItemId === first.id)!
    const detachRequest = { operationId: 'detach-first', workspaceItemId: first.id, expectedRevision: afterMove.revision }, detached = await projects.moveTask(detachRequest)
    expect(detached).toMatchObject({ projectId: null })
    const beforeReopen = await projects.snapshot(), nativeBefore = await data.read()
    expect(nativeBefore.workspaceItems).toEqual(items); expect(nativeBefore.folders).toEqual(original.folders)
    expect(beforeReopen.tasks.filter(task => task.value.workspaceItemId === first.id)).toHaveLength(1)
    expect(beforeReopen.tasks.find(task => task.value.workspaceItemId === first.id)!.projectId).toBeUndefined()
    expect(beforeReopen.tasks.map(task => task.value.workspaceItemId)).toEqual(items.map(item => item.id))
    expect(beforeReopen.projects[0]!.id).toBe(two.projectId)
    await database.close()
    database = new SqliteGenerationRepository(databasePath); data = new VideoToolDataStore(dataPath); active = new Set<string>()
    projects = new CreativeProjectService(database, data, async id => active.has(id))
    expect(await projects.snapshot()).toEqual(beforeReopen)
    expect(await projects.moveTask(joinFirst)).toEqual(joined)
    expect(await projects.moveTask(moveRequest)).toEqual(moved)
    expect(await projects.moveTask(detachRequest)).toEqual(detached)
    expect(await projects.snapshot()).toEqual(beforeReopen)
    expect((await data.read()).workspaceItems).toEqual(items)
    await expect(projects.assertTask(one.projectId, first.id)).rejects.toThrow('outside')
    await expect(projects.assertTask(two.projectId, first.id)).rejects.toThrow('outside')
    await projects.assertTask(one.projectId, second.id)
    const output = resolve('../../output/creative-harness'); await mkdir(output, { recursive: true })
    await writeFile(join(output, 'project-move-recovery-proof.json'), JSON.stringify({ status: 'Passed',
      evidenceClass: 'Production CreativeProjectService + native workspace JSON + actual generation SQLite close/reopen. No Electron or runtime/model.',
      workspaceItemIds: items.map(item => item.id), originalFolderIds: original.folders.map(folder => folder.id), projectIds: [one.projectId, two.projectId],
      membershipIdentity: membership.id, membershipCount: beforeReopen.tasks.filter(task => task.value.workspaceItemId === first.id).length,
      originalTaskOrder: items.map(item => item.id), restoredTaskOrder: (await projects.snapshot()).tasks.map(task => task.value.workspaceItemId),
      originalProjectOrder: beforeReopen.projects.map(project => project.id), restoredProjectOrder: (await projects.snapshot()).projects.map(project => project.id),
      activeMoveRejected: true, manualDetachRejected: true, detachedProjectId: null, originalNativeObjectsUnchanged: true,
      replayedReceiptIds: [joinFirst.operationId, moveRequest.operationId, detachRequest.operationId], noReparentingFromOldReceiptReplay: true,
    }, null, 2))
  })
})
