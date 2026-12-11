import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAcceptedGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type PersistedVideoResult, VideoResultStoreError } from '../../../videos/videoResultStore'
import {
  type VideoArtifactMaterializationInput,
  VideoArtifactMaterializer,
  VideoArtifactMaterializerError,
} from './VideoArtifactMaterializer'

const directories: string[] = []
const MP4_BYTES = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
])
const WEBM_BYTES = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81])
const CREATED_AT = '2026-07-31T00:00:00.000Z'
const MP4_SHA256 = createHash('sha256').update(MP4_BYTES).digest('hex')

const directory = async (): Promise<string> => {
  const created = await mkdtemp(join(tmpdir(), 'hoodmagic-v2-video-artifacts-'))
  directories.push(created)
  return created
}

const ids = { nextId: (scope: string) => `${scope}-unused` }
const clock = { now: () => CREATED_AT }

const videoRun = (): GenerationRun =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'video-command-1',
      workflowId: 'workflow-video-1',
      nodeId: 'video-node-1',
      mediaKind: 'video',
      inputSnapshot: { prompt: 'A safe immutable prompt.', references: [] },
      configurationSnapshot: { providerProfileId: 'profile-1', modelConfigId: 'model-1' },
      submittedBy: 'user',
      expectedNodeRevision: 4,
    },
    1,
    { clock, ids },
  )

const input = (
  run: GenerationRun,
  overrides: Partial<VideoArtifactMaterializationInput> = {},
): VideoArtifactMaterializationInput => ({
  artifactId: 'artifact-video-1',
  run,
  outputUrl: 'https://media.example.test/outputs/clip.mp4?signature=ephemeral-secret',
  createdAt: CREATED_AT,
  ...overrides,
})

const persisted = (root: string, artifactId: string, extension: '.mp4' | '.webm' = '.mp4'): PersistedVideoResult => ({
  filePath: join(root, `${artifactId}${extension}`),
  fileUrl: `hoodmagic-media://artifact/${artifactId}`,
})

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('VideoArtifactMaterializer', () => {
  it('materializes Google inline output locally without a network download and rejects invalid bytes', async () => {
    const root = await directory(), resultStore = {persist: vi.fn()}
    const materializer = new VideoArtifactMaterializer({directory:root,resultStore})
    const {outputUrl: _remote, ...inlineInput} = input(videoRun())
    const artifact = await materializer.materialize({...inlineInput,outputBase64:Buffer.from(MP4_BYTES).toString('base64'),outputMimeType:'video/mp4'})
    expect(artifact.contentIdentity).toBe('sha256:'+MP4_SHA256)
    expect(resultStore.persist).not.toHaveBeenCalled()
    expect(await readFile(join(root,'artifact-video-1.mp4'))).toEqual(Buffer.from(MP4_BYTES))
    await expect(materializer.materialize({...inlineInput,artifactId:'artifact-bad',outputBase64:'YWJj',outputMimeType:'video/mp4'})).rejects.toThrow()
  })

  it('materializes an artifact-id-owned local video with hash metadata and no remote or path leakage', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async (artifactId: string, _outputUrl: string) => {
        const result = persisted(root, artifactId)
        await writeFile(result.filePath, MP4_BYTES)
        return result
      }),
    }
    const run = videoRun()
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })

    const artifact = await materializer.materialize(input(run))
    const sha256 = MP4_SHA256

    expect(resultStore.persist).toHaveBeenCalledExactlyOnceWith('artifact-video-1', input(run).outputUrl)
    expect(artifact).toEqual({
      id: 'artifact-video-1',
      runId: run.id,
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      mediaKind: 'video',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-video-1' },
      contentIdentity: `sha256:${sha256}`,
      metadata: {
        storage: 'managed_local',
        mimeType: 'video/mp4',
        sizeBytes: MP4_BYTES.byteLength,
        sha256,
      },
      createdAt: CREATED_AT,
      remoteAssetLinks: [],
    })
    const durable = JSON.stringify(artifact)
    expect(durable).not.toContain(root)
    expect(durable).not.toContain('media.example.test')
    expect(durable).not.toContain('ephemeral-secret')
    expect(await readFile(join(root, 'artifact-video-1.mp4'))).toEqual(Buffer.from(MP4_BYTES))
    await expect(readdir(root)).resolves.not.toContain('.hoodmagic-video.artifact-video-1.reserve')
  })

  it('uses the verified local extension rather than deriving output metadata from an untrusted URL', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async (artifactId: string) => {
        const result = persisted(root, artifactId, '.webm')
        await writeFile(result.filePath, WEBM_BYTES)
        return result
      }),
    }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })

    const artifact = await materializer.materialize(
      input(videoRun(), { outputUrl: 'https://media.example.test/outputs/not-a-video.exe?signature=private' }),
    )

    expect(artifact.locator).toEqual({ kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-video-1' })
    expect(artifact.metadata).toMatchObject({ mimeType: 'video/webm', sizeBytes: WEBM_BYTES.byteLength })
    expect(JSON.stringify(artifact)).not.toContain('not-a-video.exe')
  })

  it('rejects an output whose downloaded SHA-256 matches a canonical input content identity', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async (artifactId: string) => {
        const result = persisted(root, artifactId)
        await writeFile(result.filePath, MP4_BYTES)
        return result
      }),
    }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })
    const run = videoRun()
    const collisionRun: GenerationRun = {
      ...run,
      inputSnapshot: {
        prompt: 'A safe immutable prompt.',
        references: [
          {
            kind: 'asset',
            assetId: 'asset-input-1',
            contentIdentity: `sha256:${MP4_SHA256}`,
            mediaKind: 'video',
            role: 'reference_video',
            order: 0,
          },
        ],
      },
    }

    await expect(materializer.materialize(input(collisionRun))).rejects.toEqual(
      new VideoArtifactMaterializerError('video_artifact_input_output_collision'),
    )
    expect(resultStore.persist).toHaveBeenCalledExactlyOnceWith('artifact-video-1', input(collisionRun).outputUrl)
    await expect(readFile(join(root, 'artifact-video-1.mp4'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not compare signed input transport URLs or retain them in the materialization contract', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async (artifactId: string) => {
        const result = persisted(root, artifactId)
        await writeFile(result.filePath, MP4_BYTES)
        return result
      }),
    }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })

    await expect(
      materializer.materialize(
        input(videoRun(), { outputUrl: 'https://input.example.test/reference.mp4?signature=rotated' }),
      ),
    ).resolves.toMatchObject({ contentIdentity: `sha256:${MP4_SHA256}` })
    expect(JSON.stringify(input(videoRun()))).not.toContain('inputUrls')
  })

  it('rejects invalid output URLs before giving them to a local result store', async () => {
    const root = await directory()
    const resultStore = { persist: vi.fn() }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })

    await expect(
      materializer.materialize(input(videoRun(), { outputUrl: 'file:///private/clip.mp4' })),
    ).rejects.toEqual(new VideoArtifactMaterializerError('video_artifact_output_invalid'))
    expect(resultStore.persist).not.toHaveBeenCalled()
  })

  it('preserves the safe VideoResultStore SSRF failure code without exposing a Provider URL', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async () => {
        throw new VideoResultStoreError('video_address_not_public')
      }),
    }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })
    const source = input(videoRun(), { outputUrl: 'https://provider.example.test/private-token.mp4?signature=secret' })

    const error = await materializer.materialize(source).catch((caught: unknown) => caught)

    expect(error).toEqual(new VideoResultStoreError('video_address_not_public'))
    expect(JSON.stringify(error)).not.toContain('private-token')
    expect(JSON.stringify(error)).not.toContain('secret')
  })

  it('rejects an unowned result path or an invalid artifact ID rather than publishing an arbitrary local locator', async () => {
    const root = await directory()
    const materializer = new VideoArtifactMaterializer({
      directory: root,
      resultStore: {
        persist: vi.fn(async () => ({
          filePath: join(root, 'other-video.mp4'),
          fileUrl: 'hoodmagic-media://artifact/artifact-video-1',
        })),
      },
    })

    await expect(materializer.materialize(input(videoRun()))).rejects.toEqual(
      new VideoArtifactMaterializerError('video_artifact_storage_invalid'),
    )
    await expect(materializer.materialize(input(videoRun(), { artifactId: '../escape' }))).rejects.toEqual(
      new VideoArtifactMaterializerError('video_artifact_id_invalid'),
    )
  })

  it('resolves only a matching, unchanged local copy for an artifact content identity', async () => {
    const root = await directory()
    const resultStore = {
      persist: vi.fn(async (artifactId: string) => {
        const result = persisted(root, artifactId)
        await writeFile(result.filePath, MP4_BYTES)
        return result
      }),
    }
    const materializer = new VideoArtifactMaterializer({ directory: root, resultStore })
    const artifact = await materializer.materialize(input(videoRun()))

    await expect(materializer.resolveArtifact(artifact.id, artifact.contentIdentity)).resolves.toMatchObject({
      artifactId: artifact.id,
      locator: artifact.locator,
      mimeType: 'video/mp4',
      sizeBytes: MP4_BYTES.byteLength,
    })
    await writeFile(join(root, 'artifact-video-1.mp4'), Buffer.concat([Buffer.from(MP4_BYTES), Buffer.from([0x01])]))
    await expect(materializer.resolveArtifact(artifact.id, artifact.contentIdentity)).resolves.toBeUndefined()
  })

  it('cleans only stale, strictly owned incomplete temp and reservation files during recovery', async () => {
    const root = await directory()
    const materializer = new VideoArtifactMaterializer({
      directory: root,
      staleTemporaryFileAgeMs: 1_000,
      nowMs: () => 10_000,
    })
    await mkdir(root, { recursive: true })
    const staleTemp = '.hoodmagic-video.123.11111111-1111-4111-8111-111111111111.tmp'
    const staleReservation = '.hoodmagic-video.artifact-video-1.reserve'
    const keepTemp = '.hoodmagic-video.unowned.tmp'
    const freshTemp = '.hoodmagic-video.456.22222222-2222-4222-8222-222222222222.tmp'
    await Promise.all([
      writeFile(join(root, staleTemp), 'partial'),
      writeFile(join(root, staleReservation), 'reserved'),
      writeFile(join(root, keepTemp), 'keep'),
      writeFile(join(root, freshTemp), 'fresh'),
      writeFile(join(root, 'artifact-video-1.mp4'), MP4_BYTES),
    ])
    await Promise.all([
      utimes(join(root, staleTemp), 0, 0),
      utimes(join(root, staleReservation), 0, 0),
      utimes(join(root, keepTemp), 0, 0),
      utimes(join(root, freshTemp), 9.5, 9.5),
    ])

    await expect(materializer.recoverIncompleteTemporaryFiles()).resolves.toEqual({
      removedTemporaryFiles: [staleTemp, staleReservation],
    })
    await expect(readFile(join(root, keepTemp), 'utf8')).resolves.toBe('keep')
    await expect(readFile(join(root, freshTemp), 'utf8')).resolves.toBe('fresh')
    await expect(readFile(join(root, 'artifact-video-1.mp4'))).resolves.toEqual(Buffer.from(MP4_BYTES))
  })
})
