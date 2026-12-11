import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  createGenerationSelection,
  type GenerationArtifact,
  type GenerationRun,
  type RemoteAssetLink,
} from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'

import { subscribePersistedGenerationEvents } from '../GenerationStoreEvents'
import {
  SqliteGenerationBusyError,
  SqliteGenerationQueueFullError,
  SqliteGenerationRepository,
  SqliteGenerationRepositoryClosedError,
} from './SqliteGenerationRepository'

const directories: string[] = []
const repositories: SqliteGenerationRepository[] = []

afterEach(async () => {
  await Promise.all(repositories.splice(0).map((repository) => repository.close()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const databaseFixture = async (
  options: ConstructorParameters<typeof SqliteGenerationRepository>[1] = {},
): Promise<{ databasePath: string; repository: SqliteGenerationRepository }> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-repository-'))
  directories.push(directory)
  const databasePath = join(directory, 'generation.db')
  const repository = new SqliteGenerationRepository(databasePath, options)
  repositories.push(repository)
  return { databasePath, repository }
}

const acceptedRun = (id: string, sequence: number, overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  ...createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'video',
      inputSnapshot: { prompt: id },
      configurationSnapshot: { model: 'video-model' },
      submittedBy: 'user',
      expectedNodeRevision: 7,
    },
    sequence,
    {
      clock: { now: () => `2026-07-30T00:00:${String(sequence).padStart(2, '0')}.000Z` },
      ids: { nextId: () => id },
    },
  ),
  ...overrides,
})

const artifactFor = (run: GenerationRun): GenerationArtifact => ({
  id: `artifact-${run.id}`,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: run.mediaKind,
  role: 'video',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-media://video/artifact-${run.id}` },
  contentIdentity: `sha256:${run.id}`,
  metadata: { mimeType: 'video/mp4' },
  createdAt: '2026-07-30T00:01:00.000Z',
  remoteAssetLinks: [],
})

const remoteLink = (revision = 0): RemoteAssetLink => ({
  targetKey: 'provider-input',
  targetKind: 'provider_asset',
  contentHash: 'a'.repeat(64),
  status: revision === 0 ? 'processing' : 'ready',
  createState: 'bound',
  revision,
  storage: {
    vendor: 'aliyun-oss',
    accountScope: 'oss-account',
    bucket: 'bucket',
    objectKey: `generated/${'a'.repeat(64)}.mp4`,
  },
  remoteAsset: {
    provider: 'hoodmagic',
    accountScope: 'provider-account',
    groupId: 9,
    assetId: 'provider-asset-1',
  },
  updatedAt: `2026-07-30T00:02:0${revision}.000Z`,
})

describe('SqliteGenerationRepository conformance', () => {
  it('rolls back provider binding and routing sidecar together, then reconstructs the sidecar', async () => {
    const { databasePath, repository } = await databaseFixture({
      now: () => '2026-07-30T00:03:00.000Z',
    })
    const run = acceptedRun('run-sidecar', 1, {
      providerBinding: {
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: 'task-sidecar',
        boundAt: '2026-07-30T00:03:01.000Z',
      },
    })
    await expect(
      repository.transact(run.workflowId, async (unitOfWork) => {
        await unitOfWork.insertRun(run)
        await unitOfWork.putProviderTaskRoutingSnapshot(run.id, {
          contract: 'hoodmagic-seedance-2026-07-28',
          reconcilePath: '/v1/video/generations/{taskId}',
        })
        throw new Error('rollback sidecar')
      }),
    ).rejects.toThrow('rollback sidecar')
    await expect(
      repository.transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id)),
    ).resolves.toBeUndefined()

    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putProviderTaskRoutingSnapshot(run.id, {
        contract: 'hoodmagic-seedance-2026-07-28',
        reconcilePath: '/v1/video/generations/{taskId}',
      })
    })
    await repository.close()
    repositories.splice(repositories.indexOf(repository), 1)
    const reopened = new SqliteGenerationRepository(databasePath)
    repositories.push(reopened)
    await expect(
      reopened.transact(run.workflowId, (unitOfWork) => unitOfWork.getProviderTaskRoutingSnapshot(run.id)),
    ).resolves.toEqual({
      contract: 'hoodmagic-seedance-2026-07-28',
      reconcilePath: '/v1/video/generations/{taskId}',
    })
  })

  it('persists snapshots, artifacts, remote links and keyset history across connection reconstruction', async () => {
    const { databasePath, repository } = await databaseFixture({
      now: () => '2026-07-30T00:03:00.000Z',
    })
    const first = acceptedRun('run-001', 1, {
      graphSnapshot: { revision: 7 },
      retryMode: 'same_snapshot',
      retrySourceRunId: 'run-source',
      submittedBy: 'retry',
    })
    await repository.transact(first.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(first)
      await unitOfWork.putArtifacts([artifactFor(first)])
      await unitOfWork.upsertRemoteAssetLink(`artifact-${first.id}`, `sha256:${first.id}`, undefined, remoteLink())
      for (let sequence = 2; sequence <= 125; sequence += 1) {
        await unitOfWork.insertRun(acceptedRun(`run-${String(sequence).padStart(3, '0')}`, sequence))
      }
    })

    await repository.close()
    repositories.splice(repositories.indexOf(repository), 1)
    const reopened = new SqliteGenerationRepository(databasePath)
    repositories.push(reopened)

    const reconstructed = await reopened.transact(first.workflowId, (unitOfWork) => unitOfWork.getRun(first.id))
    expect(reconstructed).toMatchObject({
      id: first.id,
      graphSnapshot: { revision: 7 },
      retryMode: 'same_snapshot',
      retrySourceRunId: 'run-source',
    })
    await expect(reopened.getArtifact(first.workflowId, first.id, `artifact-${first.id}`)).resolves.toMatchObject({
      remoteAssetLinks: [{ targetKey: 'provider-input', status: 'processing', revision: 0 }],
    })
    await expect(reopened.adoptReadOnlyProjection(first, [artifactFor(first)])).resolves.toMatchObject([
      {
        id: `artifact-${first.id}`,
        remoteAssetLinks: [{ targetKey: 'provider-input', status: 'processing', revision: 0 }],
      },
    ])
    await expect(
      reopened.adoptReadOnlyProjection(first, [{ ...artifactFor(first), contentIdentity: 'sha256:changed' }]),
    ).rejects.toThrow(/projection conflicts/u)

    const firstPage = await reopened.transact(first.workflowId, (unitOfWork) =>
      unitOfWork.listNodeRuns(first.workflowId, first.nodeId),
    )
    expect(firstPage.items).toHaveLength(100)
    expect(firstPage.items[0]?.id).toBe('run-001')
    expect(firstPage.items.at(-1)?.id).toBe('run-100')
    expect(firstPage.nextCursor).toEqual({ submissionSequence: 100, runId: 'run-100' })
    const secondPage = await reopened.transact(first.workflowId, (unitOfWork) =>
      unitOfWork.listNodeRuns(first.workflowId, first.nodeId, firstPage.nextCursor),
    )
    expect(secondPage.items).toHaveLength(25)
    expect(secondPage.items[0]?.id).toBe('run-101')
    expect(secondPage.nextCursor).toBeUndefined()
  })

  it('round-trips a safe partial-output summary through the SQLite run record', async () => {
    const { databasePath, repository } = await databaseFixture({ now: () => '2026-07-30T00:04:00.000Z' })
    const run = acceptedRun('run-partial-output', 1)
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    let current = run
    for (const status of ['preparing', 'prepared', 'submitting'] as const) {
      current = await repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(current.id, current.revision, {
          type: 'advance',
          status,
          at: '2026-07-30T00:04:01.000Z',
        }),
      )
    }
    current = await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.transitionRun(current.id, current.revision, {
        type: 'advance',
        status: 'finalizing',
        outputSummary: {
          failedOutputCount: 1,
          warnings: [
            {
              code: 'image_output_size_mismatch',
              message: 'Image saved with dimensions different from the request.',
              outputIndex: 0,
              outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1370, actualHeight: 1148 },
            },
          ],
        },
        at: '2026-07-30T00:04:02.000Z',
      }),
    )
    expect(current.outputSummary).toEqual({
      failedOutputCount: 1,
      warnings: [
        {
          code: 'image_output_size_mismatch',
          message: 'Image saved with dimensions different from the request.',
          outputIndex: 0,
          outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1370, actualHeight: 1148 },
        },
      ],
    })

    await repository.close()
    repositories.splice(repositories.indexOf(repository), 1)
    const reopened = new SqliteGenerationRepository(databasePath)
    repositories.push(reopened)
    await expect(reopened.transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id))).resolves.toMatchObject({
      outputSummary: {
        failedOutputCount: 1,
        warnings: [
          {
            code: 'image_output_size_mismatch',
            message: 'Image saved with dimensions different from the request.',
            outputIndex: 0,
            outputSize: { expectedWidth: 1536, expectedHeight: 2048, actualWidth: 1370, actualHeight: 1148 },
          },
        ],
      },
    })
  })

  it('uses revision CAS and rolls back the whole transaction including allocated event sequences', async () => {
    const { repository } = await databaseFixture({ now: () => '2026-07-30T01:00:00.000Z' })
    const run = acceptedRun('run-cas', 1)
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))

    const preparing = await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.transitionRun(run.id, 0, {
        type: 'advance',
        status: 'preparing',
        at: '2026-07-30T01:00:01.000Z',
      }),
    )
    expect(preparing.revision).toBe(1)
    await expect(
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(run.id, 0, {
          type: 'advance',
          status: 'prepared',
          at: '2026-07-30T01:00:02.000Z',
        }),
      ),
    ).rejects.toMatchObject({ code: 'revision_conflict' })

    const event = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.preparing',
        revision: preparing.revision,
        payload: {},
      },
      {
        clock: { now: () => '2026-07-30T01:00:03.000Z' },
        ids: { nextId: () => 'event-1' },
      },
    )
    await expect(
      repository.transact(run.workflowId, async (unitOfWork) => {
        await unitOfWork.appendEvents([event])
        throw new Error('fault after sequence allocation')
      }),
    ).rejects.toThrow('fault after sequence allocation')
    await repository.transact(run.workflowId, async (unitOfWork) => {
      expect(await unitOfWork.getEventWatermark(run.workflowId)).toBe(0)
      const [persisted] = await unitOfWork.appendEvents([event])
      expect(persisted).toMatchObject({ workflowSequence: 1, runSequence: 1 })
      expect(await unitOfWork.readEvents(run.workflowId, 0, 100)).toEqual([persisted])
    })
  })

  it('publishes only newly committed events and never publishes rolled-back events', async () => {
    const { repository } = await databaseFixture({ now: () => '2026-07-30T01:30:00.000Z' })
    const run = acceptedRun('run-events', 1)
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    const committed = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.accepted',
        revision: run.revision,
        payload: {},
      },
      {
        clock: { now: () => '2026-07-30T01:30:01.000Z' },
        ids: { nextId: () => 'event-committed' },
      },
    )
    const rolledBack = { ...committed, eventId: 'event-rolled-back' }
    const published: string[] = []
    const unsubscribe = subscribePersistedGenerationEvents((event) => published.push(event.eventId))
    try {
      await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([committed]))
      await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([committed]))
      await expect(
        repository.transact(run.workflowId, async (unitOfWork) => {
          await unitOfWork.appendEvents([rolledBack])
          throw new Error('rollback after append')
        }),
      ).rejects.toThrow('rollback after append')
    } finally {
      unsubscribe()
    }
    expect(published).toEqual(['event-committed'])
  })

  it('preserves the typed terminal-event conflict instead of leaking a raw SQLite constraint', async () => {
    const { repository } = await databaseFixture()
    const run = acceptedRun('run-terminal-events', 1)
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.insertRun(run))
    const eventOptions = {
      clock: { now: () => '2026-07-30T01:40:00.000Z' },
      ids: { nextId: () => 'unused' },
    }
    const failed = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.failed',
        revision: 1,
        payload: {},
      },
      { ...eventOptions, ids: { nextId: () => 'event-failed' } },
    )
    const succeeded = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.succeeded',
        revision: 1,
        payload: {},
      },
      { ...eventOptions, ids: { nextId: () => 'event-succeeded' } },
    )
    await repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([failed]))
    await expect(
      repository.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([succeeded])),
    ).rejects.toMatchObject({ code: 'terminal_event_conflict' })
  })

  it('keeps workflow-scoped reads isolated inside a unit of work', async () => {
    const { repository } = await databaseFixture()
    const run = acceptedRun('run-private', 1)
    const artifact = artifactFor(run)
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
      await unitOfWork.claimCommand({
        commandId: run.commandId,
        fingerprint: run.commandFingerprint,
        runId: run.id,
        claimedAt: run.acceptedAt,
      })
      await unitOfWork.acquireExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'owner-private',
        acquiredAt: '2026-07-30T01:45:00.000Z',
        expiresAt: '2026-07-30T01:46:00.000Z',
      })
    })

    await repository.transact('workflow-other', async (unitOfWork) => {
      await expect(unitOfWork.getRun(run.id)).resolves.toBeUndefined()
      await expect(unitOfWork.getArtifact(artifact.id)).resolves.toBeUndefined()
      await expect(unitOfWork.getArtifacts(run.id)).resolves.toEqual([])
      await expect(unitOfWork.getExecutionLease(run.id)).resolves.toBeUndefined()
      await expect(unitOfWork.getCommandClaim(run.commandId)).resolves.toBeUndefined()
      await expect(
        unitOfWork.claimCommand({
          commandId: run.commandId,
          fingerprint: run.commandFingerprint,
          runId: 'foreign-run',
          claimedAt: run.acceptedAt,
        }),
      ).resolves.toMatchObject({ kind: 'conflict', error: { code: 'command_conflict' } })
    })
  })

  it('enforces command and provider task uniqueness with replay-safe command claims', async () => {
    const { repository } = await databaseFixture()
    const first = acceptedRun('run-provider-1', 1)
    const second = acceptedRun('run-provider-2', 2)
    await repository.transact(first.workflowId, async (unitOfWork) => {
      expect(
        await unitOfWork.claimCommand({
          commandId: first.commandId,
          fingerprint: first.commandFingerprint,
          runId: first.id,
          claimedAt: first.acceptedAt,
        }),
      ).toEqual({ kind: 'claim' })
      await unitOfWork.insertRun(first)
      await unitOfWork.insertRun(second)
      expect(
        await unitOfWork.claimCommand({
          commandId: first.commandId,
          fingerprint: first.commandFingerprint,
          runId: first.id,
          claimedAt: first.acceptedAt,
        }),
      ).toEqual({ kind: 'replay', runId: first.id })
    })

    const binding = {
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
      boundAt: '2026-07-30T02:00:00.000Z',
    }
    await repository.transact(first.workflowId, async (unitOfWork) => {
      const submitting = await unitOfWork.transitionRun(first.id, 0, {
        type: 'advance',
        status: 'preparing',
        at: '2026-07-30T02:00:01.000Z',
      })
      const prepared = await unitOfWork.transitionRun(first.id, submitting.revision, {
        type: 'advance',
        status: 'prepared',
        at: '2026-07-30T02:00:02.000Z',
      })
      const readyToBind = await unitOfWork.transitionRun(first.id, prepared.revision, {
        type: 'advance',
        status: 'submitting',
        at: '2026-07-30T02:00:03.000Z',
      })
      await unitOfWork.transitionRun(first.id, readyToBind.revision, {
        type: 'bind_provider',
        binding,
        at: binding.boundAt,
      })
    })
    await expect(
      repository.transact(second.workflowId, async (unitOfWork) => {
        const preparing = await unitOfWork.transitionRun(second.id, 0, {
          type: 'advance',
          status: 'preparing',
          at: '2026-07-30T02:01:01.000Z',
        })
        const prepared = await unitOfWork.transitionRun(second.id, preparing.revision, {
          type: 'advance',
          status: 'prepared',
          at: '2026-07-30T02:01:02.000Z',
        })
        const submitting = await unitOfWork.transitionRun(second.id, prepared.revision, {
          type: 'advance',
          status: 'submitting',
          at: '2026-07-30T02:01:03.000Z',
        })
        await unitOfWork.transitionRun(second.id, submitting.revision, {
          type: 'bind_provider',
          binding: { ...binding, boundAt: '2026-07-30T02:01:04.000Z' },
          at: '2026-07-30T02:01:04.000Z',
        })
      }),
    ).rejects.toMatchObject({ code: 'provider_binding_conflict' })
    await expect(
      repository.transact(first.workflowId, (unitOfWork) => unitOfWork.findByProviderBinding(binding)),
    ).resolves.toMatchObject({ id: first.id })
  })

  it('persists selection CAS, execution lease fencing and remote-link CAS', async () => {
    const { repository } = await databaseFixture()
    const run = acceptedRun('run-state', 1)
    const artifact = artifactFor(run)
    const selection = createGenerationSelection(run.workflowId, run.nodeId, {
      clock: { now: () => '2026-07-30T03:00:00.000Z' },
      ids: { nextId: () => 'selection-1' },
    })
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
      await unitOfWork.insertSelection(selection)
      expect(
        await unitOfWork.acquireExecutionLease({
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'owner-a',
          acquiredAt: '2026-07-30T03:00:01.000Z',
          expiresAt: '2026-07-30T03:01:01.000Z',
        }),
      ).toMatchObject({ kind: 'acquired', lease: { fencingToken: 1 } })
      await unitOfWork.upsertRemoteAssetLink(artifact.id, artifact.contentIdentity, undefined, remoteLink())
      await unitOfWork.upsertRemoteAssetLink(artifact.id, artifact.contentIdentity, 0, remoteLink(1))
    })
    await expect(
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.upsertRemoteAssetLink(artifact.id, artifact.contentIdentity, 0, remoteLink(1)),
      ),
    ).rejects.toMatchObject({ code: 'artifact_invariant' })
    await expect(repository.listRecoverableRemoteAssetLinks()).resolves.toEqual([])
    await expect(
      repository.findRemoteAssetLink({
        targetKey: 'provider-input',
        targetKind: 'provider_asset',
        contentHash: 'a'.repeat(64),
      }),
    ).resolves.toMatchObject({
      artifact: { id: artifact.id },
      link: { revision: 1, status: 'ready' },
    })
  })

  it('persists an identity-guarded artifact metadata normalization without rewriting selection or ownership', async () => {
    const { repository } = await databaseFixture()
    const run = acceptedRun('run-artifact-metadata', 1)
    const artifact = artifactFor(run)
    const selection = createGenerationSelection(run.workflowId, run.nodeId, {
      clock: { now: () => '2026-07-30T03:30:00.000Z' },
      ids: { nextId: () => 'selection-artifact-metadata' },
    })
    await repository.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      await unitOfWork.putArtifacts([artifact])
      await unitOfWork.insertSelection(selection)
    })

    const normalized = await repository.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.replaceArtifactMetadata(artifact.id, artifact.contentIdentity, {
        availability: 'quarantined',
        metadata: { reason: 'asset_identity_invalid' },
      }),
    )
    expect(normalized).toMatchObject({
      id: artifact.id,
      runId: run.id,
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      availability: 'quarantined',
      metadata: { reason: 'asset_identity_invalid' },
    })
    await expect(
      repository.transact(run.workflowId, (unitOfWork) => unitOfWork.getSelection(run.workflowId, run.nodeId)),
    ).resolves.toEqual(selection)
    await expect(
      repository.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.replaceArtifactMetadata(artifact.id, 'sha256:changed', {
          availability: 'available',
          metadata: {},
        }),
      ),
    ).rejects.toMatchObject({ code: 'artifact_invariant' })
  })

  it('returns a typed failure after a finite retry budget when another connection owns the write lock', async () => {
    const { databasePath, repository: owner } = await databaseFixture({
      busyTimeoutMs: 10,
      busyRetryAttempts: 2,
      busyRetryDelayMs: 1,
    })
    const contender = new SqliteGenerationRepository(databasePath, {
      busyTimeoutMs: 10,
      busyRetryAttempts: 2,
      busyRetryDelayMs: 1,
    })
    repositories.push(contender)
    const run = acceptedRun('run-lock', 1)
    let releaseOwner: (() => void) | undefined
    let signalStarted: (() => void) | undefined
    const started = new Promise<void>((resolvePromise) => {
      signalStarted = resolvePromise
    })
    const held = new Promise<void>((resolvePromise) => {
      releaseOwner = resolvePromise
    })
    const ownerTransaction = owner.transact(run.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(run)
      signalStarted?.()
      await held
    })
    await started
    await expect(contender.transact(run.workflowId, async () => undefined)).rejects.toBeInstanceOf(
      SqliteGenerationBusyError,
    )
    releaseOwner?.()
    await ownerTransaction
  })

  it('bounds the per-connection operation queue instead of accumulating unlimited work', async () => {
    const { repository } = await databaseFixture({ maxQueueDepth: 1 })
    let releaseOwner: (() => void) | undefined
    let signalStarted: (() => void) | undefined
    const started = new Promise<void>((resolvePromise) => {
      signalStarted = resolvePromise
    })
    const held = new Promise<void>((resolvePromise) => {
      releaseOwner = resolvePromise
    })
    const owner = repository.transact('workflow-queue', async () => {
      signalStarted?.()
      await held
    })
    await started
    await expect(repository.findWorkflowId('run-queued')).rejects.toBeInstanceOf(SqliteGenerationQueueFullError)
    releaseOwner?.()
    await owner
  })

  it('closes concurrently exactly once and rejects newly admitted work immediately', async () => {
    const { repository } = await databaseFixture()
    await expect(Promise.all([repository.close(), repository.close(), repository.close()])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ])
    await expect(repository.findWorkflowId('run-after-close')).rejects.toBeInstanceOf(
      SqliteGenerationRepositoryClosedError,
    )
  })
})


describe('provider configuration occupancy read model', () => {
  it('reads minimum identities including terminal execution cleanup without a write transaction', async () => {
    const {repository} = await databaseFixture()
    const unknown = acceptedRun('unknown', 1, {status:'submission_unknown',configurationSnapshot:{providerProfileId:'profile',providerConnectionId:'connection',modelConfigId:'model'}})
    const cancelled = acceptedRun('cancelled', 2, {status:'cancelled',completedAt:'2026-09-29T00:00:00.000Z',configurationSnapshot:{providerProfileId:'profile'}})
    await repository.transact('workflow-1', async uow => {await uow.insertRun(unknown);await uow.insertRun(cancelled)})
    const before = await repository.readAtomicProjection('workflow-1')
    const refs = await repository.listProviderConfigurationTaskReferences(['cancelled'])
    expect(refs).toEqual([
      expect.objectContaining({taskId:'unknown',providerConnectionId:'connection',responsibility:'recoverable_remote'}),
      expect.objectContaining({taskId:'cancelled',responsibility:'active_execution'}),
    ])
    expect(JSON.stringify(refs)).not.toMatch(/inputSnapshot|configurationSnapshot|prompt|providerTaskId/)
    expect(await repository.readAtomicProjection('workflow-1')).toEqual(before)
    expect(await repository.listProviderConfigurationTaskReferences()).toEqual([expect.objectContaining({taskId:'unknown'})])
  })
})
