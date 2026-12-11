import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  type GenerationArtifact,
  type RemoteAssetLink,
} from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { JsonGenerationStore, subscribePersistedGenerationEvents } from './JsonGenerationStore'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const fixture = async (): Promise<{
  directory: string
  store: JsonGenerationStore
  run: ReturnType<typeof createAcceptedGenerationRun>
  artifact: GenerationArtifact
}> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-store-'))
  directories.push(directory)
  const store = new JsonGenerationStore(directory, () => '2026-07-28T00:00:02.000Z')
  const run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'audio',
      inputSnapshot: {},
      configurationSnapshot: {},
      submittedBy: 'user',
      expectedNodeRevision: 0,
    },
    1,
    {
      clock: { now: () => '2026-07-28T00:00:00.000Z' },
      ids: { nextId: () => 'run-1' },
    },
  )
  const artifact: GenerationArtifact = {
    id: 'artifact-1',
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: run.mediaKind,
    role: 'audio',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: 'hoodmagic-media://audio/artifact-1' },
    contentIdentity: 'sha256:audio-1',
    metadata: { mimeType: 'audio/mpeg' },
    createdAt: '2026-07-28T00:00:01.000Z',
  }
  await store.transact(run.workflowId, async (unitOfWork) => {
    await unitOfWork.insertRun(run)
    await unitOfWork.putArtifacts([artifact])
  })
  return { directory, store, run, artifact }
}

const link = (overrides: Partial<RemoteAssetLink> = {}): RemoteAssetLink => ({
  targetKey: 'target-1',
  targetKind: 'provider_asset',
  contentHash: 'a'.repeat(64),
  status: 'processing',
  createState: 'bound',
  revision: 0,
  storage: {
    vendor: 'aliyun-oss',
    accountScope: 'oss-account-1',
    bucket: 'bucket-1',
    objectKey: `generated-audio/sha256/aa/${'a'.repeat(64)}.mp3`,
  },
  remoteAsset: {
    provider: 'hoodmagic',
    accountScope: 'asset-account-1',
    groupId: 7,
    assetId: 'asset-1',
  },
  publicUrl: `https://cdn.example.test/${'a'.repeat(64)}.mp3`,
  updatedAt: '2026-07-28T00:00:02.000Z',
  ...overrides,
})

describe('JsonGenerationStore remote asset links', () => {
  it('round-trips a validated partial-output summary without provider result data', async () => {
    const { directory, store, run } = await fixture()
    let current = run
    for (const status of ['preparing', 'prepared', 'submitting'] as const) {
      current = await store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(current.id, current.revision, { type: 'advance', status, at: current.updatedAt }),
      )
    }
    current = await store.transact(run.workflowId, (unitOfWork) =>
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
        at: '2026-07-28T00:00:03.000Z',
      }),
    )

    await expect(
      new JsonGenerationStore(directory).transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id)),
    ).resolves.toMatchObject({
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
    const persisted = JSON.parse(await readFile(join(directory, 'generation-v2', 'workflow-1.json'), 'utf8')) as {
      runs: Array<Record<string, unknown>>
    }
    expect(persisted.runs[0]?.outputSummary).toEqual({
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
    expect(JSON.stringify(persisted.runs[0]?.outputSummary)).not.toContain('task')
  })

  it('persists the Main-private routing sidecar atomically without projecting it onto runs or events', async () => {
    const { directory, store, run } = await fixture()
    let current = run
    for (const status of ['preparing', 'prepared', 'submitting'] as const) {
      current = await store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.transitionRun(current.id, current.revision, { type: 'advance', status, at: current.updatedAt }),
      )
    }
    current = await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.transitionRun(current.id, current.revision, {
        type: 'bind_provider',
        binding: {
          provider: 'provider-a',
          accountScope: 'account-a',
          providerTaskId: 'task-a',
          boundAt: '2026-07-28T00:00:03.000Z',
        },
        at: '2026-07-28T00:00:03.000Z',
      }),
    )
    await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.putProviderTaskRoutingSnapshot(run.id, {
        contract: 'hoodmagic-seedance-2026-07-28',
        reconcilePath: '/v1/video/generations/{taskId}',
      }),
    )

    const reconstructed = new JsonGenerationStore(directory)
    await expect(
      reconstructed.transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id)),
    ).resolves.toMatchObject({
      id: run.id,
      providerBinding: { providerTaskId: 'task-a' },
    })
    await expect(
      reconstructed.transact(run.workflowId, (unitOfWork) => unitOfWork.getProviderTaskRoutingSnapshot(run.id)),
    ).resolves.toEqual({
      contract: 'hoodmagic-seedance-2026-07-28',
      reconcilePath: '/v1/video/generations/{taskId}',
    })
    const persisted = JSON.parse(await readFile(join(directory, 'generation-v2', 'workflow-1.json'), 'utf8')) as {
      runs: Array<Record<string, unknown>>
      providerTaskRoutingSnapshots: unknown[]
      events: Array<Record<string, unknown>>
    }
    expect(persisted.providerTaskRoutingSnapshots).toHaveLength(1)
    expect(persisted.runs[0]).not.toHaveProperty('providerTaskRoutingSnapshot')
    expect(persisted.events.every((event) => !('providerTaskRoutingSnapshot' in event))).toBe(true)
  })

  it('adopts an exact read-only projection idempotently without erasing remote links', async () => {
    const { store, run, artifact } = await fixture()
    await store.upsertRemoteAssetLink(
      artifact.workflowId,
      artifact.runId,
      artifact.id,
      artifact.contentIdentity,
      undefined,
      link(),
    )

    await expect(store.adoptReadOnlyProjection(run, [artifact])).resolves.toMatchObject([
      { id: artifact.id, remoteAssetLinks: [expect.objectContaining({ targetKey: 'target-1' })] },
    ])
    await expect(store.adoptReadOnlyProjection(run, [{ ...artifact, contentIdentity: 'changed' }])).rejects.toThrow(
      /projection conflicts/u,
    )
  })

  it('enforces the complete artifact owner identity at the public repository boundary', async () => {
    const { store, artifact } = await fixture()

    await expect(store.getArtifact(artifact.workflowId, artifact.runId, artifact.id)).resolves.toMatchObject({
      id: artifact.id,
    })
    await expect(store.getArtifact(artifact.workflowId, 'another-run', artifact.id)).resolves.toBeUndefined()
    await expect(
      store.upsertRemoteAssetLink(
        artifact.workflowId,
        'another-run',
        artifact.id,
        artifact.contentIdentity,
        undefined,
        link(),
      ),
    ).rejects.toThrow(/identity/u)
  })

  it('persists an atomic remote link update across store reconstruction', async () => {
    const { directory, store, artifact } = await fixture()
    await store.transact(artifact.workflowId, (unitOfWork) =>
      unitOfWork.upsertRemoteAssetLink(artifact.id, artifact.contentIdentity, undefined, link()),
    )

    const reconstructed = new JsonGenerationStore(directory)
    const persisted = await reconstructed.transact(artifact.workflowId, (unitOfWork) =>
      unitOfWork.getArtifact(artifact.id),
    )
    expect(persisted?.remoteAssetLinks).toEqual([link()])
  })

  it('finds exact scoped links and enumerates only recoverable states', async () => {
    const { store, artifact } = await fixture()
    await store.upsertRemoteAssetLink(
      artifact.workflowId,
      artifact.runId,
      artifact.id,
      artifact.contentIdentity,
      undefined,
      link(),
    )

    await expect(
      store.findRemoteAssetLink({
        contentHash: 'a'.repeat(64),
        targetKind: 'provider_asset',
        targetKey: 'target-1',
      }),
    ).resolves.toMatchObject({
      artifact: { id: artifact.id, runId: artifact.runId },
      link: { status: 'processing', revision: 0 },
    })
    await expect(
      store.findRemoteAssetLink({
        contentHash: 'b'.repeat(64),
        targetKind: 'provider_asset',
        targetKey: 'target-1',
      }),
    ).resolves.toBeUndefined()
    await expect(store.listRecoverableRemoteAssetLinks()).resolves.toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({ id: artifact.id }),
        link: expect.objectContaining({ status: 'processing' }),
      }),
    ])

    const readyCleanupLink = link({
      status: 'ready',
      revision: 1,
      updatedAt: '2026-07-28T00:00:03.000Z',
      cleanup: {
        policy: 'delete_after_remote_active',
        status: 'pending',
      },
    })
    await store.upsertRemoteAssetLink(
      artifact.workflowId,
      artifact.runId,
      artifact.id,
      artifact.contentIdentity,
      0,
      readyCleanupLink,
    )
    await expect(store.listRecoverableRemoteAssetLinks()).resolves.toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({ id: artifact.id }),
        link: expect.objectContaining({
          status: 'ready',
          cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
        }),
      }),
    ])

    await store.upsertRemoteAssetLink(
      artifact.workflowId,
      artifact.runId,
      artifact.id,
      artifact.contentIdentity,
      readyCleanupLink.revision,
      {
        ...readyCleanupLink,
        revision: 2,
        updatedAt: '2026-07-28T00:00:04.000Z',
        cleanup: {
          policy: 'delete_after_remote_active',
          status: 'failed',
          errorCode: 'promotion_cleanup_failed',
        },
      },
    )
    await expect(store.listRecoverableRemoteAssetLinks()).resolves.toEqual([
      expect.objectContaining({
        artifact: expect.objectContaining({ id: artifact.id }),
        link: expect.objectContaining({
          status: 'ready',
          cleanup: {
            policy: 'delete_after_remote_active',
            status: 'failed',
            errorCode: 'promotion_cleanup_failed',
          },
        }),
      }),
    ])

    await store.upsertRemoteAssetLink(artifact.workflowId, artifact.runId, artifact.id, artifact.contentIdentity, 2, {
      ...readyCleanupLink,
      revision: 3,
      updatedAt: '2026-07-28T00:00:05.000Z',
      cleanup: { policy: 'delete_after_remote_active', status: 'completed' },
    })
    await expect(store.listRecoverableRemoteAssetLinks()).resolves.toEqual([])
  })

  it('rejects stale revisions without overwriting the durable link', async () => {
    const { store, artifact } = await fixture()
    await store.transact(artifact.workflowId, (unitOfWork) =>
      unitOfWork.upsertRemoteAssetLink(artifact.id, artifact.contentIdentity, undefined, link()),
    )
    await expect(
      store.transact(artifact.workflowId, (unitOfWork) =>
        unitOfWork.upsertRemoteAssetLink(
          artifact.id,
          artifact.contentIdentity,
          undefined,
          link({ revision: 1, status: 'ready' }),
        ),
      ),
    ).rejects.toThrow(/revision conflict/u)

    const persisted = await store.transact(artifact.workflowId, (unitOfWork) => unitOfWork.getArtifact(artifact.id))
    expect(persisted?.remoteAssetLinks?.[0]).toMatchObject({ revision: 0, status: 'processing' })
  })

  it('migrates legacy artifacts to an explicit empty remote-link array on the next transaction', async () => {
    const { directory, store, artifact } = await fixture()
    const path = join(directory, 'generation-v2', `${encodeURIComponent(artifact.workflowId)}.json`)
    const legacy = JSON.parse(await readFile(path, 'utf8')) as {
      artifacts: Array<Record<string, unknown>>
    }
    delete legacy.artifacts[0]?.remoteAssetLinks
    await import('../../persistence/atomicJson').then(({ atomicWriteJson }) => atomicWriteJson(path, legacy))

    await store.transact(artifact.workflowId, (unitOfWork) => unitOfWork.getArtifact(artifact.id))
    const migrated = JSON.parse(await readFile(path, 'utf8')) as {
      artifacts: Array<{ remoteAssetLinks?: unknown }>
    }
    expect(migrated.artifacts[0]?.remoteAssetLinks).toEqual([])
  })
})

describe('JsonGenerationStore execution leases', () => {
  it('serializes two repository owners so only one acquires an unexpired run lease', async () => {
    const { directory, store, run } = await fixture()
    const competitor = new JsonGenerationStore(directory)
    const acquire = (ownerId: string) => ({
      workflowId: run.workflowId,
      runId: run.id,
      ownerId,
      acquiredAt: '2026-07-28T00:00:03.000Z',
      expiresAt: '2026-07-28T00:00:13.000Z',
    })

    const decisions = await Promise.all([
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.acquireExecutionLease(acquire('host-a'))),
      competitor.transact(run.workflowId, (unitOfWork) => unitOfWork.acquireExecutionLease(acquire('host-b'))),
    ])

    expect(decisions.map((decision) => decision.kind).sort()).toEqual(['acquired', 'held'])
    const acquired = decisions.find((decision) => decision.kind === 'acquired')
    const held = decisions.find((decision) => decision.kind === 'held')
    expect(held?.lease).toEqual(acquired?.lease)
  })

  it('persists CAS renew/release and rejects stale owner operations after expiry takeover', async () => {
    const { directory, store, run } = await fixture()
    const first = await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.acquireExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'host-a',
        acquiredAt: '2026-07-28T00:00:03.000Z',
        expiresAt: '2026-07-28T00:00:13.000Z',
      }),
    )
    expect(first.kind).toBe('acquired')
    await expect(
      store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.renewExecutionLease({
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'host-a',
          fencingToken: first.lease.fencingToken,
          renewedAt: '2026-07-28T00:00:08.000Z',
          expiresAt: '2026-07-28T00:00:18.000Z',
        }),
      ),
    ).resolves.toMatchObject({ ownerId: 'host-a', fencingToken: 1 })

    const takeover = await new JsonGenerationStore(directory).transact(run.workflowId, (unitOfWork) =>
      unitOfWork.acquireExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'host-b',
        acquiredAt: '2026-07-28T00:00:18.000Z',
        expiresAt: '2026-07-28T00:00:28.000Z',
      }),
    )
    expect(takeover).toMatchObject({ kind: 'acquired', lease: { ownerId: 'host-b', fencingToken: 2 } })

    await expect(
      store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.renewExecutionLease({
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'host-a',
          fencingToken: 1,
          renewedAt: '2026-07-28T00:00:19.000Z',
          expiresAt: '2026-07-28T00:00:29.000Z',
        }),
      ),
    ).resolves.toBeUndefined()
    await expect(
      store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.releaseExecutionLease({
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'host-a',
          fencingToken: 1,
          releasedAt: '2026-07-28T00:00:19.000Z',
        }),
      ),
    ).resolves.toBeUndefined()
    const persisted = await new JsonGenerationStore(directory).transact(run.workflowId, (unitOfWork) =>
      unitOfWork.getExecutionLease(run.id),
    )
    expect(persisted).toMatchObject({ ownerId: 'host-b', fencingToken: 2 })
    expect(persisted).not.toHaveProperty('releasedAt')
  })

  it('allows immediate takeover after an exact release while preserving a monotonic fence', async () => {
    const { store, run } = await fixture()
    const first = await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.acquireExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'host-a',
        acquiredAt: '2026-07-28T00:00:03.000Z',
        expiresAt: '2026-07-28T00:00:13.000Z',
      }),
    )
    await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.releaseExecutionLease({
        workflowId: run.workflowId,
        runId: run.id,
        ownerId: 'host-a',
        fencingToken: first.lease.fencingToken,
        releasedAt: '2026-07-28T00:00:04.000Z',
      }),
    )
    await expect(
      store.transact(run.workflowId, (unitOfWork) =>
        unitOfWork.acquireExecutionLease({
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'host-b',
          acquiredAt: '2026-07-28T00:00:04.001Z',
          expiresAt: '2026-07-28T00:00:14.001Z',
        }),
      ),
    ).resolves.toMatchObject({ kind: 'acquired', lease: { ownerId: 'host-b', fencingToken: 2 } })
  })

  it('migrates a lease-free version-two document and strictly rejects malformed lease data', async () => {
    const { directory, store, run } = await fixture()
    const path = join(directory, 'generation-v2', `${encodeURIComponent(run.workflowId)}.json`)
    const legacy = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    delete legacy.leases
    const { atomicWriteJson } = await import('../../persistence/atomicJson')
    await atomicWriteJson(path, legacy)

    await store.transact(run.workflowId, (unitOfWork) => unitOfWork.getExecutionLease(run.id))
    const migrated = JSON.parse(await readFile(path, 'utf8')) as { leases?: unknown }
    expect(migrated.leases).toEqual([])

    await atomicWriteJson(path, { ...migrated, leases: {} })
    await expect(store.transact(run.workflowId, async () => undefined)).rejects.toThrow(/schema is invalid/u)

    await atomicWriteJson(path, {
      ...migrated,
      leases: [
        {
          workflowId: run.workflowId,
          runId: run.id,
          ownerId: 'host-a',
          acquiredAt: 'not-a-time',
          renewedAt: '2026-07-28T00:00:03.000Z',
          expiresAt: '2026-07-28T00:00:13.000Z',
          fencingToken: 1,
        },
      ],
    })
    await expect(store.transact(run.workflowId, async () => undefined)).rejects.toThrow(/canonical ISO timestamp/u)
  })
})

describe('JsonGenerationStore durable event envelope', () => {
  it('publishes newly durable events once after commit and isolates observer failures', async () => {
    const { store, run } = await fixture()
    const event = createGenerationRunEvent(
      {
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.accepted',
        revision: run.revision,
        correlationId: run.commandId,
        payload: {},
      },
      {
        clock: { now: () => '2026-07-28T00:00:01.000Z' },
        ids: { nextId: () => 'event-observed' },
      },
    )
    const observed: string[] = []
    const observerError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const unsubscribeThrowing = subscribePersistedGenerationEvents(() => {
      throw new Error('observer failed')
    })
    const unsubscribe = subscribePersistedGenerationEvents((persisted) => {
      observed.push(persisted.eventId)
    })
    try {
      await store.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([event]))
      await store.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([event]))
    } finally {
      unsubscribe()
      unsubscribeThrowing()
    }

    expect(observed).toEqual(['event-observed'])
    expect(observerError).toHaveBeenCalledWith(
      '[generation store] persisted event observer failed',
      expect.objectContaining({ message: 'observer failed' }),
    )
    await expect(
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.readEvents(run.workflowId, 0, 100)),
    ).resolves.toEqual([expect.objectContaining({ eventId: 'event-observed', workflowSequence: 1 })])
  })

  it('allocates contiguous workflow and per-run sequences in the same transaction', async () => {
    const { store, run } = await fixture()
    const dependencies = {
      clock: { now: () => '2026-07-28T00:00:01.000Z' },
      ids: {
        nextId: (() => {
          let sequence = 0
          return () => {
            sequence += 1
            return `event-${sequence}`
          }
        })(),
      },
    }
    await store.transact(run.workflowId, (unitOfWork) =>
      unitOfWork.appendEvents([
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'run.accepted',
            revision: run.revision,
            correlationId: run.commandId,
            payload: {},
          },
          dependencies,
        ),
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'run.preparing',
            revision: run.revision,
            correlationId: run.commandId,
            payload: {},
          },
          dependencies,
        ),
      ]),
    )

    const page = await store.transact(run.workflowId, (unitOfWork) => unitOfWork.readEvents(run.workflowId, 0, 1))
    expect(page).toEqual([
      expect.objectContaining({
        workflowSequence: 1,
        runSequence: 1,
        persistedAt: '2026-07-28T00:00:02.000Z',
        correlationId: run.commandId,
      }),
    ])
    await expect(
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.readEvents(run.workflowId, 1, 100)),
    ).resolves.toEqual([expect.objectContaining({ workflowSequence: 2, runSequence: 2 })])
    await expect(
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.getEventWatermark(run.workflowId)),
    ).resolves.toBe(2)
  })

  it('migrates version-one sequence events without inventing a new event identity', async () => {
    const { directory, store, run } = await fixture()
    const path = join(directory, 'generation-v2', `${encodeURIComponent(run.workflowId)}.json`)
    const legacy = JSON.parse(await readFile(path, 'utf8')) as {
      version: number
      events: Array<Record<string, unknown>>
    }
    legacy.version = 1
    legacy.events = [
      {
        eventId: 'legacy-event-1',
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'command.claimed',
        revision: run.revision,
        occurredAt: '2026-07-27T23:59:59.000Z',
        payload: { commandId: 'legacy-command-1' },
        sequence: 1,
      },
      {
        eventId: 'legacy-event-2',
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.accepted',
        revision: run.revision,
        occurredAt: '2026-07-28T00:00:00.000Z',
        payload: {},
        sequence: 2,
      },
    ]
    await import('../../persistence/atomicJson').then(({ atomicWriteJson }) => atomicWriteJson(path, legacy))

    await store.transact(run.workflowId, (unitOfWork) => unitOfWork.readEvents(run.workflowId, 0, 100))
    const migrated = JSON.parse(await readFile(path, 'utf8')) as {
      version: number
      events: Array<Record<string, unknown>>
    }
    expect(migrated.version).toBe(3)
    expect(migrated.events).toEqual([
      expect.objectContaining({
        eventId: 'legacy-event-1',
        workflowSequence: 1,
        runSequence: 1,
        persistedAt: '2026-07-27T23:59:59.000Z',
        correlationId: 'legacy-command-1',
      }),
      expect.objectContaining({
        eventId: 'legacy-event-2',
        workflowSequence: 2,
        runSequence: 2,
        persistedAt: '2026-07-28T00:00:00.000Z',
        correlationId: 'legacy-command-1',
      }),
    ])
    expect(migrated.events.every((event) => !('sequence' in event))).toBe(true)
  })

  it('migrates a version-two state without a routing sidecar to version three', async () => {
    const { directory, store, run } = await fixture()
    const path = join(directory, 'generation-v2', `${encodeURIComponent(run.workflowId)}.json`)
    const legacy = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    legacy.version = 2
    delete legacy.providerTaskRoutingSnapshots
    await import('../../persistence/atomicJson').then(({ atomicWriteJson }) => atomicWriteJson(path, legacy))

    await store.transact(run.workflowId, (unitOfWork) => unitOfWork.getRun(run.id))
    const migrated = JSON.parse(await readFile(path, 'utf8')) as {
      version: number
      providerTaskRoutingSnapshots?: unknown[]
    }
    expect(migrated).toMatchObject({ version: 3, providerTaskRoutingSnapshots: [] })
  })

  it('rejects cross-workflow append and query operations before persistence', async () => {
    const { store, run } = await fixture()
    const event = createGenerationRunEvent(
      {
        workflowId: 'workflow-other',
        nodeId: run.nodeId,
        runId: run.id,
        type: 'run.accepted',
        revision: run.revision,
        payload: {},
      },
      {
        clock: { now: () => '2026-07-28T00:00:01.000Z' },
        ids: { nextId: () => 'event-other' },
      },
    )
    await expect(store.transact(run.workflowId, (unitOfWork) => unitOfWork.appendEvents([event]))).rejects.toThrow(
      /another workflow/u,
    )
    await expect(
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.readEvents('workflow-other', 0, 100)),
    ).rejects.toThrow(/another workflow/u)
    await expect(
      store.transact(run.workflowId, (unitOfWork) => unitOfWork.getEventWatermark('workflow-other')),
    ).rejects.toThrow(/another workflow/u)
  })
})


it('provides a minimum read-only provider occupancy projection without transacting', async () => {
  const {store,run} = await fixture()
  const transact = vi.spyOn(store,'transact')
  expect(await store.listProviderConfigurationTaskReferences()).toEqual([expect.objectContaining({taskId:run.id,responsibility:'active_execution'})])
  expect(transact).not.toHaveBeenCalled()
})
