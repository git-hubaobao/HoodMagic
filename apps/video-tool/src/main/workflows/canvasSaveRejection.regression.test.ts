import type { CanvasCommandEnvelope, WorkflowDocument } from '@hoodmagic/video-core'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { WorkflowRepository } from './workflowRepository'
import { CanvasCommandRejectedError } from './canvasCommandOutcome'
import { CanvasCommandClient } from '../../renderer/src/features/canvas/application/CanvasCommandClient'
import { WorkflowAutosaveQueue } from '../../renderer/src/workflow/canvasLegacyAutosave'
import * as atomic from '../persistence/atomicJson'

async function fixture() {
  const parent = resolve('..', '..', 'tmp', 'canvas-save-regression')
  await mkdir(parent, { recursive: true })
  const dataDirectory = await mkdtemp(resolve(parent, 'case-'))
  const repository = new WorkflowRepository({ dataDirectory })
  const initial = await repository.getPrimaryWorkflow('regression-canvas')
  const requests: CanvasCommandEnvelope[] = []
  let sequence = 0
  const api = {
    applyCanvasCommand: async (command: CanvasCommandEnvelope) => {
      requests.push(structuredClone(command))
      try {
        return { ok: true as const, result: await repository.applyCanvasCommand(command) }
      } catch (error) {
        if (error instanceof CanvasCommandRejectedError) return { ok: false as const, rejected: error.rejection }
        throw error
      }
    },
  }
  const client = new CanvasCommandClient(api, initial, () => `regression-${++sequence}`)
  return { repository, initial, requests, api, client, dataDirectory }
}
function move(initial: WorkflowDocument, x: number): WorkflowDocument {
  const next = structuredClone(initial)
  next.nodes[0]!.position.x = x
  return next
}

it('a definite Main rejection releases the old command so a corrected graph saves', async () => {
  const { initial, client, requests, repository } = await fixture()
  await expect(client.save(move(initial, Number.NaN), initial.revision)).rejects.toThrow()
  await expect(client.save(move(initial, 42), initial.revision)).resolves.toMatchObject({
    revision: initial.revision + 1,
  })
  expect(requests[1]).not.toEqual(requests[0])
  expect((await repository.getPrimaryWorkflow('regression-canvas')).nodes[0]!.position.x).toBe(42)
})

it('undo after definite rejection returns to the acknowledged graph without replaying the bad request', async () => {
  const { initial, client, requests } = await fixture()
  await expect(client.save(move(initial, Number.NaN), initial.revision)).rejects.toThrow()
  await expect(client.save(initial, initial.revision)).resolves.toEqual(initial)
  expect(requests).toHaveLength(1)
  expect(client.exportPendingCommand()).toBeUndefined()
})

it('edits made during a rejected save are drained from the confirmed baseline and do not get replaced by the failed graph', async () => {
  const { initial, api, client, repository } = await fixture()
  let release!: () => void
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate
  })
  const original = api.applyCanvasCommand
  let first = true
  api.applyCanvasCommand = async (command) => {
    if (first) {
      first = false
      await gate
    }
    return original(command)
  }
  const queue = new WorkflowAutosaveQueue(initial, client.saveAcknowledgement)
  queue.enqueue(move(initial, Number.NaN))
  queue.enqueue(move(initial, 73))
  release()
  await expect(queue.flush()).resolves.toMatchObject({ revision: initial.revision + 1 })
  expect((await repository.getPrimaryWorkflow('regression-canvas')).nodes[0]!.position.x).toBe(73)
})

it('a committed add-node request with lost reply survives client restart using the same immutable identity and allocations', async () => {
  const { initial, api, dataDirectory } = await fixture()
  const draft = structuredClone(initial)
  draft.nodes.push({ ...structuredClone(initial.nodes[0]!), id: 'draft-extra', position: { x: 0, y: 0 } })
  let lose = true
  const bridge = {
    applyCanvasCommand: async (command: CanvasCommandEnvelope) => {
      const reply = await api.applyCanvasCommand(command)
      if (lose) {
        lose = false
        throw new Error('reply lost')
      }
      return reply
    },
  }
  const client = new CanvasCommandClient(bridge, initial, () => 'lost-reply-command')
  await expect(client.save(draft, initial.revision)).rejects.toThrow('reply lost')
  const pending = client.exportPendingCommand()!
  const restored = new CanvasCommandClient(bridge, initial, () => 'must-not-be-used')
  restored.restorePendingCommand(pending)
  const acknowledgement = await restored.saveAcknowledgement(draft, initial.revision)
  expect(acknowledgement.nodeIdentityAssignments).toHaveLength(1)
  expect(acknowledgement.workflow.revision).toBe(initial.revision + 1)
  expect(acknowledgement.workflow.nodes).toHaveLength(initial.nodes.length + 1)
  await expect(new WorkflowRepository({ dataDirectory }).getWorkflow(initial.id)).resolves.toMatchObject({
    revision: initial.revision + 1,
  })
  expect(restored.exportPendingCommand()).toBeUndefined()
})

it('rejects a different payload with an already committed command id and retains the original graph', async () => {
  const { initial, repository } = await fixture()
  const command: CanvasCommandEnvelope = {
    commandId: 'identity-collision',
    workflowId: initial.id,
    expectedGraphRevision: initial.revision,
    operations: [{ type: 'move_nodes', positions: { [initial.nodes[0]!.id]: { x: 14, y: 0 } } }],
  }
  await repository.applyCanvasCommand(command)
  await expect(
    repository.applyCanvasCommand({
      ...command,
      operations: [{ type: 'move_nodes', positions: { [initial.nodes[0]!.id]: { x: 28, y: 0 } } }],
    }),
  ).rejects.toMatchObject({ rejection: { code: 'canvas_command_identity_conflict' } })
  expect((await repository.getWorkflow(initial.id)).nodes[0]!.position.x).toBe(14)
})

it('temporary atomic-write failure rejects without changing revision; an explicit retry gets a fresh command and saves', async () => {
  const { initial, client, repository, requests } = await fixture()
  const write = vi.spyOn(atomic, 'atomicWriteJson').mockRejectedValueOnce(new Error('injected write failure'))
  try {
    await expect(client.save(move(initial, 88), initial.revision)).rejects.toMatchObject({
      rejection: { code: 'canvas_persistence_failed', retryable: true },
    })
    expect((await repository.getWorkflow(initial.id)).revision).toBe(initial.revision)
    await expect(client.save(move(initial, 88), initial.revision)).resolves.toMatchObject({
      revision: initial.revision + 1,
    })
    expect(requests[0]!.commandId).not.toBe(requests[1]!.commandId)
  } finally {
    write.mockRestore()
  }
})

it('an evicted receipt cannot be replayed as a new commit because its original revision is stale', async () => {
  const { initial, repository } = await fixture()
  const command: CanvasCommandEnvelope = {
    commandId: 'evicted-command',
    workflowId: initial.id,
    expectedGraphRevision: initial.revision,
    operations: [{ type: 'move_nodes', positions: { [initial.nodes[0]!.id]: { x: 1, y: 0 } } }],
  }
  let saved = await repository.applyCanvasCommand(command)
  for (let index = 0; index < 256; index += 1) {
    saved = await repository.applyCanvasCommand({
      ...command,
      commandId: `following-${index}`,
      expectedGraphRevision: saved.graphRevision,
    })
  }
  expect(saved.workflow.appliedCanvasCommands?.find((item) => item.commandId === command.commandId)).toBeUndefined()
  await expect(repository.applyCanvasCommand(command)).rejects.toMatchObject({ name: 'StaleWorkflowRevisionError' })
  expect((await repository.getWorkflow(initial.id)).revision).toBe(saved.graphRevision)
})

it('malformed receipts stay unknown and retain the exact pending command', async () => {
  const { initial } = await fixture()
  const client = new CanvasCommandClient(
    { applyCanvasCommand: async () => ({ ok: false, rejected: {} }) as never },
    initial,
    () => 'corrupt-reply',
  )
  const draft = move(initial, 15)
  await expect(client.save(draft, initial.revision)).rejects.toMatchObject({ name: 'CanvasCommandOutcomeUnknownError' })
  const original = client.exportPendingCommand()
  await expect(client.save(move(initial, 27), initial.revision)).rejects.toMatchObject({
    name: 'CanvasCommandOutcomeUnknownError',
  })
  expect(client.exportPendingCommand()).toEqual(original)
})

it('restored unknown commands are settled even when the current draft was undone to the baseline', async () => {
  const { initial, api, repository } = await fixture()
  let lose = true
  const bridge = {
    applyCanvasCommand: async (command: CanvasCommandEnvelope) => {
      const result = await api.applyCanvasCommand(command)
      if (lose) {
        lose = false
        throw new Error('lost')
      }
      return result
    },
  }
  let sequence = 0
  const old = new CanvasCommandClient(bridge, initial, () => 'pending-before-undo')
  await expect(old.save(move(initial, 91), initial.revision)).rejects.toThrow('lost')
  const restored = new CanvasCommandClient(bridge, initial, () => `after-undo-${++sequence}`)
  restored.restorePendingCommand(old.exportPendingCommand())
  const queue = new WorkflowAutosaveQueue(initial, restored.saveAcknowledgement, {
    hasPendingCommand: () => Boolean(restored.exportPendingCommand()),
  })
  const saved = await queue.flush(initial)
  expect(saved.revision).toBe(initial.revision + 2)
  expect((await repository.getWorkflow(initial.id)).nodes[0]!.position).toEqual(initial.nodes[0]!.position)
  expect(restored.exportPendingCommand()).toBeUndefined()
})
