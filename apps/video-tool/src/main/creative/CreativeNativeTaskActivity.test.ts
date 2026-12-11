import { afterEach, describe, expect, it } from 'vitest'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import type { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { createCreativeNativeTaskActivity } from './CreativeNativeTaskActivity'

const closes: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of closes.splice(0).reverse()) await close() })

describe('Main native task activity for legacy membership/deletion preflight', () => {
  it('resolves a real active ownerless SQLite run through its original workflow owner and prevents a membership move', async () => {
    const f = await templateServiceTestFixture(); closes.push(f.close)
    const createdAt = '2026-11-07T00:00:00.000Z'
    await f.data.transact(data => ({ ...data, workspaceItems: [...data.workspaceItems,
      { id: 'old-task', kind: 'canvas', workflowOwnerId: 'old-owner', title: 'Legacy Canvas', sortOrder: 100, createdAt, updatedAt: createdAt },
      { id: 'other-task', kind: 'canvas', workflowOwnerId: 'other-owner', title: 'Other Canvas', sortOrder: 101, createdAt, updatedAt: createdAt },
    ] }))
    const workflow = await f.repository.getPrimaryWorkflow('old-owner')
    const database = f.database as SqliteGenerationRepository
    const command = { type: 'start_generation' as const, commandId: 'ownerless-command', workflowId: workflow.id, nodeId: 'legacy-node', mediaKind: 'text' as const, submittedBy: 'user' as const, expectedNodeRevision: 0, inputSnapshot: {}, configurationSnapshot: {} }
    const run = createAcceptedGenerationRun(command, 1, { clock: { now: () => createdAt }, ids: { nextId: () => 'ownerless-run' } })
    await database.transact(workflow.id, async unit => { await unit.claimCommand({ commandId: command.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: createdAt }); await unit.insertRun(run) })
    const activity = createCreativeNativeTaskActivity({ readData: () => f.data.read(), listActiveRunReferences: () => database.listActiveRunReferences(), getRun: async id => database.transact(workflow.id, unit => unit.getRun(id)), getWorkflow: id => f.repository.getWorkflow(id) })
    expect(run.owner).toBeUndefined()
    expect(await activity('old-task')).toBe(true)
    expect(await activity('other-task')).toBe(false)
    const projects = new CreativeProjectService(f.store, f.data, activity), parent = await projects.createProject({ operationId: 'activity-parent', title: 'Parent', creationMode: 'mixed' }) as { projectId: string }
    const before = (await f.data.read()).workspaceItems
    await expect(projects.moveTask({ operationId: 'active-legacy-move', workspaceItemId: 'old-task', projectId: parent.projectId, expectedRevision: 0 })).rejects.toThrow('active generation')
    expect(await projects.list('task')).toEqual([])
    expect((await f.data.read()).workspaceItems).toEqual(before)
  })
  it('does not treat a failed workflow read as permission to move or delete an active legacy Canvas', async () => {
    const f = await templateServiceTestFixture(); closes.push(f.close)
    const workflow = createPrimaryWorkflow('missing-owner')
    await f.data.transact(data => ({ ...data, workspaceItems: [{ id: 'missing-task', kind: 'canvas', workflowOwnerId: workflow.projectId, title: 'Unreadable graph', sortOrder: 0, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt }] }))
    const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'missing-graph', workflowId: workflow.id, nodeId: 'node', mediaKind: 'text', submittedBy: 'user', expectedNodeRevision: 0, inputSnapshot: {}, configurationSnapshot: {} }, 1, { clock: { now: () => workflow.createdAt }, ids: { nextId: () => 'missing-graph-run' } })
    const activity = createCreativeNativeTaskActivity({ readData: () => f.data.read(), listActiveRunReferences: async () => [{ runId: run.id }], getRun: async () => run, getWorkflow: async () => { throw new Error('Native workflow unreadable') } })
    await expect(activity('missing-task')).rejects.toThrow('unreadable')
  })
})
