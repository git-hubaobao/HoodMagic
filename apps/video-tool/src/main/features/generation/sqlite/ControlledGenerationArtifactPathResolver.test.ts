import sharp from 'sharp'
import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it } from 'vitest'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import { createControlledGenerationArtifactPathResolver } from './ControlledGenerationArtifactPathResolver'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const fixture = async (): Promise<string> => {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const root = await mkdtemp(join(temporaryRoot, 'hoodmagic-controlled-artifact-resolver-'))
  temporaryDirectories.push(root)
  return root
}

const hash = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const artifact = (
  mediaKind: GenerationArtifact['mediaKind'],
  id: string,
  url: string,
  contentHash: string,
  runId = `run-${mediaKind}`,
): GenerationArtifact => ({
  id,
  runId,
  workflowId: 'workflow-resolver',
  nodeId: `node-${mediaKind}`,
  mediaKind,
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url },
  contentIdentity: mediaKind === 'text' ? contentHash : `sha256:${contentHash}`,
  metadata: { sizeBytes: 1, sha256: contentHash },
  createdAt: '2026-07-30T00:00:00.000Z',
})

describe('createControlledGenerationArtifactPathResolver', () => {
  it('resolves actual native image generation content without a legacy artifact index', async () => {
    const root = await fixture()
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } })
      .png()
      .toBuffer()
    const store = new ManagedImageInputStore(root),
      descriptor = await store.put(bytes)
    const native = {
      ...artifact(
        'image',
        'native-image',
        `hoodmagic-image://generation-content/${descriptor.contentHash}`,
        descriptor.contentHash,
      ),
      metadata: { ...descriptor, storage: 'managed_local' },
    }
    const resolver = createControlledGenerationArtifactPathResolver(root)
    await expect(resolver(native)).resolves.toBe((await store.resolve(descriptor.contentHash)).filePath)
    await expect(resolver({ ...native, metadata: { ...native.metadata, width: 5 } })).resolves.toBeUndefined()
  })

  it('resolves native video and historical text bytes and rejects tampering without an application index', async () => {
    const root = await fixture()
    const video = Buffer.from('native video identity fixture')
    const text = 'legacy large text original'
    const videoHash = hash(video),
      textHash = hash(text)
    const directory = join(root, 'generated-results', 'videos')
    const textDirectory = join(root, 'generation-v2', 'text-content')
    await Promise.all([mkdir(directory, { recursive: true }), mkdir(textDirectory, { recursive: true })])
    const videoPath = join(directory, 'native-video.mov'),
      textPath = join(textDirectory, `${textHash}.txt`)
    await Promise.all([writeFile(videoPath, video), writeFile(textPath, text)])
    const resolver = createControlledGenerationArtifactPathResolver(root)
    const native = artifact('video', 'native-video', 'hoodmagic-media://artifact/native-video', videoHash)
    const historicalText = artifact('text', 'text-artifact', `hoodmagic-text://content/${textHash}`, textHash)
    await expect(resolver(native)).resolves.toBe(videoPath)
    await expect(resolver(historicalText)).resolves.toBe(textPath)
    await expect(resolver({ ...native, id: 'foreign-artifact' })).resolves.toBeUndefined()
    await expect(resolver({ ...native, contentIdentity: 'invalid' })).resolves.toBeUndefined()
    await writeFile(videoPath, 'tampered')
    await writeFile(textPath, 'tampered')
    await expect(resolver(native)).resolves.toBeUndefined()
    await expect(resolver(historicalText)).resolves.toBeUndefined()
  })

  it.each([
    ['image', 'png', 'image/png'],
    ['video', 'mp4', 'video/mp4'],
    ['audio', 'wav', 'audio/wav'],
  ] as const)(
    'resolves a transferred managed %s original under Workbench blobs without inventing an artifact path',
    async (kind, extension, mimeType) => {
      const root = await fixture()
      const bytes = Buffer.from(`verified ${kind} original`)
      const sha256 = hash(bytes),
        contentId = `${sha256}.${extension}`
      const blobs = join(root, 'workbench', 'blobs')
      await mkdir(blobs, { recursive: true })
      const path = join(blobs, contentId)
      await writeFile(path, bytes)
      const transferred: GenerationArtifact = {
        ...artifact(kind, 'new-target-artifact', managedContentPreviewUrl(contentId), sha256),
        origin: 'transferred_generation',
        metadata: { contentId, sha256, mimeType, sizeBytes: bytes.length },
      }
      const resolveOriginal = createControlledGenerationArtifactPathResolver(root)
      await expect(resolveOriginal(transferred)).resolves.toBe(path)
      await expect(
        resolveOriginal({
          ...transferred,
          metadata: { ...transferred.metadata, contentId: `${'b'.repeat(64)}.${extension}` },
        }),
      ).resolves.toBeUndefined()
      await expect(
        resolveOriginal({ ...transferred, metadata: { ...transferred.metadata, sizeBytes: bytes.length + 1 } }),
      ).resolves.toBeUndefined()
      await expect(
        resolveOriginal({
          ...transferred,
          metadata: { ...transferred.metadata, mimeType: 'application/octet-stream' },
        }),
      ).resolves.toBeUndefined()
      await expect(
        resolveOriginal({
          ...transferred,
          locator: { kind: 'controlled_local', url: `${managedContentPreviewUrl(contentId)}?path=outside` },
        }),
      ).resolves.toBeUndefined()
      await writeFile(path, Buffer.alloc(bytes.length, 0))
      await expect(resolveOriginal(transferred)).resolves.toBeUndefined()
    },
  )

  it('resolves indexed image and video artifacts only inside their controlled roots', async () => {
    const root = await fixture()
    const imageId = '11111111-1111-4111-8111-111111111111'
    const imageUrl = `hoodmagic-image://artifact/${imageId}`
    const imageBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    const imageHash = hash(imageBytes)
    const imagePath = join(root, 'generated-results', 'images', `${imageId}.png`)
    const videoId = 'video-task-1'
    const videoUrl = `hoodmagic-media://artifact/${videoId}`
    const videoBytes = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])
    const videoHash = hash(videoBytes)
    const videoPath = join(root, 'generated-results', 'videos', `${videoId}.mp4`)
    await Promise.all([
      mkdir(join(root, 'generated-results', 'images'), { recursive: true }),
      mkdir(join(root, 'generated-results', 'videos'), { recursive: true }),
    ])
    await Promise.all([writeFile(imagePath, imageBytes), writeFile(videoPath, videoBytes)])
    await writeFile(
      join(root, 'data.json'),
      JSON.stringify({
        imageArtifacts: [
          {
            id: imageId,
            fileUrl: imageUrl,
            filePath: imagePath,
            contentHash: imageHash,
          },
        ],
        tasks: [{ id: videoId, localFileUrl: videoUrl, localFilePath: videoPath }],
        assetCache: { items: [] },
      }),
    )
    const resolveArtifact = createControlledGenerationArtifactPathResolver(root)

    await expect(resolveArtifact(artifact('image', imageId, imageUrl, imageHash))).resolves.toBe(imagePath)
    await expect(resolveArtifact(artifact('video', 'generation-video-artifact', videoUrl, videoHash))).resolves.toBe(
      videoPath,
    )
  })

  it('resolves audio from its immutable manifest and text from its content address', async () => {
    const root = await fixture()
    const audioId = 'audio-artifact-1'
    const audioRunId = 'run-audio'
    const audioBytes = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0])
    const audioHash = hash(audioBytes)
    const audioFileName = `${audioHash}.mp3`
    const audioContentRoot = join(root, 'generated-results', 'audio', 'content')
    const audioManifestRoot = join(root, 'generated-results', 'audio', 'manifests')
    const text = 'durable text content'
    const textHash = hash(text)
    const textRoot = join(root, 'generation-v2', 'text-content')
    await Promise.all([
      mkdir(audioContentRoot, { recursive: true }),
      mkdir(audioManifestRoot, { recursive: true }),
      mkdir(textRoot, { recursive: true }),
    ])
    await Promise.all([
      writeFile(join(audioContentRoot, audioFileName), audioBytes),
      writeFile(
        join(audioManifestRoot, `${audioId}.json`),
        JSON.stringify({
          schemaVersion: 1,
          id: audioId,
          runId: audioRunId,
          fileName: audioFileName,
          contentHash: audioHash,
        }),
      ),
      writeFile(join(textRoot, `${textHash}.txt`), text),
    ])
    const resolveArtifact = createControlledGenerationArtifactPathResolver(root)

    await expect(
      resolveArtifact(artifact('audio', audioId, `hoodmagic-media://artifact/${audioId}`, audioHash, audioRunId)),
    ).resolves.toBe(join(audioContentRoot, audioFileName))
    await expect(
      resolveArtifact(artifact('text', 'text-artifact-1', `hoodmagic-text://content/${textHash}`, textHash)),
    ).resolves.toBe(join(textRoot, `${textHash}.txt`))
  })

  it('rejects an indexed path outside managed roots and non-canonical URLs', async () => {
    const root = await fixture()
    const outside = await fixture()
    const bytes = Buffer.from('outside')
    const contentHash = hash(bytes)
    const outsidePath = join(outside, 'artifact.png')
    await writeFile(outsidePath, bytes)
    await writeFile(
      join(root, 'data.json'),
      JSON.stringify({
        imageArtifacts: [
          {
            id: 'artifact-1',
            fileUrl: 'hoodmagic-image://artifact/artifact-1',
            filePath: outsidePath,
            contentHash,
          },
        ],
        tasks: [],
        assetCache: { items: [] },
      }),
    )
    const resolveArtifact = createControlledGenerationArtifactPathResolver(root)

    await expect(
      resolveArtifact(artifact('image', 'artifact-1', 'hoodmagic-image://artifact/artifact-1', contentHash)),
    ).resolves.toBeUndefined()
    await expect(
      resolveArtifact(artifact('video', 'artifact-2', 'hoodmagic-media://artifact/video%2Dtask', contentHash)),
    ).resolves.toBeUndefined()
  })
})
