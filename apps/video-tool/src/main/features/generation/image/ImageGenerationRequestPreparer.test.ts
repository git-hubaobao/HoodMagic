import { createHash } from 'node:crypto'

import type { GenerationArtifact, GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import type { ImageArtifact, StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  ImageGenerationRequestPreparer,
  type ImageGenerationRequestPreparerDependencies,
} from './ImageGenerationRequestPreparer'
import { createMainImageExecutionConfiguration } from './ImageGenerationRequestPreparerSnapshot'

const now = '2026-07-28T00:00:00.000Z'
const hash = (character: string): string => character.repeat(64)
let validImageBytes: Uint8Array
let validMaskBytes: Uint8Array
let opaqueMaskBytes: Uint8Array
let mismatchedMaskBytes: Uint8Array
let jpegMaskBytes: Uint8Array

beforeAll(async () => {
  ;[validImageBytes, validMaskBytes, opaqueMaskBytes, mismatchedMaskBytes, jpegMaskBytes] = await Promise.all([
    sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer(),
    sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } },
    })
      .png()
      .toBuffer(),
    sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png()
      .toBuffer(),
    sharp({
      create: { width: 3, height: 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } },
    })
      .png()
      .toBuffer(),
    sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer(),
  ])
})

const binding = (
  artifactId = 'generation-artifact-1',
  runId = 'source-run-1',
  contentHash = hash('a'),
  contentIdentity = `sha256:${contentHash}`,
) => ({
  kind: 'generation_artifact' as const,
  origin: 'provider_generation' as const,
  artifactId,
  runId,
  contentIdentity,
  contentHash,
})

const configuration = (overrides: JsonObject = {}): JsonObject => ({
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
  count: 2,
  capabilities: {
    text_to_image: true,
    image_to_image: true,
    edit: true,
    variation: false,
  },
  ...overrides,
})

const run = (inputSnapshot: JsonObject, configurationSnapshot: JsonObject = configuration()): GenerationRun => ({
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  status: 'preparing',
  revision: 1,
  submissionSequence: 0,
  inputSnapshot,
  configurationSnapshot,
  submittedBy: 'user',
  expectedNodeRevision: 3,
  artifactIds: [],
  acceptedAt: now,
  updatedAt: now,
})

const prepareContext = (owner: GenerationRun) => ({
  run: owner,
  clock: { now: () => now },
  ids: { nextId: (scope: string) => `${scope}-1` },
  cancellation: { aborted: false, throwIfAborted: vi.fn() },
})

const generationArtifact = (
  id = 'generation-artifact-1',
  sourceRunId = 'source-run-1',
  contentHash = hash('a'),
  overrides: Partial<GenerationArtifact> = {},
): GenerationArtifact => ({
  id,
  runId: sourceRunId,
  workflowId: 'workflow-1',
  nodeId: 'source-node-1',
  mediaKind: 'image',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${id}` },
  contentIdentity: `sha256:${contentHash}`,
  metadata: {
    legacyArtifactId: `legacy-${id}`,
    contentHash,
    mimeType: 'image/png',
  },
  createdAt: now,
  legacyProjection: true,
  ...overrides,
})

const nativeGenerationArtifact = (
  id = 'native-generation-artifact-1',
  sourceRunId = 'source-run-1',
  contentHash = hash('a'),
): GenerationArtifact => ({
  id,
  runId: sourceRunId,
  workflowId: 'workflow-1',
  nodeId: 'source-node-1',
  mediaKind: 'image',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${contentHash}` },
  contentIdentity: `sha256:${contentHash}`,
  metadata: {
    storage: 'managed_local',
    contentHash,
    mimeType: 'image/png',
    width: 2,
    height: 2,
    sizeBytes: validImageBytes.byteLength,
    outputIndex: 0,
  },
  createdAt: now,
  remoteAssetLinks: [],
})

const legacyArtifact = (
  id = 'legacy-generation-artifact-1',
  contentHash = hash('a'),
  overrides: Partial<ImageArtifact> = {},
): ImageArtifact => ({
  id,
  taskId: 'legacy-task-1',
  outputId: 'legacy-output-1',
  outputIndex: 0,
  filePath: `C:/controlled/${id}.png`,
  fileUrl: `file:///C:/controlled/${id}.png`,
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  sizeBytes: 4_096,
  source: 'provider_base64',
  contentHash,
  contentIdentity: `sha256:${contentHash}`,
  promotions: [],
  createdAt: now,
  ...overrides,
})

const staged = (referenceId: string): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 4_096,
  width: 1024,
  height: 1024,
  expiresAt: '2026-07-28T01:00:00.000Z',
})

const setup = (generationArtifacts: readonly GenerationArtifact[] = [generationArtifact()]) => {
  const legacyArtifacts = new Map(
    generationArtifacts.flatMap((artifact) => {
      const legacyId = artifact.metadata.legacyArtifactId
      if (typeof legacyId !== 'string') return []
      return [
        [
          legacyId,
          legacyArtifact(legacyId, artifact.metadata.contentHash as string, {
            contentIdentity: artifact.contentIdentity,
          }),
        ] as const,
      ]
    }),
  )
  const dependencies = {
    generationArtifacts: {
      getRun: vi.fn(async (runId: string) => {
        const source = generationArtifacts.find((artifact) => artifact.runId === runId)
        return source
          ? ({
              ...run({}, {}),
              id: source.runId,
              workflowId: source.workflowId,
              nodeId: source.nodeId,
              mediaKind: source.mediaKind,
              status: 'succeeded',
              artifactIds: [source.id],
            } as GenerationRun)
          : undefined
      }),
      getArtifacts: vi.fn<(runId: string) => Promise<readonly GenerationArtifact[]>>(async () => generationArtifacts),
    },
    legacyArtifacts: {
      getArtifact: vi.fn(async (artifactId: string) => legacyArtifacts.get(artifactId)),
      readArtifact: vi.fn(async (artifact: ImageArtifact) =>
        artifact.id.includes('mask') ? validMaskBytes : validImageBytes,
      ),
    },
    staging: {
      stageArtifact: vi.fn(async (artifact: ImageArtifact) => staged(`staged-${artifact.id}`)),
      release: vi.fn(async () => undefined),
    },
  } satisfies ImageGenerationRequestPreparerDependencies
  return { dependencies, preparer: new ImageGenerationRequestPreparer(dependencies) }
}

describe('ImageGenerationRequestPreparer', () => {
  it.each(['text_to_image', 'image_to_image'] as const)(
    'prepares the registered Gemini snapshot for Canvas %s while retaining the reference contract',
    async (mode) => {
      const execution = createMainImageExecutionConfiguration({
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'google.gemini-images',
        contractVersion: 1,
        upstreamModel: 'gemini-3-pro-image-preview',
        capabilitySchemaId: 'google.gemini-image.v1',
        capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false },
      })
      expect(execution.capabilities).toMatchObject({ text_to_image: true, image_to_image: true, edit: false })
      const owner = run(
        { prompt: 'A blue cup', mode: mode === 'text_to_image' ? { type: mode } : { type: mode, input: binding() } },
        configuration({
          ...execution,
          size: '1536x2048',
          providerSize: '1536x2048',
          aspectRatio: '3:4',
          resolutionTier: '2k',
          count: 1,
          quality: 'auto',
        }),
      )
      const { dependencies, preparer } = setup()
      const output = await preparer.prepare(owner, prepareContext(owner))
      expect(output.request).toMatchObject({
        prompt: 'A blue cup',
        size: '1536x2048',
        count: 1,
        parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
        runtimeBinding: { adapterId: 'google.gemini-images', upstreamModel: 'gemini-3-pro-image-preview' },
      })
      if (mode === 'image_to_image') {
        expect(output.request.referenceImages).toHaveLength(1)
        expect(dependencies.staging.stageArtifact).toHaveBeenCalledTimes(1)
      } else expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
    },
  )

  it('keeps Gemini masked edits unavailable even when stale capability data advertises them', () => {
    const execution = createMainImageExecutionConfiguration({
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      providerConnectionId: 'connection-1',
      adapterId: 'google.gemini-images',
      contractVersion: 1,
      upstreamModel: 'gemini-3-pro-image-preview',
      capabilitySchemaId: 'google.gemini-image.v1',
      capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: true },
    })
    expect(execution.capabilities).toMatchObject({ image_to_image: true, edit: false })
  })

  it('compiles text-to-image without staging an input artifact', async () => {
    const owner = run({ prompt: 'A lighthouse in a storm', mode: { type: 'text_to_image' } })
    const { dependencies, preparer } = setup()
    await expect(preparer.prepare(owner, prepareContext(owner))).resolves.toEqual({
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
        prompt: 'A lighthouse in a storm',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
        origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'run-1' },
      },
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it('fails closed when a Main-authored image runtime binding snapshot is only partially present', async () => {
    const { providerConnectionId: _providerConnectionId, ...incomplete } = configuration()
    const owner = run({ prompt: 'A lighthouse in a storm', mode: { type: 'text_to_image' } }, incomplete)
    const { dependencies, preparer } = setup()

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_configuration_snapshot_invalid',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it('releases every prepared reference when the application discards before submit', async () => {
    const owner = run(
      {
        prompt: 'Edit with mask',
        mode: { type: 'edit', image: binding(), mask: binding('mask-artifact', 'mask-run') },
      },
      configuration({ count: 1 }),
    )
    const { dependencies, preparer } = setup([generationArtifact(), generationArtifact('mask-artifact', 'mask-run')])
    dependencies.staging.stageArtifact
      .mockResolvedValueOnce(staged('staged-image'))
      .mockResolvedValueOnce(staged('staged-mask'))
    const prepared = await preparer.prepare(owner, prepareContext(owner))

    await preparer.discard(prepared)

    expect(dependencies.staging.release).toHaveBeenCalledExactlyOnceWith(['staged-image', 'staged-mask'])
  })

  it.each([false, true])(
    'reopens durable mask inputs and retains only explicit edit sizing intent (%s)',
    async (explicit) => {
      const imageId = hash('d')
      const maskId = hash('e')
      const managed = (inputId: string, sizeBytes: number) => ({
        kind: 'managed_input' as const,
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        mimeType: 'image/png' as const,
        width: 2,
        height: 2,
        sizeBytes,
      })
      const image = managed(imageId, validImageBytes.byteLength)
      const mask = managed(maskId, validMaskBytes.byteLength)
      const owner = run(
        {
          prompt: 'Edit a durable input',
          mode: { type: 'edit', image, mask },
        },
        configuration({
          count: 1,
          size: '2048x1152',
          providerSize: '2048x1152',
          aspectRatio: '16:9',
          resolutionTier: '2k',
          ...(explicit ? { editSizeOverride: '2048x1152' } : {}),
        }),
      )
      const fixture = setup([])
      const read = vi.fn(async (descriptor: typeof image) =>
        descriptor.inputId === maskId ? validMaskBytes : validImageBytes,
      )
      const stageBytes = vi
        .fn()
        .mockResolvedValueOnce(staged('staged-managed-image'))
        .mockResolvedValueOnce(staged('staged-managed-mask'))
      const preparer = new ImageGenerationRequestPreparer({
        ...fixture.dependencies,
        managedInputs: { read },
        staging: { ...fixture.dependencies.staging, stageBytes },
      })

      const prepared = await preparer.prepare(owner, prepareContext(owner))
      expect(prepared).toMatchObject({
        request: {
          referenceImages: [{ referenceId: 'staged-managed-image' }],
          mask: { referenceId: 'staged-managed-mask' },
          editMode: 'masked_edit',
          count: 1,
        },
      })
      if (explicit)
        expect(prepared.request).toMatchObject({
          parameterSelection: { aspectRatio: '16:9', resolutionTier: '2k' },
          editSizeOverride: '2048x1152',
        })
      else {
        expect(prepared.request).not.toHaveProperty('parameterSelection')
        expect(prepared.request).not.toHaveProperty('editSizeOverride')
      }
      expect(read.mock.calls.map(([descriptor]) => descriptor.inputId)).toEqual([imageId, maskId])
      expect(stageBytes).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ bytes: validImageBytes, mimeType: 'image/png' }),
      )
      expect(stageBytes).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ bytes: validMaskBytes, mimeType: 'image/png' }),
      )
    },
  )

  it('reads durable managed descriptors through their Main-owned store receiver', async () => {
    const inputId = hash('d')
    const maskId = hash('e')
    const managed = (descriptorId: string, sizeBytes: number) => ({
      kind: 'managed_input' as const,
      inputId: descriptorId,
      contentHash: descriptorId,
      contentIdentity: `sha256:${descriptorId}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes,
    })
    const image = managed(inputId, validImageBytes.byteLength)
    const mask = managed(maskId, validMaskBytes.byteLength)
    const owner = run(
      { prompt: 'Edit a durable input', mode: { type: 'edit', image, mask } },
      configuration({ count: 1 }),
    )
    const fixture = setup([])
    const managedInputs = {
      read(this: unknown, descriptor: typeof image) {
        expect(this).toBe(managedInputs)
        expect(Object.keys(descriptor).sort()).toEqual([
          'contentHash',
          'contentIdentity',
          'height',
          'inputId',
          'mimeType',
          'sizeBytes',
          'width',
        ])
        return Promise.resolve(descriptor.inputId === maskId ? validMaskBytes : validImageBytes)
      },
    }
    const stageBytes = vi.fn(async () => staged('staged-managed-input'))
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      managedInputs,
      staging: { ...fixture.dependencies.staging, stageBytes },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).resolves.toMatchObject({
      request: {
        referenceImages: [{ referenceId: 'staged-managed-input' }],
        mask: { referenceId: 'staged-managed-input' },
      },
    })
    expect(stageBytes).toHaveBeenCalledTimes(2)
  })

  it('reports a closed storage category when the durable source input is missing', async () => {
    const imageId = hash('d')
    const managed = {
      kind: 'managed_input' as const,
      inputId: imageId,
      contentHash: imageId,
      contentIdentity: `sha256:${imageId}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: validImageBytes.byteLength,
    }
    const owner = run(
      { prompt: 'Edit a missing durable input', mode: { type: 'edit', image: managed, mask: managed } },
      configuration({ count: 1 }),
    )
    const fixture = setup([])
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      managedInputs: {
        read: vi.fn(async () => {
          throw Object.assign(new Error('private managed input missing'), { code: 'managed_image_input_missing' })
        }),
      },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_storage_unavailable',
    })
  })

  it('reports a closed integrity category when a durable source input fails binary validation', async () => {
    const imageId = hash('d')
    const managed = {
      kind: 'managed_input' as const,
      inputId: imageId,
      contentHash: imageId,
      contentIdentity: `sha256:${imageId}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: validImageBytes.byteLength,
    }
    const owner = run(
      { prompt: 'Edit an invalid durable input', mode: { type: 'edit', image: managed, mask: managed } },
      configuration({ count: 1 }),
    )
    const fixture = setup([])
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      managedInputs: { read: vi.fn(async () => new Uint8Array([0, 1, 2])) },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_integrity_invalid',
    })
  })

  it('reports a closed tamper category when the managed input store rejects the durable source', async () => {
    const imageId = hash('d')
    const managed = {
      kind: 'managed_input' as const,
      inputId: imageId,
      contentHash: imageId,
      contentIdentity: `sha256:${imageId}`,
      mimeType: 'image/png' as const,
      width: 2,
      height: 2,
      sizeBytes: validImageBytes.byteLength,
    }
    const owner = run(
      { prompt: 'Edit a protected durable input', mode: { type: 'edit', image: managed, mask: managed } },
      configuration({ count: 1 }),
    )
    const fixture = setup([])
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      managedInputs: {
        read: vi.fn(async () => {
          throw Object.assign(new Error('private storage integrity detail'), { code: 'managed_image_input_tampered' })
        }),
      },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_storage_tampered',
    })
  })

  it('resolves and stages the exact immutable artifact for image-to-image', async () => {
    const source = generationArtifact()
    const owner = run({
      prompt: 'Turn it into a watercolor',
      mode: { type: 'image_to_image', input: binding() },
    })
    const { dependencies, preparer } = setup([source])
    const prepared = await preparer.prepare(owner, prepareContext(owner))
    expect(prepared.request).toMatchObject({
      editMode: 'reference',
      referenceImages: [{ source: 'staged_file', referenceId: 'staged-legacy-generation-artifact-1' }],
    })
    expect(dependencies.generationArtifacts.getArtifacts).toHaveBeenCalledWith('source-run-1')
    expect(dependencies.staging.stageArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'legacy-generation-artifact-1',
        contentIdentity: source.contentIdentity,
      }),
    )
  })

  it('reads a native V2 artifact through its controlled content reader without consulting legacy identity', async () => {
    const contentHash = createHash('sha256').update(validImageBytes).digest('hex')
    const source = nativeGenerationArtifact('native-generation-artifact-1', 'source-run-1', contentHash)
    const owner = run({
      prompt: 'Turn it into a watercolor',
      mode: { type: 'image_to_image', input: binding(source.id, source.runId, contentHash) },
    })
    const fixture = setup([source])
    const stageBytes = vi.fn(async () => staged('staged-native-artifact'))
    const nativeArtifacts = { readArtifact: vi.fn(async () => validImageBytes) }
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      nativeArtifacts,
      staging: { ...fixture.dependencies.staging, stageBytes },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).resolves.toMatchObject({
      request: { referenceImages: [{ referenceId: 'staged-native-artifact' }], editMode: 'reference' },
    })
    expect(nativeArtifacts.readArtifact).toHaveBeenCalledExactlyOnceWith(source)
    expect(fixture.dependencies.legacyArtifacts.getArtifact).not.toHaveBeenCalled()
    expect(fixture.dependencies.staging.stageArtifact).not.toHaveBeenCalled()
    expect(stageBytes).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'native-generation-artifact-1.png',
        mimeType: 'image/png',
        bytes: validImageBytes,
      }),
    )
  })

  it('preserves the declared order for multiple immutable image inputs', async () => {
    const first = generationArtifact('generation-first', 'source-run-first', hash('a'))
    const second = generationArtifact('generation-second', 'source-run-second', hash('b'))
    const third = generationArtifact('generation-third', 'source-run-third', hash('c'))
    const owner = run({
      prompt: 'Blend three references',
      mode: {
        type: 'image_to_image',
        input: binding(first.id, first.runId, hash('a')),
        additionalInputs: [binding(second.id, second.runId, hash('b')), binding(third.id, third.runId, hash('c'))],
      },
    })
    const { dependencies, preparer } = setup([first, second, third])
    dependencies.generationArtifacts.getArtifacts.mockImplementation(async (runId) =>
      [first, second, third].filter((artifact) => artifact.runId === runId),
    )

    const prepared = await preparer.prepare(owner, prepareContext(owner))

    expect(prepared.request.referenceImages?.map((reference) => reference.referenceId)).toEqual([
      'staged-legacy-generation-first',
      'staged-legacy-generation-second',
      'staged-legacy-generation-third',
    ])
  })

  it('re-resolves an immutable asset identity and safely stages validated downloaded bytes', async () => {
    const contentHash = createHash('sha256').update(validImageBytes).digest('hex')
    const owner = run({
      prompt: 'Use the authoritative asset',
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId: 'asset-1',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
        },
      },
    })
    const fixture = setup([])
    const stageBytes = vi.fn(async () => staged('staged-asset-1'))
    const dependencies: ImageGenerationRequestPreparerDependencies = {
      ...fixture.dependencies,
      assets: {
        getAsset: vi.fn(async () => ({
          id: 'asset-1',
          name: 'asset.png',
          assetType: 'Image' as const,
          status: 'Active' as const,
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
          mimeType: 'image/png' as const,
          sizeBytes: validImageBytes.byteLength,
          remoteUrl: 'https://cdn.example.test/asset.png',
        })),
        download: vi.fn(async (_url, signal) => {
          expect(signal.aborted).toBe(false)
          return { bytes: validImageBytes }
        }),
      },
      staging: { ...fixture.dependencies.staging, stageBytes },
    }
    const preparer = new ImageGenerationRequestPreparer(dependencies)

    await expect(preparer.prepare(owner, prepareContext(owner))).resolves.toMatchObject({
      request: { referenceImages: [{ referenceId: 'staged-asset-1' }] },
    })
    expect(dependencies.assets?.getAsset).toHaveBeenCalledWith('asset-1')
    expect(stageBytes).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'asset.png', mimeType: 'image/png', bytes: expect.any(Uint8Array) }),
    )
  })

  it('rejects a remote uploaded asset whose downloaded bytes no longer match its durable hash before staging', async () => {
    const expectedHash = hash('a')
    const owner = run({
      prompt: 'Reject substituted uploaded input',
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId: 'asset-remote-1',
          contentIdentity: `sha256:${expectedHash}`,
          contentHash: expectedHash,
        },
      },
    })
    const fixture = setup([])
    const stageBytes = vi.fn(async () => staged('staged-remote-asset'))
    const preparer = new ImageGenerationRequestPreparer({
      ...fixture.dependencies,
      assets: {
        getAsset: vi.fn(async () => ({
          id: 'asset-remote-1',
          name: 'remote.png',
          assetType: 'Image' as const,
          status: 'Active' as const,
          contentIdentity: `sha256:${expectedHash}`,
          contentHash: expectedHash,
          mimeType: 'image/png' as const,
          sizeBytes: validImageBytes.byteLength,
          remoteUrl: 'https://canvas-assets.example.test/input/remote.png',
        })),
        download: vi.fn(async () => ({ bytes: validImageBytes })),
      },
      staging: { ...fixture.dependencies.staging, stageBytes },
    })

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_unavailable',
    })
    expect(stageBytes).not.toHaveBeenCalled()
  })

  it('accepts legacy artifacts only through the explicit read-only compatibility binding', async () => {
    const legacy = legacyArtifact('legacy-direct', hash('d'))
    const owner = run({
      prompt: 'Use a legacy artifact',
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'legacy_artifact',
          legacyArtifactId: legacy.id,
          contentIdentity: legacy.contentIdentity,
          contentHash: legacy.contentHash,
        },
      },
    })
    const fixture = setup([])
    fixture.dependencies.legacyArtifacts.getArtifact.mockResolvedValueOnce(legacy)

    await expect(fixture.preparer.prepare(owner, prepareContext(owner))).resolves.toMatchObject({
      request: { referenceImages: [{ referenceId: 'staged-legacy-direct' }] },
    })
    expect(fixture.dependencies.generationArtifacts.getArtifacts).not.toHaveBeenCalled()
  })

  it('compiles an edit image and mask in stable image-then-mask order', async () => {
    const image = generationArtifact('generation-image', 'source-run-image', hash('b'))
    const mask = generationArtifact('generation-mask', 'source-run-mask', hash('c'))
    const owner = run(
      {
        prompt: 'Replace the masked sky',
        mode: {
          type: 'edit',
          image: binding(image.id, image.runId, hash('b')),
          mask: binding(mask.id, mask.runId, hash('c')),
        },
      },
      configuration({ count: 1, editSizeOverride: '512x512' }),
    )
    const { dependencies, preparer } = setup([image, mask])
    dependencies.generationArtifacts.getArtifacts.mockImplementation(async (runId) =>
      [image, mask].filter((artifact) => artifact.runId === runId),
    )
    const prepared = await preparer.prepare(owner, prepareContext(owner))
    expect(prepared.request).toMatchObject({
      count: 1,
      editMode: 'masked_edit',
      editSizeOverride: '512x512',
      referenceImages: [{ referenceId: 'staged-legacy-generation-image' }],
      mask: { referenceId: 'staged-legacy-generation-mask' },
    })
    expect(dependencies.staging.stageArtifact.mock.calls.map(([artifact]) => artifact.id)).toEqual([
      'legacy-generation-image',
      'legacy-generation-mask',
    ])
  })

  it.each([
    {
      name: 'non-PNG bytes',
      bytes: () => jpegMaskBytes,
      message: 'Image edit mask must be a PNG image',
    },
    {
      name: 'no alpha channel',
      bytes: () => opaqueMaskBytes,
      message: 'Image edit mask must contain an alpha channel',
    },
    {
      name: 'dimensions differ from source',
      bytes: () => mismatchedMaskBytes,
      message: 'Image edit mask dimensions must match the source image',
    },
  ])('rejects a mask whose $name before staging with a safe mask category', async ({ bytes }) => {
    const image = generationArtifact('generation-image', 'source-run-image', hash('b'))
    const mask = generationArtifact('generation-mask', 'source-run-mask', hash('c'))
    const owner = run(
      {
        prompt: 'Replace the masked sky',
        mode: {
          type: 'edit',
          image: binding(image.id, image.runId, hash('b')),
          mask: binding(mask.id, mask.runId, hash('c')),
        },
      },
      configuration({ count: 1 }),
    )
    const { dependencies, preparer } = setup([image, mask])
    dependencies.generationArtifacts.getArtifacts.mockImplementation(async (runId) =>
      [image, mask].filter((artifact) => artifact.runId === runId),
    )
    dependencies.legacyArtifacts.readArtifact.mockImplementation(async (artifact) =>
      artifact.id.includes('mask') ? bytes() : validImageBytes,
    )

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_edit_mask_invalid',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it('rolls back an already staged image when mask staging fails', async () => {
    const image = generationArtifact('generation-image', 'source-run-image', hash('b'))
    const mask = generationArtifact('generation-mask', 'source-run-mask', hash('c'))
    const owner = run(
      {
        prompt: 'Replace the masked sky',
        mode: {
          type: 'edit',
          image: binding(image.id, image.runId, hash('b')),
          mask: binding(mask.id, mask.runId, hash('c')),
        },
      },
      configuration({ count: 1 }),
    )
    const { dependencies, preparer } = setup([image, mask])
    dependencies.generationArtifacts.getArtifacts.mockImplementation(async (runId) =>
      [image, mask].filter((artifact) => artifact.runId === runId),
    )
    dependencies.staging.stageArtifact
      .mockResolvedValueOnce(staged('staged-image'))
      .mockRejectedValueOnce(new Error('mask staging failed'))

    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_staging_failed',
    })
    expect(dependencies.staging.release).toHaveBeenCalledWith(['staged-image'])
  })

  it('rolls back a staged artifact when cancellation arrives during prepare', async () => {
    const owner = run({
      prompt: 'Turn it into a watercolor',
      mode: { type: 'image_to_image', input: binding() },
    })
    const { dependencies, preparer } = setup()
    const cancellation = { aborted: false, throwIfAborted: vi.fn() }
    cancellation.throwIfAborted
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error('cancelled during staging')
      })

    await expect(
      preparer.prepare(owner, {
        ...prepareContext(owner),
        cancellation,
      }),
    ).rejects.toThrow('cancelled during staging')
    expect(dependencies.staging.release).toHaveBeenCalledWith(['staged-legacy-generation-artifact-1'])
  })

  it('reports a closed cleanup category when rollback fails', async () => {
    const owner = run({
      prompt: 'Turn it into a watercolor',
      mode: { type: 'image_to_image', input: binding() },
    })
    const { dependencies, preparer } = setup()
    const cancellation = { aborted: false, throwIfAborted: vi.fn() }
    cancellation.throwIfAborted
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error('cancelled during staging')
      })
    dependencies.staging.release.mockRejectedValueOnce(new Error('rollback failed'))

    await expect(
      preparer.prepare(owner, {
        ...prepareContext(owner),
        cancellation,
      }),
    ).rejects.toMatchObject({ code: 'image_input_cleanup_failed' })
  })

  it('rejects variation while the compatibility transport has no distinct variation protocol', async () => {
    const owner = run(
      {
        prompt: 'Create a variation',
        mode: { type: 'variation', image: binding() },
      },
      configuration({
        capabilities: {
          text_to_image: true,
          image_to_image: true,
          edit: true,
          variation: true,
        },
      }),
    )
    const { dependencies, preparer } = setup()
    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_mode_unsupported',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it('uses catalog capabilities and rejects unsupported modes before staging', async () => {
    const owner = run(
      {
        prompt: 'Turn it into a watercolor',
        mode: { type: 'image_to_image', input: binding() },
      },
      configuration({
        capabilities: {
          text_to_image: true,
          image_to_image: false,
          edit: false,
          variation: false,
        },
      }),
    )
    const { dependencies, preparer } = setup()
    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_mode_unsupported',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'extra input field',
      owner: run({ prompt: 'Generate', mode: { type: 'text_to_image' }, unknown: true }),
      code: 'image_input_snapshot_invalid',
    },
    {
      name: 'extra binding field',
      owner: run({
        prompt: 'Generate',
        mode: { type: 'image_to_image', input: { ...binding(), locator: 'file:///secret.png' } },
      }),
      code: 'image_input_snapshot_invalid',
    },
    {
      name: 'mixed capability schema',
      owner: run(
        { prompt: 'Generate', mode: { type: 'text_to_image' } },
        configuration({
          capabilities: {
            text_to_image: true,
            image_to_image: true,
            edit: true,
            variation: false,
            textToImage: true,
          },
        }),
      ),
      code: 'image_mode_unsupported',
    },
  ])('fails closed for $name with a safe preparation category', async ({ owner, code }) => {
    const { preparer } = setup()
    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({ code })
  })

  it.each([
    {
      name: 'content identity drift',
      source: generationArtifact('generation-artifact-1', 'source-run-1', hash('a'), {
        contentIdentity: `sha256:${hash('d')}`,
      }),
    },
    {
      name: 'content hash drift',
      source: generationArtifact('generation-artifact-1', 'source-run-1', hash('d')),
    },
    {
      name: 'foreign workflow',
      source: generationArtifact('generation-artifact-1', 'source-run-1', hash('a'), {
        workflowId: 'other-workflow',
      }),
    },
    {
      name: 'missing local projection',
      source: generationArtifact('generation-artifact-1', 'source-run-1', hash('a'), {
        metadata: { contentHash: hash('a') },
      }),
    },
    {
      name: 'non-legacy artifact carrying compatibility metadata',
      source: generationArtifact('generation-artifact-1', 'source-run-1', hash('a'), {
        legacyProjection: false,
      }),
    },
  ])('rejects $name before transport staging with a safe input category', async ({ source }) => {
    const owner = run({
      prompt: 'Turn it into a watercolor',
      mode: { type: 'image_to_image', input: binding() },
    })
    const { dependencies, preparer } = setup([source])
    await expect(preparer.prepare(owner, prepareContext(owner))).rejects.toMatchObject({
      code: 'image_input_unavailable',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'run id',
      contextRun: (owner: GenerationRun) => ({ ...owner, id: 'other-run' }),
    },
    {
      name: 'workflow',
      contextRun: (owner: GenerationRun) => ({ ...owner, workflowId: 'other-workflow' }),
    },
    {
      name: 'revision',
      contextRun: (owner: GenerationRun) => ({ ...owner, revision: owner.revision + 1 }),
    },
  ])('rejects a prepare context with a mismatched $name', async ({ contextRun }) => {
    const owner = run({ prompt: 'Generate', mode: { type: 'text_to_image' } })
    const { dependencies, preparer } = setup()
    await expect(
      preparer.prepare(owner, {
        ...prepareContext(owner),
        run: contextRun(owner),
      }),
    ).rejects.toThrow('Prepare context does not match generation run')
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'masked multi-output',
      config: configuration({ count: 2 }),
    },
    {
      name: 'edit override without mask',
      config: configuration({ editSizeOverride: '512x512' }),
      mode: { type: 'edit', image: binding() },
    },
  ])('rejects $name before staging with a safe configuration category', async ({ config, mode }) => {
    const owner = run({
      prompt: 'Edit',
      mode: mode ?? { type: 'edit', image: binding(), mask: binding() },
    })
    const { dependencies, preparer } = setup()
    const configured = { ...owner, configurationSnapshot: config }
    await expect(preparer.prepare(configured, prepareContext(configured))).rejects.toMatchObject({
      code: 'image_edit_configuration_invalid',
    })
    expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
  })
})

it.each([['kling.image-expand','image-expand'],['kling.subject-completion','subject-completion']])('admits the real model-less image reference service %s', (adapterId,upstreamModel)=>{
 const result=createMainImageExecutionConfiguration({providerProfileId:'profile',providerConnectionId:'connection',modelConfigId:'service',adapterId,upstreamModel,contractVersion:1,capabilitySchemaId:'image',capabilityValues:{textToImage:false,referenceImage:true,maskedEdit:false}})
 expect(result.capabilities).toEqual({text_to_image:false,image_to_image:true,edit:false,variation:false})
})

describe('native video-to-image preparation',()=>{
 const receipt='37f8e64e-0121-43d1-adef-427e912f02ed'
 const execution=(adapterId='google.gemini-interactions',upstreamModel='gemini-3.1-flash-image')=>createMainImageExecutionConfiguration({providerProfileId:'profile-1',modelConfigId:'model-1',providerConnectionId:'connection-1',adapterId,contractVersion:1,upstreamModel,capabilitySchemaId:'fixture',capabilityValues:{textToImage:true,referenceImage:true,maskedEdit:false}})
 it('admits only exact two official native models and retains the historical four modes',()=>{
  expect(execution().capabilities.video_to_image).toBe(true)
  expect(execution('google.gemini-interactions','gemini-3.1-flash-lite-image').capabilities.video_to_image).toBe(true)
  for(const [adapter,model] of [['google.gemini-images','gemini-3.1-flash-image'],['google.gemini-interactions','gemini-3-pro-image-preview'],['moyu.images','gemini-3.1-flash-image']])expect(execution(adapter,model).capabilities.video_to_image).not.toBe(true)
 })
 it('freezes the opaque video identity without staging a fake image',async()=>{
  const owner=run({prompt:'Draw the turning point',mode:{type:'video_to_image',videoInputReceipt:receipt}},configuration({...execution(),count:1,quality:'auto',advancedOptions:{videoInputReceipt:receipt}}))
  const {preparer,dependencies}=setup(),prepared=await preparer.prepare(owner,prepareContext(owner))
  expect(prepared.request.advancedOptions?.videoInputReceipt).toBe(receipt);expect(prepared.request.referenceImages).toBeUndefined();expect(dependencies.staging.stageArtifact).not.toHaveBeenCalled()
 })
 it('rejects forged mode/config receipts and cannot disguise video as text-to-image',async()=>{
  for(const mode of [{type:'video_to_image',videoInputReceipt:'47f8e64e-0121-43d1-adef-427e912f02ed'},{type:'text_to_image'}]){
   const owner=run({prompt:'Draw',mode},configuration({...execution(),count:1,quality:'auto',advancedOptions:{videoInputReceipt:receipt}}))
   await expect(setup().preparer.prepare(owner,prepareContext(owner))).rejects.toMatchObject({code:'image_input_snapshot_invalid'})
  }
 })
})
