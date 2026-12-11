import type {
  AdoptGenerationProviderBindingInput,
  GenerationArtifact,
  GenerationExecutor,
  GenerationRun,
} from '@hoodmagic/generation-core'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import type { ImageArtifactMaterializer } from './ImageArtifactMaterializer'
import { IMAGE_TASK_BINDING_PROVIDER, ImageGenerationExecutor } from './ImageGenerationExecutor'
import {
  type ImageGenerationRuntimeRegistrationDependencies,
  registerImageGenerationRuntime,
} from './registerImageGenerationRuntime'

const now = '2026-07-28T00:00:00.000Z'
const contentHash = 'a'.repeat(64)
const contentIdentity = `sha256:${contentHash}`

const run = (status: GenerationRun['status'], binding = false): GenerationRun => ({
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  status,
  revision: 1,
  submissionSequence: 0,
  inputSnapshot: {
    prompt: 'Turn it into a watercolor',
    mode: {
      type: 'image_to_image',
      input: {
        kind: 'generation_artifact',
        origin: 'provider_generation',
        artifactId: 'artifact-1',
        runId: 'source-run-1',
        contentIdentity,
        contentHash,
      },
    },
  },
  configurationSnapshot: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    providerConnectionId: 'connection-1',
    adapterId: 'openai.images',
    contractVersion: 1,
    upstreamModel: 'gpt-image-1',
    capabilityFingerprint: 'a'.repeat(64),
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    capabilities: {
      text_to_image: true,
      image_to_image: true,
      edit: true,
      variation: false,
    },
  },
  submittedBy: 'user',
  expectedNodeRevision: 3,
  artifactIds: [],
  ...(binding
    ? {
        providerBinding: {
          provider: IMAGE_TASK_BINDING_PROVIDER,
          accountScope: 'profile-1',
          providerTaskId: 'task-1',
          boundAt: now,
        },
      }
    : {}),
  acceptedAt: now,
  updatedAt: now,
})

const sourceArtifact = (): GenerationArtifact => ({
  id: 'artifact-1',
  runId: 'source-run-1',
  workflowId: 'workflow-1',
  nodeId: 'source-node-1',
  mediaKind: 'image',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  origin: 'provider_generation',
  locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' },
  contentIdentity,
  metadata: {
    legacyArtifactId: 'legacy-artifact-1',
    contentHash,
    mimeType: 'image/png',
  },
  createdAt: now,
  legacyProjection: true,
})

const legacyArtifact = (): ImageArtifact => ({
  id: 'legacy-artifact-1',
  taskId: 'task-1',
  outputId: 'legacy-output-1',
  outputIndex: 0,
  filePath: 'C:/controlled/legacy-artifact-1.png',
  fileUrl: 'file:///C:/controlled/legacy-artifact-1.png',
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  sizeBytes: 4_096,
  source: 'provider_base64',
  contentHash,
  contentIdentity,
  promotions: [],
  createdAt: now,
})

const task = (owner: GenerationRun, status: ImageTask['status'] = 'queued'): ImageTask => ({
  id: 'task-1',
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    runtimeBinding: {
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      providerConnectionId: 'connection-1',
      adapterId: 'openai.images',
      contractVersion: 1,
      upstreamModel: 'gpt-image-1',
      capabilityFingerprint: 'a'.repeat(64),
    },
    upstreamModelSnapshot: 'image-model-1',
    configurationFingerprint: 'configuration-fingerprint',
    prompt: 'Turn it into a watercolor',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: {
      kind: 'workflow',
      workflowId: owner.workflowId,
      nodeId: owner.nodeId,
      runId: owner.id,
    },
  },
  createdAt: now,
  updatedAt: now,
})

const context = (owner: GenerationRun) => ({
  run: owner,
  clock: { now: () => now },
  ids: { nextId: (scope: string) => `${scope}-1` },
  cancellation: { aborted: false, throwIfAborted: vi.fn() },
})

const artifactMaterializer = () =>
  ({
    materialize: vi.fn(
      async (
        owner: GenerationRun,
        candidates: readonly import('./ImageArtifactMaterializer').ImageArtifactMaterializationCandidate[],
      ): Promise<readonly GenerationArtifact[]> =>
        Object.freeze(
          [...candidates]
            .sort((left, right) => left.outputIndex - right.outputIndex)
            .map((candidate, index) =>
              Object.freeze({
                id: `native-artifact-${candidate.outputIndex}`,
                runId: owner.id,
                workflowId: owner.workflowId,
                nodeId: owner.nodeId,
                mediaKind: 'image' as const,
                role: index === 0 ? 'primary' : 'alternate',
                outputIndex: candidate.outputIndex,
                isPrimary: index === 0,
                availability: 'available' as const,
                locator: {
                  kind: 'controlled_local' as const,
                  url: `hoodmagic-image://generation-content/${candidate.content.contentHash}`,
                },
                contentIdentity: candidate.content.contentIdentity,
                metadata: {
                  storage: 'managed_local',
                  contentHash: candidate.content.contentHash,
                  mimeType: candidate.content.mimeType,
                  width: candidate.content.width ?? 1,
                  height: candidate.content.height ?? 1,
                  sizeBytes: candidate.content.sizeBytes,
                  outputIndex: candidate.outputIndex,
                },
                createdAt: now,
                remoteAssetLinks: [],
              }),
            ),
        ),
    ),
    readArtifact: vi.fn(async () => new Uint8Array([1])),
  }) satisfies Pick<ImageArtifactMaterializer, 'materialize' | 'readArtifact'>

const setup = () => {
  const owner = run('submitting')
  const registered: GenerationExecutor<unknown>[] = []
  const hooks: Array<() => Promise<void>> = []
  const host = {
    queries: {
      getRun: vi.fn(async (runId: string) =>
        runId === 'source-run-1'
          ? ({
              ...owner,
              id: 'source-run-1',
              nodeId: 'source-node-1',
              status: 'succeeded' as const,
              artifactIds: ['artifact-1'],
            } satisfies GenerationRun)
          : (owner as GenerationRun | undefined),
      ),
      getArtifacts: vi.fn(async () => [sourceArtifact()] as readonly GenerationArtifact[]),
    },
    registerExecutor: vi.fn((executor: GenerationExecutor<unknown>) => {
      registered.push(executor)
    }),
    registerPreRecoveryHook: vi.fn((hook: () => Promise<void>) => {
      hooks.push(hook)
    }),
    adoptProviderBinding: vi.fn(async (_input: AdoptGenerationProviderBindingInput) => ({
      ...owner,
      status: 'queued' as const,
      providerBinding: {
        provider: IMAGE_TASK_BINDING_PROVIDER,
        accountScope: 'profile-1',
        providerTaskId: 'task-1',
        boundAt: now,
      },
    })),
  }
  const coordinator = {
    create: vi.fn(async () => task(owner)),
    cancel: vi.fn(async () => task(owner, 'cancelled')),
    list: vi.fn(async () => [task(owner)] as readonly ImageTask[]),
  }
  const dataStore = {
    read: vi.fn(async () => ({ imageArtifacts: [legacyArtifact()] as readonly ImageArtifact[] })),
  }
  const readArtifact = vi.fn(async () => new Uint8Array([1]))
  const staging = {
    stageArtifact: vi.fn(async () => ({
      source: 'staged_file' as const,
      referenceId: 'staged-reference-1',
      name: 'reference.png',
      mimeType: 'image/png' as const,
      size: 4_096,
      width: 1024,
      height: 1024,
      expiresAt: '2026-07-28T01:00:00.000Z',
    })),
    release: vi.fn(async () => undefined),
  }
  const dependencies = {
    host,
    resolveRuntimeBinding: vi.fn(async () => ({
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      providerConnectionId: 'connection-1',
      adapterId: 'openai.images' as const,
      contractVersion: 1 as const,
      upstreamModel: 'gpt-image-1',
      capabilityFingerprint: 'a'.repeat(64),
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
    })),
    coordinator,
    dataStore,
    readArtifact,
    staging,
    artifactMaterializer: artifactMaterializer(),
  } satisfies ImageGenerationRuntimeRegistrationDependencies
  return { coordinator, dataStore, dependencies, hooks, host, owner, readArtifact, registered, staging }
}

describe('registerImageGenerationRuntime', () => {
  it('registers one real executor and one pre-recovery binding adoption hook', async () => {
    const { coordinator, dependencies, hooks, host, registered } = setup()
    const executor = registerImageGenerationRuntime(dependencies)
    expect(executor).toBeInstanceOf(ImageGenerationExecutor)
    expect(registered).toEqual([executor])
    expect(host.registerExecutor).toHaveBeenCalledTimes(1)
    expect(host.registerPreRecoveryHook).toHaveBeenCalledTimes(1)

    await expect(hooks[0]?.()).resolves.toBeUndefined()
    expect(coordinator.list).toHaveBeenCalledTimes(1)
    expect(host.adoptProviderBinding).toHaveBeenCalledWith({
      workflowId: 'workflow-1',
      runId: 'run-1',
      provider: IMAGE_TASK_BINDING_PROVIDER,
      accountScope: 'profile-1',
      providerTaskId: 'task-1',
    })
  })

  it('wires host artifacts and the current legacy store into real prepare staging', async () => {
    const { dependencies, host, owner, staging } = setup()
    const executor = registerImageGenerationRuntime(dependencies)
    const prepared = await executor.prepare(context(owner))
    expect(host.queries.getArtifacts).toHaveBeenCalledWith('source-run-1')
    expect(staging.stageArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'legacy-artifact-1', contentIdentity }),
    )
    expect(prepared.request).toMatchObject({
      editMode: 'reference',
      referenceImages: [{ source: 'staged_file', referenceId: 'staged-reference-1' }],
    })
  })

  it('reads materialized outputs from durable data on every reconcile instead of caching file state', async () => {
    const { coordinator, dataStore, dependencies, readArtifact } = setup()
    const owner = run('running', true)
    coordinator.list.mockResolvedValueOnce([
      {
        ...task(owner, 'succeeded'),
        result: { artifactIds: ['legacy-artifact-1'] },
        finishedAt: now,
      },
    ])
    const executor = registerImageGenerationRuntime(dependencies)
    const reconciled = await executor.reconcile(owner, context(owner))
    expect(reconciled).toMatchObject({
      status: 'provider_succeeded',
      artifacts: [
        {
          id: 'native-artifact-0',
          runId: 'run-1',
          locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${contentHash}` },
        },
      ],
    })
    expect(dataStore.read).toHaveBeenCalledTimes(1)
    expect(readArtifact).toHaveBeenCalledWith(expect.objectContaining({ id: 'legacy-artifact-1' }))
    expect(JSON.stringify(reconciled.artifacts)).not.toMatch(/legacyArtifactId|legacyTaskId/u)
  })
})
