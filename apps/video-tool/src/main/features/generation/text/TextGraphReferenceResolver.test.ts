import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import {
  type AssetItem,
  type CanvasGenerationNode,
  compileCanvasGraphGenerationInput,
  type GenerationInputReferenceSnapshot,
  textGenerationInputLimits,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveAssetOriginal } from '../../../assets/AssetOriginalResolver'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { createControlledGenerationArtifactPathResolver } from '../sqlite/ControlledGenerationArtifactPathResolver'
import { ManagedTextMediaInputStore } from './ManagedTextMediaInputStore'
import { TextGraphReferenceResolver } from './TextGraphReferenceResolver'

const timestamp = '2026-10-15T00:00:00.000Z'
const parent = resolve('../../tmp/text-graph-reference-tests')
const missing = { code: 'text_material_original_missing' }
let root: string
let red: Buffer
let blue: Buffer
let video: Buffer
let audio: Buffer

beforeAll(async () => {
  await mkdir(parent, { recursive: true })
  root = await mkdtemp(join(parent, 'case-'))
  const videoPath = join(root, 'fixture.mp4')
  const audioPath = join(root, 'fixture.wav')
  const colors = await Promise.all(
    ['red', 'blue'].map((background) =>
      sharp({ create: { width: 8, height: 8, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  )
  red = required(colors[0])
  blue = required(colors[1])
  await Promise.all([
    promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x120:r=8:d=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        videoPath,
      ],
      { windowsHide: true, timeout: 20_000 },
    ),
    promisify(execFile)(
      bundledVideoTranscoder(),
      ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', audioPath],
      { windowsHide: true, timeout: 20_000 },
    ),
  ])
  ;[video, audio] = await Promise.all([readFile(videoPath), readFile(audioPath)])
}, 30_000)

afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  if (!root) return
  const child = relative(parent, resolve(root))
  if (!isAbsolute(child) && child.startsWith('case-') && !child.includes(sep))
    await rm(root, { recursive: true, force: true })
})

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('Expected a fixture value or recorded call.')
  return value
}
const artifactFor = (id: string, runId: string, contentHash: string): GenerationArtifact => ({
  id,
  runId,
  workflowId: 'workflow',
  nodeId: 'source',
  mediaKind: 'image',
  origin: 'provider_generation',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${contentHash}` },
  contentIdentity: `sha256:${contentHash}`,
  metadata: {},
  createdAt: timestamp,
})
const referenceFor = (artifact: GenerationArtifact): GenerationInputReferenceSnapshot => {
  if (artifact.mediaKind === 'text') throw new Error('Fixture requires a media artifact.')
  return Object.freeze({
    sourceNodeId: artifact.nodeId,
    sourcePortId: artifact.mediaKind,
    targetPortId:
      artifact.mediaKind === 'image'
        ? 'referenceImages'
        : artifact.mediaKind === 'video'
          ? 'referenceVideos'
          : 'referenceAudios',
    source: Object.freeze({ kind: 'generation_artifact' as const, runId: artifact.runId, artifactId: artifact.id }),
    origin: 'provider_generation',
    mediaKind: artifact.mediaKind,
    contentIdentity: artifact.contentIdentity,
    contentHash: artifact.contentIdentity.slice('sha256:'.length),
    role: 'reference',
    order: 0,
  })
}

const fixture = async () => {
  const directory = await mkdtemp(join(root, 'resolver-'))
  const originalDirectory = join(directory, 'originals')
  const originalImages = new ManagedImageInputStore(originalDirectory)
  const descriptors = await Promise.all([originalImages.put(red), originalImages.put(blue)])
  const artifacts = descriptors.map(
    (descriptor, index): GenerationArtifact => ({
      ...artifactFor(`artifact-v${index + 1}`, `run-v${index + 1}`, descriptor.contentHash),
      metadata: { ...descriptor, storage: 'managed_local' },
    }),
  )
  const first = required(artifacts[0])
  const second = required(artifacts[1])
  const images = new ManagedImageInputStore(join(directory, 'inputs'))
  const media = new ManagedTextMediaInputStore(join(directory, 'inputs'))
  const putImage = vi.spyOn(images, 'put')
  const putMedia = vi.spyOn(media, 'put')
  const controlledPath = createControlledGenerationArtifactPathResolver(originalDirectory)
  const getArtifact = vi.fn(async (workflowId: string, runId: string, artifactId: string) =>
    artifacts.find(
      (candidate) => candidate.workflowId === workflowId && candidate.runId === runId && candidate.id === artifactId,
    ),
  )
  const readArtifact = vi.fn(async (artifact: GenerationArtifact) => {
    const filePath = await controlledPath(artifact)
    if (!filePath) throw Object.assign(new Error('No verified controlled original.'), missing)
    return {
      bytes: await readBoundedRegularFile(
        filePath,
        artifact.mediaKind === 'image'
          ? 25 * 1024 * 1024
          : artifact.mediaKind === 'video'
            ? textGenerationInputLimits.maxVideoBytes
            : textGenerationInputLimits.maxAudioBytes,
      ),
      ...(typeof artifact.metadata.mimeType === 'string' ? { mimeType: artifact.metadata.mimeType } : {}),
    }
  })
  const getAsset = vi.fn(async (_assetId: string): Promise<AssetItem | undefined> => undefined)
  const managedResolve = vi.fn(async (): Promise<never> => {
    throw new Error('Fixture has no remote/managed library fallback.')
  })
  const assetOriginal = vi.fn((asset: AssetItem) =>
    resolveAssetOriginal(asset, { managed: { resolve: managedResolve } }),
  )
  const resolver = new TextGraphReferenceResolver({
    images,
    media,
    getArtifact,
    readArtifact,
    getAsset,
    resolveAssetOriginal: assetOriginal,
  })
  return {
    originalDirectory,
    originalImages,
    images,
    media,
    artifacts,
    first,
    second,
    putImage,
    putMedia,
    getArtifact,
    readArtifact,
    getAsset,
    assetOriginal,
    managedResolve,
    resolver,
  }
}

const textTarget: CanvasGenerationNode = {
  id: 'text',
  type: 'text_generation',
  position: { x: 200, y: 0 },
  data: {
    label: 'Describe',
    prompt: 'Describe the selected original.',
    providerId: 'p',
    model: 'm',
    temperature: 1,
    maxTokens: 512,
  },
}
const workflow: WorkflowDocument = {
  id: 'workflow',
  projectId: 'project',
  name: 'Exact graph references',
  version: 1,
  revision: 1,
  viewport: { x: 0, y: 0, zoom: 1 },
  createdAt: timestamp,
  updatedAt: timestamp,
  nodes: [
    {
      id: 'source',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Source',
        prompt: 'Image',
        providerProfileId: 'p',
        modelConfigId: 'image',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 2,
      },
    },
    textTarget,
  ],
  edges: [
    {
      id: 'edge',
      sourceNodeId: 'source',
      sourceHandle: 'image',
      targetNodeId: 'text',
      targetHandle: 'referenceImages',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: 'source' },
    },
  ],
}
const runFor = (artifact: GenerationArtifact, siblings: readonly GenerationArtifact[]): GenerationRun => ({
  id: artifact.runId,
  commandId: `command-${artifact.runId}`,
  commandFingerprint: 'fixture',
  workflowId: artifact.workflowId,
  nodeId: artifact.nodeId,
  mediaKind: artifact.mediaKind,
  status: 'succeeded',
  revision: 1,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 1,
  artifactIds: siblings.map((candidate) => candidate.id),
  acceptedAt: timestamp,
  updatedAt: timestamp,
})
const compilerFor = (artifacts: readonly GenerationArtifact[], initial: GenerationArtifact) => {
  let selected = initial
  const getSelection = vi.fn(
    async (): Promise<GenerationSelection> => ({
      id: 'selection',
      workflowId: 'workflow',
      nodeId: 'source',
      policy: 'auto_latest_success',
      availability: 'available',
      revision: 1,
      hasNewerVersion: false,
      runId: selected.runId,
      artifactId: selected.id,
      submissionSequence: 1,
      acceptedAt: timestamp,
      updatedAt: timestamp,
    }),
  )
  const binding = new CanvasGenerationBindingResolver({
    queries: {
      getSelection,
      getRun: async (runId) => {
        const siblings = artifacts.filter((candidate) => candidate.runId === runId)
        return siblings[0] ? runFor(siblings[0], siblings) : undefined
      },
      getArtifacts: async (runId) => artifacts.filter((candidate) => candidate.runId === runId),
    },
  })
  return {
    select: (artifact: GenerationArtifact) => {
      selected = artifact
    },
    getSelection,
    compile: async () => {
      const state = await binding.resolve(workflow, textTarget)
      expect(state.diagnostics).toEqual([])
      const result = compileCanvasGraphGenerationInput({
        workflow,
        targetNodeId: textTarget.id,
        ...state,
        catalog: () => ({ providerId: 'p', modelId: 'm', outputMediaKind: 'text', acceptedInputMediaKinds: ['image'] }),
      })
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
      expect(result.snapshot.references).toHaveLength(1)
      return required(result.snapshot.references[0])
    },
  }
}

describe('TextGraphReferenceResolver exact generated artifact originals', () => {
  it('keeps a compiled V1 run/artifact after the source switches latest to V2', async () => {
    const f = await fixture()
    const compiler = compilerFor(f.artifacts, f.first)
    const frozenV1 = await compiler.compile()
    compiler.select(f.second)
    const latestV2 = await compiler.compile()
    expect(frozenV1.source).toEqual({ kind: 'generation_artifact', runId: 'run-v1', artifactId: 'artifact-v1' })
    expect(latestV2.source).toEqual({ kind: 'generation_artifact', runId: 'run-v2', artifactId: 'artifact-v2' })
    expect(Object.isFrozen(frozenV1)).toBe(true)
    expect(Object.isFrozen(frozenV1.source)).toBe(true)
    expect(frozenV1).not.toHaveProperty('resolvedUrl')
    const attachment = await f.resolver.resolve('workflow', frozenV1)
    expect(attachment).toMatchObject({ kind: 'image', contentHash: hash(red), name: 'image-artifact-v1' })
    expect(f.putImage).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array))
    expect(Buffer.from(required(f.putImage.mock.calls[0])[0])).toEqual(red)
    expect(f.getArtifact).toHaveBeenCalledExactlyOnceWith('workflow', 'run-v1', 'artifact-v1')
    expect(f.readArtifact).toHaveBeenCalledExactlyOnceWith(f.first)
    expect(compiler.getSelection).toHaveBeenCalledTimes(2)
    if (attachment.kind !== 'image') throw new Error('Expected image.')
    const { kind: _kind, name: _name, ...descriptor } = attachment
    expect(Buffer.from(await f.images.read(descriptor))).toEqual(red)
    const current = await f.resolver.resolve('workflow', latestV2)
    expect(current.contentHash).toBe(hash(blue))
    expect(f.putMedia).not.toHaveBeenCalled()
  })

  it('resolves the selected non-primary output rather than the first artifact in the same run', async () => {
    const f = await fixture()
    const sibling = { ...f.second, runId: f.first.runId, outputIndex: 1, isPrimary: false }
    f.artifacts[1] = sibling
    const compiler = compilerFor(f.artifacts, sibling)
    const reference = await compiler.compile()
    const result = await f.resolver.resolve('workflow', reference)
    expect(reference.source).toEqual({ kind: 'generation_artifact', runId: 'run-v1', artifactId: 'artifact-v2' })
    expect(result.contentHash).toBe(hash(blue))
    expect(Buffer.from(required(f.putImage.mock.calls[0])[0])).toEqual(blue)
    expect(f.readArtifact).toHaveBeenCalledExactlyOnceWith(sibling)
  })

  it.each([
    ['artifact ID', { id: 'wrong-artifact' }],
    ['workflow', { workflowId: 'another-workflow' }],
    ['node', { nodeId: 'another-node' }],
    ['run', { runId: 'another-run' }],
    ['video kind', { mediaKind: 'video' }],
    ['audio kind', { mediaKind: 'audio' }],
    ['content identity', { contentIdentity: `sha256:${'f'.repeat(64)}` }],
    ['availability', { availability: 'missing' }],
  ] satisfies readonly (readonly [string, Partial<GenerationArtifact>])[])(
    'rejects a bad lookup object with mismatched %s before reading or storing bytes',
    async (_label, patch) => {
      const f = await fixture()
      f.getArtifact.mockResolvedValue({ ...f.first, ...patch })
      await expect(f.resolver.resolve('workflow', referenceFor(f.first))).rejects.toMatchObject(missing)
      expect(f.getArtifact).toHaveBeenCalledExactlyOnceWith('workflow', 'run-v1', 'artifact-v1')
      expect(f.readArtifact).not.toHaveBeenCalled()
      expect(f.putImage).not.toHaveBeenCalled()
      expect(f.putMedia).not.toHaveBeenCalled()
    },
  )

  it.each(['', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64)])(
    'rejects malformed hash %j before lookup',
    async (contentHash) => {
      const f = await fixture()
      await expect(f.resolver.resolve('workflow', { ...referenceFor(f.first), contentHash })).rejects.toMatchObject(
        missing,
      )
      expect(f.getArtifact).not.toHaveBeenCalled()
      expect(f.readArtifact).not.toHaveBeenCalled()
      expect(f.putImage).not.toHaveBeenCalled()
    },
  )

  it('checks the actual original bytes against the snapshot hash even when the artifact identity matches', async () => {
    const f = await fixture()
    await expect(
      f.resolver.resolve('workflow', { ...referenceFor(f.first), contentHash: hash(blue) }),
    ).rejects.toMatchObject(missing)
    expect(f.readArtifact).toHaveBeenCalledExactlyOnceWith(f.first)
    expect(f.putImage).not.toHaveBeenCalled()
    expect(f.putMedia).not.toHaveBeenCalled()
  })

  it('rejects different bytes returned after lookup instead of accepting metadata or identity alone', async () => {
    const f = await fixture()
    f.readArtifact.mockResolvedValue({ bytes: blue, mimeType: 'image/png' })
    await expect(f.resolver.resolve('workflow', referenceFor(f.first))).rejects.toMatchObject(missing)
    expect(f.putImage).not.toHaveBeenCalled()
    expect(f.putMedia).not.toHaveBeenCalled()
  })

  it('rejects a tampered on-disk original through the actual controlled path resolver', async () => {
    const f = await fixture()
    const original = await f.originalImages.resolve(hash(red))
    await writeFile(original.filePath, blue)
    await expect(f.resolver.resolve('workflow', referenceFor(f.first))).rejects.toMatchObject(missing)
    expect(f.readArtifact).toHaveBeenCalledExactlyOnceWith(f.first)
    expect(f.putImage).not.toHaveBeenCalled()
    expect(f.putMedia).not.toHaveBeenCalled()
  })

  it.each(['https://renderer.invalid/decoy.png', 'data:image/png;base64,ZGVjb3k=', 'file:///C:/renderer/decoy.png'])(
    'ignores Renderer URL %s and conflicting legacy run/artifact aliases',
    async (resolvedUrl) => {
      const f = await fixture()
      const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No remote request authorized.'))
      const result = await f.resolver.resolve('workflow', {
        ...referenceFor(f.first),
        resolvedUrl,
        runId: f.second.runId,
        artifactId: f.second.id,
      })
      expect(result.contentHash).toBe(hash(red))
      expect(Buffer.from(required(f.putImage.mock.calls[0])[0])).toEqual(red)
      expect(f.getArtifact).toHaveBeenCalledExactlyOnceWith('workflow', 'run-v1', 'artifact-v1')
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['unknown-artifact', 'run-v1'],
    ['artifact-v1', 'unknown-run'],
  ])('does not fall back to latest for missing identity %s/%s', async (artifactId, runId) => {
    const f = await fixture()
    const reference = { ...referenceFor(f.first), source: { kind: 'generation_artifact' as const, artifactId, runId } }
    await expect(f.resolver.resolve('workflow', reference)).rejects.toMatchObject(missing)
    expect(f.readArtifact).not.toHaveBeenCalled()
    expect(f.putImage).not.toHaveBeenCalled()
    expect(f.putMedia).not.toHaveBeenCalled()
  })

  it.each(['video', 'audio'] as const)(
    'copies a real generated %s original into the managed input store',
    async (kind) => {
      const f = await fixture()
      const bytes = kind === 'video' ? video : audio
      const contentHash = hash(bytes)
      const id = `generated-${kind}`
      const extension = kind === 'video' ? 'mp4' : 'wav'
      const mimeType = kind === 'video' ? 'video/mp4' : 'audio/wav'
      const directory = join(f.originalDirectory, 'generated-results', kind === 'video' ? 'videos' : 'audio/content')
      await mkdir(directory, { recursive: true })
      const fileName = kind === 'video' ? `${id}.${extension}` : `${contentHash}.${extension}`
      await writeFile(join(directory, fileName), bytes)
      const artifact: GenerationArtifact = {
        ...artifactFor(id, `run-${kind}`, contentHash),
        mediaKind: kind,
        locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/${id}` },
        metadata: { contentHash, mimeType, sizeBytes: bytes.length },
      }
      if (kind === 'audio') {
        const manifests = join(f.originalDirectory, 'generated-results', 'audio', 'manifests')
        await mkdir(manifests, { recursive: true })
        await writeFile(
          join(manifests, `${id}.json`),
          JSON.stringify({
            schemaVersion: 1,
            id,
            runId: artifact.runId,
            contentHash,
            fileName,
          }),
        )
      }
      f.artifacts.push(artifact)
      const result = await f.resolver.resolve('workflow', {
        ...referenceFor(artifact),
        resolvedUrl: `https://renderer.invalid/decoy.${extension}`,
      })
      expect(result).toMatchObject({
        kind,
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
        sizeBytes: bytes.length,
        durationSeconds: 1,
      })
      expect(f.readArtifact).toHaveBeenCalledExactlyOnceWith(artifact)
      expect(f.putMedia).toHaveBeenCalledExactlyOnceWith(kind, expect.any(Uint8Array), `${kind}-${id}`, mimeType)
      expect(Buffer.from(required(f.putMedia.mock.calls[0])[1])).toEqual(bytes)
      if (result.kind !== 'video' && result.kind !== 'audio') throw new Error('Expected managed media.')
      expect(Buffer.from(await f.media.read(result))).toEqual(bytes)
      expect(f.putImage).not.toHaveBeenCalled()
    },
  )

  it('reads a persisted asset original rather than its remote display URL', async () => {
    const f = await fixture()
    const original = await f.originalImages.resolve(hash(red))
    f.getAsset.mockResolvedValue({
      id: 'asset',
      name: 'local-original.png',
      assetUrl: 'https://renderer.invalid/display.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      localFilePath: original.filePath,
      mimeType: 'image/png',
      sizeBytes: red.length,
      contentHash: hash(red),
    })
    const result = await f.resolver.resolve('workflow', {
      ...referenceFor(f.first),
      source: { kind: 'asset', assetId: 'asset' },
      origin: 'uploaded_asset',
      resolvedUrl: 'https://renderer.invalid/other.png',
    })
    expect(result).toMatchObject({ kind: 'image', contentHash: hash(red), name: 'local-original.png' })
    expect(Buffer.from(required(f.putImage.mock.calls[0])[0])).toEqual(red)
    expect(f.assetOriginal).toHaveBeenCalledTimes(1)
    expect(f.managedResolve).not.toHaveBeenCalled()
    expect(f.getArtifact).not.toHaveBeenCalled()
    expect(f.readArtifact).not.toHaveBeenCalled()
  })

  it('does not accept a material deleted while its original is being prepared', async () => {
    const f = await fixture()
    const original = await f.originalImages.resolve(hash(red))
    f.getAsset
      .mockResolvedValueOnce({
        id: 'asset',
        name: 'original.png',
        assetUrl: 'hoodmagic-image://asset/asset',
        assetType: 'Image',
        status: 'Active',
        sourceType: 'local_file',
        localFilePath: original.filePath,
        mimeType: 'image/png',
        sizeBytes: red.length,
        contentHash: hash(red),
      })
      .mockResolvedValue(undefined)
    await expect(
      f.resolver.resolve('workflow', {
        ...referenceFor(f.first),
        source: { kind: 'asset', assetId: 'asset' },
        origin: 'uploaded_asset',
      }),
    ).rejects.toMatchObject(missing)
    expect(f.putImage).not.toHaveBeenCalled()
  })
})
