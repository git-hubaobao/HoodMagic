import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { GenerationRun } from '@hoodmagic/generation-core'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { freezeImageOutputContract } from '../../../images/imageOutputContract'
import { validateImageBinary } from '../../../images/validateImageBinary'
import {
  type ImageArtifactMaterializationCandidate,
  ImageArtifactMaterializer,
  ImageArtifactMaterializerError,
  toControlledNativeImageContentUrl,
} from './ImageArtifactMaterializer'
import { ManagedImageInputStore } from './ManagedImageInputStore'

const now = '2026-07-31T00:00:00.000Z'
const temporaryDirectories: string[] = []
const testTemporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')

type ImageOutputFixtureDimensions = Readonly<{
  width: number
  height: number
}>

const requestedPortrait2k: ImageOutputFixtureDimensions = Object.freeze({ width: 1536, height: 2048 })
const returnedLandscapeMismatch: ImageOutputFixtureDimensions = Object.freeze({ width: 1536, height: 1024 })
const returnedPortraitInsufficient: ImageOutputFixtureDimensions = Object.freeze({ width: 768, height: 1024 })

const createDecodablePngFixture = async ({ width, height }: ImageOutputFixtureDimensions): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 14, g: 70, b: 105, alpha: 1 },
    },
  })
    .png()
    .toBuffer()

const imageRun = (): GenerationRun => ({
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'image-node-1',
  mediaKind: 'image',
  status: 'finalizing',
  revision: 3,
  submissionSequence: 0,
  inputSnapshot: { prompt: 'A lighthouse in a storm' },
  configurationSnapshot: { modelConfigId: 'image-model-1' },
  submittedBy: 'user',
  expectedNodeRevision: 2,
  artifactIds: [],
  acceptedAt: now,
  updatedAt: now,
})

const outputContract = (request: Record<string, unknown> = {}) =>
  freezeImageOutputContract({
    request: {
      size: '1536x2048',
      ...request,
    },
  } as never)

const context = () => {
  let sequence = 0
  return {
    clock: { now: () => now },
    ids: { nextId: (scope: 'artifact' | 'event' | 'run' | 'selection') => `${scope}-${++sequence}` },
    cancellation: { aborted: false, throwIfAborted: vi.fn() },
  }
}

const candidate = async (
  bytes: Uint8Array,
  outputIndex: number,
  revisedPrompt?: string,
): Promise<ImageArtifactMaterializationCandidate> => {
  const validated = await validateImageBinary(bytes)
  const contentHash = createHash('sha256').update(validated.bytes).digest('hex')
  return Object.freeze({
    outputIndex,
    bytes,
    content: Object.freeze({
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      width: validated.width,
      height: validated.height,
      ...(revisedPrompt === undefined ? {} : { revisedPrompt }),
    }),
  })
}

const createHarness = async () => {
  await mkdir(testTemporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(testTemporaryRoot, 'hoodmagic-native-image-artifact-'))
  temporaryDirectories.push(directory)
  const contentStore = new ManagedImageInputStore(directory)
  return {
    directory,
    contentStore,
    materializer: new ImageArtifactMaterializer({ contentStore }),
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })))
})

describe('ImageArtifactMaterializer', () => {
  let png: Buffer
  let webp: Buffer

  beforeAll(async () => {
    const source = sharp({
      create: { width: 4, height: 3, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    })
    ;[png, webp] = await Promise.all([source.clone().png().toBuffer(), source.clone().webp().toBuffer()])
  })

  it('validates every output before storage and publishes no artifact for invalid bytes', async () => {
    const { contentStore, materializer } = await createHarness()
    const contentHash = createHash('sha256')
      .update(new Uint8Array([0, 1, 2]))
      .digest('hex')
    const invalid: ImageArtifactMaterializationCandidate = {
      outputIndex: 0,
      bytes: new Uint8Array([0, 1, 2]),
      content: {
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
        mimeType: 'image/png',
        sizeBytes: 3,
      },
    }

    await expect(materializer.materialize(imageRun(), [invalid], context(), outputContract())).rejects.toEqual(
      new ImageArtifactMaterializerError('image_artifact_content_invalid'),
    )
    await expect(readdir(contentStore.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    ['wrong aspect ratio', returnedLandscapeMismatch],
    ['matching ratio with insufficient pixels', returnedPortraitInsufficient],
  ] as const)('saves a %s output using actual dimensions', async (_name, dimensions) => {
    const { contentStore, materializer } = await createHarness()
    const source = await candidate(await createDecodablePngFixture(dimensions), 0)

    const error = await materializer
      .materialize(imageRun(), [source], context(), outputContract())
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject([{ metadata: { width: dimensions.width, height: dimensions.height } }])
    expect(await readdir(contentStore.directory)).toHaveLength(1)
  })

  it('materializes an exact fixed-size output', async () => {
    const { materializer } = await createHarness()
    const source = await candidate(await createDecodablePngFixture(requestedPortrait2k), 0)

    const artifacts = await materializer.materialize(imageRun(), [source], context(), outputContract())

    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]?.metadata).toMatchObject({
      width: requestedPortrait2k.width,
      height: requestedPortrait2k.height,
    })
  })

  it('does not invent the general request size for a masked edit with no sent size', async () => {
    const { materializer } = await createHarness()
    const source = await candidate(await createDecodablePngFixture(returnedLandscapeMismatch), 0)

    await expect(
      materializer.materialize(imageRun(), [source], context(), outputContract({ editMode: 'masked_edit' })),
    ).resolves.toHaveLength(1)
  })

  it('persists a content-addressed native artifact with safe metadata only', async () => {
    const { materializer } = await createHarness()
    const source = await candidate(png, 0, 'A revised lighthouse prompt')

    const [artifact] = await materializer.materialize(imageRun(), [source], context(), outputContract({ size: '4x3' }))
    if (!artifact) throw new Error('Expected one materialized artifact.')

    expect(artifact).toEqual({
      id: 'artifact-1',
      runId: 'run-1',
      workflowId: 'workflow-1',
      nodeId: 'image-node-1',
      mediaKind: 'image',
      origin: 'provider_generation',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: toControlledNativeImageContentUrl(source.content.contentHash) },
      contentIdentity: source.content.contentIdentity,
      metadata: {
        storage: 'managed_local',
        contentHash: source.content.contentHash,
        mimeType: 'image/png',
        width: 4,
        height: 3,
        sizeBytes: png.byteLength,
        outputIndex: 0,
        revisedPrompt: 'A revised lighthouse prompt',
      },
      createdAt: now,
      remoteAssetLinks: [],
    })
    const durableMetadata = JSON.stringify(artifact.metadata)
    expect(durableMetadata).not.toMatch(
      /legacyArtifactId|legacyTaskId|taskId|artifactId|outputId|https?:\/\/|authorization|credential|token|signedUrl/u,
    )
    await expect(materializer.readArtifact(artifact)).resolves.toEqual(png)
  })

  it('orders multiple outputs by output index and derives primary selection deterministically', async () => {
    const { materializer } = await createHarness()
    const high = await candidate(webp, 2)
    const low = await candidate(png, 0)

    const artifacts = await materializer.materialize(
      imageRun(),
      [high, low],
      context(),
      outputContract({ size: '4x3' }),
    )

    expect(artifacts.map((artifact) => [artifact.id, artifact.outputIndex, artifact.role, artifact.isPrimary])).toEqual(
      [
        ['artifact-1', 0, 'primary', true],
        ['artifact-2', 2, 'alternate', false],
      ],
    )
    expect(artifacts.map((artifact) => artifact.contentIdentity)).toEqual([
      low.content.contentIdentity,
      high.content.contentIdentity,
    ])
  })

  it('reads the same native artifact after a restart from persisted identity and metadata', async () => {
    const { directory, materializer } = await createHarness()
    const [artifact] = await materializer.materialize(
      imageRun(),
      [await candidate(webp, 0)],
      context(),
      outputContract({ size: '4x3' }),
    )
    if (!artifact) throw new Error('Expected one materialized artifact.')
    const restarted = new ImageArtifactMaterializer({ contentStore: new ManagedImageInputStore(directory) })

    await expect(restarted.readArtifact(artifact)).resolves.toEqual(webp)
  })
})

it('retains layer metadata through canonical local materialization and verified readback', async () => {
  const h = await createHarness()
  const bytes = await createDecodablePngFixture({ width: 4, height: 3 })
  const item = await candidate(bytes, 1)
  const layer = { zIndex: 1, name: 'subject', description: 'foreground', boundingBox: { absolute: [0,0,4,3] as const, normalized: [0,0,1000,1000] as const } }
  const artifacts = await h.materializer.materialize(imageRun(), [{ ...item, content: { ...item.content, layer } }], context(), { kind: 'native_ratio_tier', mode: 'reference' })
  expect(artifacts[0]?.metadata.layer).toEqual(layer)
  expect(await h.materializer.readArtifact(artifacts[0]!)).toEqual(bytes)
})
