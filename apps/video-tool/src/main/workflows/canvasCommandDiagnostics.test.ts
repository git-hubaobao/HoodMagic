import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { CANVAS_COMMAND_IPC_CHANNEL } from '../../shared/ipc/canvasCommands'
import { StructuredJsonlLogger } from '../observability/StructuredJsonlLogger'
import { CanvasCommandRejectedError } from './canvasCommandOutcome'
import { registerWorkflowIpc, type WorkflowIpcHandler } from './registerWorkflowIpc'
import { StaleWorkflowRevisionError } from './workflowRepository'

it('persists safe save outcomes and notification failures; diagnostic failures cannot change the result', async () => {
  const parent = resolve('..', '..', 'tmp', 'canvas-save-diagnostics')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(resolve(parent, 'logs-'))
  const logger = new StructuredJsonlLogger({
    directory,
    baseName: 'test',
    maxFileBytes: 100_000,
    maxTotalBytes: 200_000,
    maxFiles: 2,
    retentionDays: 1,
  })
  const handlers = new Map<string, WorkflowIpcHandler>()
  const initial = createPrimaryWorkflow('safe-diagnostic')
  const workflow = { ...initial, revision: initial.revision + 1 }
  const apply = vi.fn(async () => ({
    commandId: 'save-diagnostic',
    graphRevision: workflow.revision,
    workflow,
    changedNodeIds: [],
    changedEdgeIds: [],
    nodeIdentityAssignments: [],
    duplicate: false,
  }))
  const writeDiagnostic = vi.fn((record: Parameters<typeof logger.write>[0]) => logger.write(record))
  registerWorkflowIpc(
    {
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      },
    },
    {
      repository: {
        applyCanvasCommand: apply,
        getPrimaryWorkflow: async () => initial,
        saveWorkflow: async () => initial,
        listRuns: async () => [],
        selectRun: async () => initial,
      },
      runner: { runNode: vi.fn(), retryRun: vi.fn(), cancelRun: vi.fn() },
      getCanvasWorkflowOwner: async (id) => id,
      getLegacyPrimaryWorkflowOwner: async (id) => id,
      publish: () => {
        throw new Error('C:/private/original.png?token=secret')
      },
      writeDiagnostic,
    },
  )
  const invoke = () =>
    handlers.get(CANVAS_COMMAND_IPC_CHANNEL)!(null, {
      commandId: 'save-diagnostic',
      workflowId: initial.id,
      expectedGraphRevision: initial.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 1, y: 2 } } }],
    })
  await expect(invoke()).resolves.toMatchObject({ ok: true })
  apply.mockRejectedValueOnce(
    new CanvasCommandRejectedError(
      { code: 'canvas_persistence_failed', stage: 'persistence', retryable: true },
      Object.assign(new Error('C:/private/file'), { code: 'EACCES' }),
    ),
  )
  await expect(invoke()).resolves.toMatchObject({ rejected: { code: 'canvas_persistence_failed' } })
  apply.mockRejectedValueOnce(new StaleWorkflowRevisionError(initial.revision, workflow))
  await expect(invoke()).resolves.toHaveProperty('conflict')
  apply.mockRejectedValueOnce(new Error('Bearer provider-secret'))
  await expect(invoke()).resolves.toHaveProperty('unknown')
  await logger.flush()
  const text = (
    await Promise.all((await readdir(directory)).map((file) => readFile(resolve(directory, file), 'utf8')))
  ).join('')
  for (const outcome of ['applied', 'rejected', 'conflict', 'unknown', 'notification_failed'])
    expect(text).toContain(`canvas_command_${outcome}`)
  expect(text).toContain('EACCES')
  expect(text).toContain('"operationTypes":"move_nodes"')
  expect(text).toContain('"operationCount":1')
  expect(text).not.toMatch(/private|provider-secret|original.png|Bearer/)
  writeDiagnostic.mockRejectedValueOnce(new Error('logging storage failed'))
  await expect(invoke()).resolves.toMatchObject({ ok: true })
})
