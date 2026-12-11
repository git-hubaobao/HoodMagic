import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  type WorkflowDeletionOwner,
  WorkflowLifecycleClosedError,
  WorkflowLifecycleRegistry,
  WorkflowLifecycleRegistryDisposedError,
} from './workflowLifecycle'

const temporaryDirectories: string[] = []
const registries: WorkflowLifecycleRegistry[] = []
const createRegistry = (): WorkflowLifecycleRegistry => {
  const registry = new WorkflowLifecycleRegistry()
  registries.push(registry)
  return registry
}

const createScope = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-lifecycle-'))
  temporaryDirectories.push(directory)
  return directory
}

const lifecycleKey = (scope: string, workflowId: string): string => join(scope, '.workflow-lifecycle', workflowId)

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

afterEach(async () => {
  // Drain every admitted fsync/rename before removing this test's profile, even
  // after an assertion or test deadline fails.
  await Promise.all(registries.splice(0).map((registry) => registry.dispose()))
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
}, 30_000)

describe('WorkflowLifecycleRegistry', () => {
  it('serializes concurrent deletion epochs, drains submissions, and only reopens the latest tombstone owner', async () => {
    const scope = await createScope()
    const key = lifecycleKey(scope, 'workflow-concurrent-delete')
    const registry = createRegistry()
    const releaseSubmission = deferred<void>()
    const submission = registry.withSubmissionLease(key, 'workflow-concurrent-delete', () => releaseSubmission.promise)
    const deletionOrder: number[] = []
    const owners: WorkflowDeletionOwner[] = []
    const firstDeletion = registry.withDeletionGate(key, async (owner) => {
      owners.push(owner)
      deletionOrder.push(owner.epoch)
    })
    const secondDeletion = registry.withDeletionGate(key, async (owner) => {
      owners.push(owner)
      deletionOrder.push(owner.epoch)
    })

    expect(registry.diagnostics()).toMatchObject({
      registryStateCount: 1,
      activeSubmissionCount: 1,
      pendingDeletionCount: 2,
      closingStateCount: 1,
    })
    expect(deletionOrder).toEqual([])
    await expect(
      registry.withSubmissionLease(key, 'workflow-concurrent-delete', async () => 'must-not-run'),
    ).rejects.toBeInstanceOf(WorkflowLifecycleClosedError)

    releaseSubmission.resolve()
    await Promise.all([submission, firstDeletion, secondDeletion])

    expect(deletionOrder).toEqual([1, 2])
    expect(registry.diagnostics()).toMatchObject({
      registryStateCount: 0,
      activeSubmissionCount: 0,
      pendingDeletionCount: 0,
      closingStateCount: 0,
    })
    await expect(readFile(key, 'utf8').then((value) => JSON.parse(value))).resolves.toEqual({
      version: 1,
      epoch: 2,
    })
    const [firstOwner, secondOwner] = owners
    if (!firstOwner || !secondOwner) throw new Error('Expected both deletion owners.')
    expect(registry.reopen(key, firstOwner)).toBe(false)
    expect(registry.reopen(key, secondOwner)).toBe(true)
    await expect(registry.withSubmissionLease(key, 'workflow-concurrent-delete', async () => 'reopened')).resolves.toBe(
      'reopened',
    )
    expect(registry.diagnostics().registryStateCount).toBe(0)
  })

  it('keeps a completed deletion fail-closed after eviction and across registry reconstruction', async () => {
    const scope = await createScope()
    const key = lifecycleKey(scope, 'workflow-durable-tombstone')
    const firstRegistry = createRegistry()
    await firstRegistry.withDeletionGate(key, async () => undefined)

    expect(firstRegistry.diagnostics().registryStateCount).toBe(0)
    expect(existsSync(key)).toBe(true)

    const reconstructedRegistry = createRegistry()
    await expect(
      reconstructedRegistry.withSubmissionLease(key, 'workflow-durable-tombstone', async () => 'resurrected'),
    ).rejects.toBeInstanceOf(WorkflowLifecycleClosedError)
    expect(reconstructedRegistry.diagnostics().registryStateCount).toBe(0)
  })

  it('releases failed deletion state while retaining its fail-closed tombstone until an owned reopen', async () => {
    const scope = await createScope()
    const key = lifecycleKey(scope, 'workflow-failed-delete')
    const registry = createRegistry()
    const deletionFailure = new Error('delete failed')
    let owner: WorkflowDeletionOwner | undefined

    await expect(
      registry.withDeletionGate(key, async (deletionOwner) => {
        owner = deletionOwner
        throw deletionFailure
      }),
    ).rejects.toBe(deletionFailure)

    expect(registry.diagnostics().registryStateCount).toBe(0)
    await expect(
      registry.withSubmissionLease(key, 'workflow-failed-delete', async () => 'resurrected'),
    ).rejects.toBeInstanceOf(WorkflowLifecycleClosedError)
    if (!owner) throw new Error('Expected a deletion owner.')
    expect(registry.reopen(key, owner)).toBe(true)
    await expect(registry.withSubmissionLease(key, 'workflow-failed-delete', async () => 'reopened')).resolves.toBe(
      'reopened',
    )
  })

  it('fails closed for a malformed tombstone without retaining a registry entry', async () => {
    const scope = await createScope()
    const key = lifecycleKey(scope, 'workflow-corrupt-tombstone')
    await mkdir(join(scope, '.workflow-lifecycle'), { recursive: true })
    await writeFile(key, '{not-json', 'utf8')
    const registry = createRegistry()

    await expect(
      registry.withSubmissionLease(key, 'workflow-corrupt-tombstone', async () => 'resurrected'),
    ).rejects.toBeInstanceOf(WorkflowLifecycleClosedError)
    expect(registry.diagnostics().registryStateCount).toBe(0)
  })

  it('drains active work during disposal, rejects new work, and releases all scoped state', async () => {
    const scope = await createScope()
    const key = lifecycleKey(scope, 'workflow-dispose')
    const registry = createRegistry()
    const releaseSubmission = deferred<void>()
    const submission = registry.withSubmissionLease(key, 'workflow-dispose', () => releaseSubmission.promise)
    const disposal = registry.dispose()

    await expect(
      registry.withSubmissionLease(key, 'workflow-after-dispose', async () => undefined),
    ).rejects.toBeInstanceOf(WorkflowLifecycleRegistryDisposedError)
    expect(registry.diagnostics()).toMatchObject({ disposed: true, registryStateCount: 1 })

    releaseSubmission.resolve()
    await Promise.all([submission, disposal])
    expect(registry.diagnostics()).toEqual({
      disposed: true,
      registryStateCount: 0,
      activeSubmissionCount: 0,
      pendingDeletionCount: 0,
      closingStateCount: 0,
      oldestStateAgeMs: 0,
    })
  })

  it('returns to zero after 1,000 project/workflow submission and deletion lifecycles', async () => {
    const scope = await createScope()
    const registry = createRegistry()
    const workflowIds = Array.from({ length: 1_000 }, (_, index) => `project-${index}-primary`)

    await Promise.all(
      workflowIds.map((workflowId) =>
        registry.withSubmissionLease(lifecycleKey(scope, workflowId), workflowId, async () => workflowId),
      ),
    )
    expect(registry.diagnostics().registryStateCount).toBe(0)

    await Promise.all(
      workflowIds.map((workflowId) =>
        registry.withDeletionGate(lifecycleKey(scope, workflowId), async ({ epoch }) => {
          expect(epoch).toBe(1)
        }),
      ),
    )
    expect(registry.diagnostics()).toEqual({
      disposed: false,
      registryStateCount: 0,
      activeSubmissionCount: 0,
      pendingDeletionCount: 0,
      closingStateCount: 0,
      oldestStateAgeMs: 0,
    })
    // One thousand real fsyncs form a durability/leak test, not a 5-second
    // benchmark. The parallel baseline hit the 5,000 ms deadline at 5,762 ms.
  }, 30_000)
})
