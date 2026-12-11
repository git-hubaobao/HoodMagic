import { describe, expect, it } from 'vitest'
import {
  assertRunArtifactInvariant,
  createGenerationArtifact,
  type GenerationArtifact,
  type RemoteAssetLink,
  upsertArtifactRemoteAssetLink,
} from './artifact'
import { reduceGenerationRun } from './reducers/runReducer'
import { createAcceptedGenerationRun, type GenerationRun } from './run'

const finalizingRun = (): GenerationRun => {
  const accepted = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      inputSnapshot: {},
      configurationSnapshot: {},
      submittedBy: 'user',
      expectedNodeRevision: 0,
    },
    1,
    { clock: { now: () => '2026-07-28T00:00:00.000Z' }, ids: { nextId: () => 'run-1' } },
  )
  return { ...accepted, status: 'finalizing' }
}

const artifact = (overrides: Partial<GenerationArtifact> = {}): GenerationArtifact => ({
  id: 'artifact-1',
  runId: 'run-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  role: 'image',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' },
  contentIdentity: 'sha256:artifact-1',
  metadata: { mimeType: 'image/png' },
  createdAt: '2026-07-28T00:00:01.000Z',
  ...overrides,
})

const remoteLink = (overrides: Partial<RemoteAssetLink> = {}): RemoteAssetLink => ({
  targetKey: 'target-1',
  targetKind: 'public_url',
  contentHash: 'a'.repeat(64),
  status: 'pending',
  createState: 'not_started',
  revision: 0,
  storage: {
    vendor: 'aliyun-oss',
    accountScope: 'account-scope-1',
    bucket: 'bucket-1',
    objectKey: `generated-images/sha256/aa/${'a'.repeat(64)}.png`,
  },
  updatedAt: '2026-07-28T00:00:03.000Z',
  ...overrides,
})

describe('generation artifact invariants', () => {
  it('creates artifact identity and time only through injected ports', () => {
    const created = createGenerationArtifact(
      {
        run: finalizingRun(),
        role: 'image',
        outputIndex: 0,
        isPrimary: true,
        locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/from-port' },
        contentIdentity: 'sha256:from-port',
        metadata: { mimeType: 'image/png' },
      },
      {
        clock: { now: () => '2030-01-01T00:00:00.000Z' },
        ids: { nextId: (scope) => `${scope}-from-port` },
      },
    )
    expect(created).toMatchObject({
      id: 'artifact-from-port',
      createdAt: '2030-01-01T00:00:00.000Z',
      remoteAssetLinks: [],
    })
  })

  it('accepts succeeded run artifacts with matching workflow, node, run and media identity', () => {
    const run = reduceGenerationRun(finalizingRun(), 0, {
      type: 'succeed',
      artifactIds: ['artifact-1'],
      at: '2026-07-28T00:00:02.000Z',
    })
    expect(() => assertRunArtifactInvariant(run, [artifact()])).not.toThrow()
  })

  it.each([{ workflowId: 'workflow-2' }, { nodeId: 'node-2' }, { runId: 'run-2' }, { mediaKind: 'video' as const }])(
    'rejects cross-scope artifacts: $workflowId$nodeId$runId$mediaKind',
    (override) => {
      const run = reduceGenerationRun(finalizingRun(), 0, {
        type: 'succeed',
        artifactIds: ['artifact-1'],
        at: '2026-07-28T00:00:02.000Z',
      })
      expect(() => assertRunArtifactInvariant(run, [artifact(override)])).toThrowError(/does not belong/u)
    },
  )

  it('rejects succeeded selection of unavailable or unrecognized artifacts', () => {
    const run = reduceGenerationRun(finalizingRun(), 0, {
      type: 'succeed',
      artifactIds: ['artifact-1'],
      at: '2026-07-28T00:00:02.000Z',
    })
    expect(() => assertRunArtifactInvariant(run, [artifact({ availability: 'missing' })])).toThrowError(/unavailable/u)
  })

  it('rejects signed or fragment-bearing persisted remote locators', () => {
    expect(() =>
      createGenerationArtifact(
        {
          run: finalizingRun(),
          role: 'image',
          outputIndex: 0,
          isPrimary: true,
          locator: { kind: 'remote_reference', url: 'https://media.example.test/output.png?signature=secret' },
          contentIdentity: 'sha256:remote',
          metadata: {},
        },
        {
          clock: { now: () => '2030-01-01T00:00:00.000Z' },
          ids: { nextId: () => 'artifact-remote' },
        },
      ),
    ).toThrowError(/query or fragment/u)
  })

  it('atomically appends and revises one scoped remote link without changing artifact identity', () => {
    const first = upsertArtifactRemoteAssetLink(artifact(), 'sha256:artifact-1', undefined, remoteLink())
    const second = upsertArtifactRemoteAssetLink(
      first,
      'sha256:artifact-1',
      0,
      remoteLink({
        status: 'ready',
        revision: 1,
        publicUrl: `https://cdn.example.test/${'a'.repeat(64)}.png`,
      }),
    )

    expect(second.id).toBe('artifact-1')
    expect(second.remoteAssetLinks).toHaveLength(1)
    expect(second.remoteAssetLinks?.[0]).toMatchObject({ status: 'ready', revision: 1 })
    expect(() =>
      upsertArtifactRemoteAssetLink(second, 'sha256:artifact-1', 0, remoteLink({ revision: 1 })),
    ).toThrowError(/revision conflict/u)
  })

  it('rejects content swaps, signed URLs, and bound provider links without exact remote identity', () => {
    expect(() => upsertArtifactRemoteAssetLink(artifact(), 'different-content', undefined, remoteLink())).toThrowError(
      /content identity changed/u,
    )
    expect(() =>
      upsertArtifactRemoteAssetLink(
        artifact(),
        'sha256:artifact-1',
        undefined,
        remoteLink({ publicUrl: 'https://cdn.example.test/object.png?signature=secret' }),
      ),
    ).toThrowError(/without credentials or query/u)
    expect(() =>
      upsertArtifactRemoteAssetLink(
        artifact(),
        'sha256:artifact-1',
        undefined,
        remoteLink({
          targetKind: 'provider_asset',
          status: 'ready',
          createState: 'bound',
        }),
      ),
    ).toThrowError(/requires a remote identity/u)
  })
})
