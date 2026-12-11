import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import { WorkflowRepository } from '../../../../../main/workflows/workflowRepository'
import { CanvasCommandClient, CanvasGraphRevisionConflictError } from './CanvasCommandClient'

it('keeps local later edits and advanced authority separate when a lost reply is recovered from an older duplicate receipt', async () => {
  const parent = resolve('../../tmp/canvas-retry-advanced-authority')
  await mkdir(parent, { recursive: true })
  const repository = new WorkflowRepository({ dataDirectory: await mkdtemp(resolve(parent, 'case-')) })
  const initial = await repository.getPrimaryWorkflow('advanced-authority')
  const first = structuredClone(initial)
  first.nodes[0]!.position.x = 10
  const requests: CanvasCommandEnvelope[] = []
  let dropReply = true, sequence = 0
  const client = new CanvasCommandClient({ applyCanvasCommand: async (command) => {
    requests.push(structuredClone(command))
    const result = await repository.applyCanvasCommand(command)
    if (dropReply) { dropReply = false; throw new Error('Isolated lost reply after durable commit') }
    return { ok: true, result }
  } }, initial, () => `owner-${++sequence}`)
  await expect(client.save(first, initial.revision)).rejects.toThrow('lost reply')
  const savedFirst = await repository.getPrimaryWorkflow(initial.projectId)
  const other = new CanvasCommandClient({ applyCanvasCommand: async (command) => ({ ok: true, result: await repository.applyCanvasCommand(command) }) }, savedFirst, () => 'other-client')
  const remote = structuredClone(savedFirst)
  remote.nodes[0]!.position.y = 80
  const authoritative = await other.save(remote, savedFirst.revision)
  const local = structuredClone(first)
  local.nodes[0]!.position.x = 30
  const preservedLocal = structuredClone(local)
  let conflict: unknown
  try { await client.save(local, initial.revision) } catch (error) { conflict = error }
  expect(conflict).toBeInstanceOf(CanvasGraphRevisionConflictError)
  expect((conflict as CanvasGraphRevisionConflictError).latestWorkflow).toEqual(authoritative)
  expect(local).toEqual(preservedLocal)
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(client.exportPendingCommand()).toBeUndefined()
  const stored = await repository.getPrimaryWorkflow(initial.projectId)
  expect(stored).toEqual(authoritative)
  expect(stored.nodes[0]!.position).toEqual({ ...initial.nodes[0]!.position, x: 10, y: 80 })
})
