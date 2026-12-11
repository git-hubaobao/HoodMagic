import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { WorkflowInstance } from '../../shared/ipc/workflowInstance'
import type { CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkflowInstanceRunner } from './WorkflowInstanceRunner'

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
const instance: WorkflowInstance = {
  workspaceItemId: 'instance', workflowId: 'instance-primary', instanceId: 'published-transfer', templateId: 'recipe',
  templateVersion: 1, outputNodeId: 'timeline', sequenceId: 'sequence',
}
const request = { workspaceItemId: instance.workspaceItemId, operationId: 'run-a', name: 'Opening film', expectedGraphRevision: 3, expectedSequenceRevision: 2 }

async function fixture(pinnedRender = false) {
  const owner = pinnedRender ? { ...instance, renderNodeId: 'render' } : instance
  const dataDirectory = await mkdtemp(join(tmpdir(), 'workflow-instance-runner-'))
  directories.push(dataDirectory)
  let document = { id: instance.workflowId, projectId: instance.workspaceItemId, revision: 3,
    nodes: [{ id: instance.outputNodeId, type: 'edit_sequence', data: { sequence: { id: instance.sequenceId, revision: 2 } } }],
  } as WorkflowDocument
  if (pinnedRender) {
    document.nodes.push({ id: 'render', type: 'local_media_recipe', position: { x: 0, y: 0 }, data: {
      name: 'Native preset', recipe: { kind: 'render_sequence', width: 640, height: 360, frameRate: { numerator: 24, denominator: 1 } },
    } })
    document.edges = [{ id: 'render-link', sourceNodeId: instance.outputNodeId, sourceHandle: 'sequence', targetNodeId: 'render', targetHandle: 'localMedia', order: 0 }]
  }
  const receipts = new Map<string, CanvasLocalMediaReceipt>()
  let allowed = true
  const authorize = async () => { if (!allowed) throw new Error('denied') }
  const start = vi.fn(async (input: CanvasLocalMediaRequest, actor: string, check: () => Promise<void>) => {
    await check()
    const directory = join(dataDirectory, 'workflow-instance-runs')
    const [file] = await readdir(directory)
    const stored = JSON.parse(await readFile(join(directory, file!), 'utf8'))
    expect(stored.entries.at(-1).run.render).toEqual(input)
    expect(actor).toBe('workflow-instance:human')
    const receipt = { workflowId: input.workflowId, operationId: input.operationId, nodeId: input.nodeId, sequenceRevision: 2, state: 'running' as const }
    receipts.set(input.operationId, receipt)
    return receipt
  })
  const get = vi.fn(async (input: { workflowId: string; operationId: string }, actor: string, check: () => Promise<void>) => {
    await check()
    expect(actor).toBe('workflow-instance:human')
    return receipts.get(input.operationId)
  })
  const resolveInstance = vi.fn(async (id: string) => id === instance.workspaceItemId ? owner : undefined)
  const makeRunner = () => new WorkflowInstanceRunner({ dataDirectory, resolveInstance, readWorkflow: async () => document,
    assertOwner: authorize, media: { start, get } })
  return { start, get, authorize, receipts, makeRunner, resolveInstance, revoke: () => { allowed = false },
    edit: () => { document = { ...document, revision: 4 } }, disconnect: () => { document = { ...document, revision: 4, edges: [] } } }
}

it('freezes the published identity and render spec before the only dispatch, then reads the original receipt cold', async () => {
  const f = await fixture()
  const runner = f.makeRunner()
  const [first, duplicate] = await Promise.all([runner.start(request, f.authorize), runner.start(request, f.authorize)])
  expect(first).toEqual(duplicate)
  expect(first).toMatchObject({ instance, name: request.name, state: 'running', render: {
    expectedGraphRevision: 3, nodeId: instance.outputNodeId,
    action: { kind: 'render_sequence', expectedSequenceRevision: 2, width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } },
  } })
  const finished = { ...first.receipt!, state: 'succeeded' as const }
  f.receipts.set(finished.operationId, finished)
  f.edit()
  const reopened = f.makeRunner()
  expect(await reopened.get(instance.workspaceItemId, f.authorize)).toMatchObject({ latestRun: { ...first, state: 'succeeded', receipt: finished } })
  expect(await reopened.getRun('another-canvas', first.operationId, f.authorize)).toBeUndefined()
  await expect(reopened.start({ ...request, name: 'different' }, f.authorize)).rejects.toThrow('workflow_instance_operation_conflict')
  await expect(reopened.start({ ...request, operationId: 'stale' }, f.authorize)).rejects.toThrow('graph_revision_conflict')
  expect(f.start).toHaveBeenCalledTimes(1)
})

it('keeps an interrupted intent observation-only after restart, even on duplicate and new start requests', async () => {
  const f = await fixture()
  f.start.mockRejectedValueOnce(new Error('acknowledgement lost'))
  const first = await f.makeRunner().start(request, f.authorize)
  expect(first.state).toBe('unknown')
  const reopened = f.makeRunner()
  expect(await reopened.get(instance.workspaceItemId, f.authorize)).toMatchObject({ latestRun: first })
  expect(await reopened.start(request, f.authorize)).toEqual(first)
  await expect(reopened.start({ ...request, operationId: 'retry' }, f.authorize)).rejects.toThrow('workflow_instance_receipt_pending')
  expect(f.get).toHaveBeenLastCalledWith({ workflowId: instance.workflowId, operationId: first.render.operationId }, 'workflow-instance:human', expect.any(Function))
  expect(f.start).toHaveBeenCalledTimes(1)
  f.revoke()
  await expect(reopened.get(instance.workspaceItemId, f.authorize)).rejects.toThrow('denied')
})

it('records known pre-admission rejection and permits a later explicit run', async () => {
  const f = await fixture()
  f.start.mockRejectedValueOnce(new Error('local_media_busy'))
  const runner = f.makeRunner()
  const rejected = await runner.start(request, f.authorize)
  expect(rejected).toMatchObject({ state: 'failed', errorCode: 'local_media_busy' })
  expect(await runner.start(request, f.authorize)).toEqual(rejected)
  expect(await runner.start({ ...request, operationId: 'later' }, f.authorize)).toMatchObject({ state: 'running' })
  expect(f.start).toHaveBeenCalledTimes(2)
})


it('freezes the explicitly saved native render recipe and never falls back after its link is removed', async () => {
  const f = await fixture(true)
  const run = await f.makeRunner().start(request, f.authorize)
  expect(run.render.action).toEqual({ kind: 'render_sequence', expectedSequenceRevision: 2, width: 640, height: 360, frameRate: { numerator: 24, denominator: 1 } })
  f.receipts.set(run.render.operationId, { ...run.receipt!, state: 'succeeded' })
  f.disconnect()
  const cold = f.makeRunner()
  expect(await cold.get(instance.workspaceItemId, f.authorize)).toMatchObject({ outputAvailable: false, latestRun: { state: 'succeeded', render: run.render } })
  await expect(cold.start({ ...request, expectedGraphRevision: 4, operationId: 'fresh' }, f.authorize)).rejects.toThrow('workflow_instance_render_unavailable')
  expect(f.start).toHaveBeenCalledTimes(1)
})
