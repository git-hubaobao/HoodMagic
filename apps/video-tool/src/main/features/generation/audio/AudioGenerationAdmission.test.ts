import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import {
  GenerationApplicationService,
  type GenerationApplicationServiceDependencies,
  GenerationQueryService,
  type MediaKind,
  type StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { expect, it, vi } from 'vitest'
import { JsonGenerationStore } from '../JsonGenerationStore'

const setup = async () => {
  const root = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'audio-admission-'))
  const store = new JsonGenerationStore(directory)
  let id = 0
  const now = () => '2026-09-21T00:00:00.000Z'
  const dependencies: GenerationApplicationServiceDependencies = {
    unitOfWork: store,
    runDirectory: store,
    scheduler: { schedule: vi.fn(async () => undefined) },
    nodeRevisionGuard: { withValidatedNodeRevision: (command, operation) => operation(command) },
    preSubmitValidator: { validate: async () => ({ ok: true }) },
    executors: {},
    clock: { now },
    ids: { nextId: (scope) => `${scope}-${++id}` },
    cancellationFor: () => ({ aborted: false, throwIfAborted() {} }),
    toRunError: () => ({ code: 'unexpected', message: 'unexpected', retryable: false }),
  }
  return {
    store,
    now,
    service: new GenerationApplicationService(dependencies),
    queries: new GenerationQueryService(dependencies),
  }
}
const command = (commandId: string, mediaKind: MediaKind = 'audio', nodeId = 'node-1'): StartGenerationCommand => ({
  type: 'start_generation',
  commandId,
  workflowId: 'workflow-1',
  nodeId,
  mediaKind,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 1,
})

it('atomically admits one audio command for a node while allowing exact command replay', async () => {
  const f = await setup()
  const results = await Promise.allSettled([
    f.service.startPrevalidated(command('first')),
    f.service.startPrevalidated(command('second')),
  ])
  const accepted = results.filter((result) => result.status === 'fulfilled')
  expect(accepted).toHaveLength(1)
  expect(results.find((result) => result.status === 'rejected')).toMatchObject({
    reason: { code: 'audio_preparation_failed' },
  })
  const winner = accepted[0]
  if (winner?.status !== 'fulfilled') throw new Error('Expected one accepted command')
  await expect(f.service.startPrevalidated(command(winner.value.commandId))).resolves.toMatchObject({
    id: winner.value.id,
  })
  expect((await f.queries.listNodeRuns('workflow-1', 'node-1')).items).toHaveLength(1)
})

it('rejects a fresh command and a historical failed retry while any audio submission remains unknown', async () => {
  const f = await setup()
  const failed = await f.service.startPrevalidated(command('old-failure'))
  await f.store.transact('workflow-1', async (uow) => {
    await uow.transitionRun(failed.id, failed.revision, {
      type: 'fail',
      at: f.now(),
      error: { code: 'synthetic', message: 'synthetic', retryable: false },
    })
  })
  const unknown = await f.service.startPrevalidated(command('unknown-submit'))
  await f.store.transact('workflow-1', async (uow) => {
    let run = unknown
    for (const status of ['preparing', 'prepared', 'submitting', 'submission_unknown'] as const)
      run = await uow.transitionRun(run.id, run.revision, { type: 'advance', status, at: f.now() })
  })
  await expect(f.service.startPrevalidated(command('new-while-unknown'))).rejects.toMatchObject({
    code: 'submission_unknown',
  })
  await expect(
    f.service.retry({
      type: 'retry_generation',
      commandId: 'retry-old-failure',
      sourceRunId: failed.id,
      mode: 'current_node_configuration',
      inputSnapshot: {},
      configurationSnapshot: {},
      expectedNodeRevision: 1,
    }),
  ).rejects.toMatchObject({ code: 'submission_unknown' })
  await expect(f.service.startPrevalidated(command('unknown-submit'))).resolves.toMatchObject({ id: unknown.id })
  expect((await f.queries.listNodeRuns('workflow-1', 'node-1')).items).toHaveLength(2)
  await expect(f.service.startPrevalidated(command('other-node', 'audio', 'node-2'))).resolves.toMatchObject({
    nodeId: 'node-2',
  })
})

it.each(['text', 'image', 'video'] as const)('preserves independent %s command admission', async (mediaKind) => {
  const f = await setup()
  const runs = await Promise.all([
    f.service.startPrevalidated(command('first', mediaKind)),
    f.service.startPrevalidated(command('second', mediaKind)),
  ])
  expect(runs[0]?.id).not.toBe(runs[1]?.id)
  expect((await f.queries.listNodeRuns('workflow-1', 'node-1')).items).toHaveLength(2)
})
