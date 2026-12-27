import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { GenerationArtifact, LegacyVideoRun, RemoteAssetLink } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AudioArtifactStore } from '../features/generation/audio/AudioArtifactStore'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { createAssetPromotionMain } from './assetPromotionMain'

const directories: string[] = []
const temporaryRoot = resolve(process.cwd(), 'tmp', 'assetPromotionMain.test')

const createTemporaryDirectory = async (prefix: string): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  return mkdtemp(join(temporaryRoot, prefix))
}

const imageBytes = async (width = 7, height = 5): Promise<Buffer> =>
  (await import('sharp'))
    .default({
      create: { width, height, channels: 4, background: { r: 12, g: 34, b: 56, alpha: 1 } },
    })
    .png()
    .toBuffer()

const MP3_BYTES = Buffer.from('49443304000000000000fffb9064', 'hex')

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const dependencies = (host: Partial<GenerationRuntimeHost>) => ({
  host: host as GenerationRuntimeHost,
  objectStorageService: {
    headObject: vi.fn(),
    uploadFile: vi.fn(),
    deleteObject: vi.fn(),
  },
  assetService: {
    createAsset: vi.fn(),
    getAsset: vi.fn(),
  },
  resolveObjectStorageConfig: vi.fn(async () => ({
    enabled: true,
    vendor: 'aliyun-oss' as const,
    authMode: 'sts' as const,
    credentialRefreshBeforeExpireSeconds: 60,
    region: 'cn-test',
    endpoint: 'https://oss.example.test',
    bucket: 'bucket',
    keyPrefix: 'generated',
    publicDomain: 'https://cdn.example.test',
    generatePublicUrl: true,
    autoCreateSeedanceAsset: false,
    autoPollAssetActive: false,
  })),
  resolveAssetProviderContext: vi.fn(async () => ({
    config: { baseUrl: 'https://assets.example.test', apiKey: 'private' },
    accountScope: 'credential-1',
  })),
  resolveImageArtifact: vi.fn(),
  resolveNativeImageContent: vi.fn(),
  resolveMediaArtifact: vi.fn(),
  resolveLegacyVideoRun: vi.fn(),
  materializePromotedGenerationAsset: vi.fn(async (asset) => asset),
  persistAsset: vi.fn(async (asset) => asset),
})

describe('asset promotion Main composition', () => {
  it.each(['aliyun-oss', 'volcengine-tos'] as const)('does not advertise %s promotion with an omitted required upload endpoint even when a public domain is set', async vendor => {
    const options = dependencies({})
    options.resolveObjectStorageConfig.mockResolvedValue({
      ...(await options.resolveObjectStorageConfig()), vendor, endpoint: '',
    } as never)
    const composition = createAssetPromotionMain(options)
    await expect(composition.canPromoteToPublicUrl()).resolves.toBe(false)
    await expect(composition.promote({
      workflowId: 'workflow', runId: 'run', nodeId: 'node', artifactId: 'artifact',
      mediaKind: 'video', contentIdentity: `sha256:${'a'.repeat(64)}`, targetLibrary: 'public_url', name: 'Retained original',
    })).rejects.toThrow(/object_storage_unavailable/)
    expect(options.objectStorageService.uploadFile).not.toHaveBeenCalled()
  })
  it('reports public promotion readiness only for an enabled valid object-storage target', async () => {
    const options = dependencies({})
    const composition = createAssetPromotionMain(options)

    await expect(composition.canPromoteToPublicUrl()).resolves.toBe(true)
    options.resolveObjectStorageConfig.mockResolvedValueOnce({
      ...(await options.resolveObjectStorageConfig()),
      enabled: false,
    })

    await expect(composition.canPromoteToPublicUrl()).resolves.toBe(false)
    expect(options.objectStorageService.uploadFile).not.toHaveBeenCalled()
  })

  it.each(['publish', 'transport'] as const)('promotes a verified image through a derived Aliyun public domain (%s)', async purpose => {
    const directory = await createTemporaryDirectory('promotion-public-domain-')
    directories.push(directory)
    const filePath = join(directory, 'artifact.png')
    const bytes = await imageBytes()
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    await writeFile(filePath, bytes)
    const artifact: GenerationArtifact = {
      id: 'artifact-public-1',
      workflowId: 'workflow-1',
      runId: 'run-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-public-1' },
      contentIdentity: `sha256:${contentHash}`,
      metadata: { mimeType: 'image/png', sizeBytes: bytes.byteLength, contentHash },
      createdAt: '2026-08-09T00:00:00.000Z',
    }
    let currentArtifact = artifact
    const host = {
      getArtifact: vi.fn(async () => currentArtifact),
      findRemoteAssetLink: vi.fn(async () => undefined),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(
        async (
          _workflowId: string,
          _runId: string,
          _artifactId: string,
          _expectedContentIdentity: string,
          _expectedLinkRevision: number | undefined,
          link: RemoteAssetLink,
        ) => {
          currentArtifact = {
            ...currentArtifact,
            remoteAssetLinks: [
              ...(currentArtifact.remoteAssetLinks ?? []).filter((candidate) => candidate.targetKey !== link.targetKey),
              link,
            ],
          }
          return currentArtifact
        },
      ),
    }
    const options = dependencies(host)
    options.resolveObjectStorageConfig.mockResolvedValue({
      ...(await options.resolveObjectStorageConfig()),
      endpoint: 'oss-cn-beijing.aliyuncs.com',
      publicDomain: '',
    })
    options.resolveImageArtifact.mockResolvedValue({
      id: artifact.id,
      filePath,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      contentHash,
    })
    options.objectStorageService.headObject
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValue({ exists: true, size: bytes.byteLength, contentHash })
    options.objectStorageService.uploadFile.mockImplementation(async (input) => ({
      vendor: 'aliyun-oss' as const,
      bucket: 'bucket',
      key: input.objectKey,
      url: `https://bucket.oss-cn-beijing.aliyuncs.com/${input.objectKey}`,
      publicUrl: `https://bucket.oss-cn-beijing.aliyuncs.com/${input.objectKey}`,
      size: input.size,
      mimeType: input.mimeType,
    }))
    const composition = createAssetPromotionMain(options)

    const result = await composition.promote({
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'image',
      contentIdentity: artifact.contentIdentity,
      targetLibrary: 'public_url',
      name: 'Generated.png',
    }, purpose === 'transport' ? 'transport' : undefined)

    expect(result).toMatchObject({
      targetLibrary: 'public_url',
      status: 'ready',
      asset: { assetUrl: expect.stringMatching(/^https:\/\/bucket\.oss-cn-beijing\.aliyuncs\.com\//u) },
    })
    expect(options.objectStorageService.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({ contentHash }),
      expect.objectContaining({ publicDomain: '' }),
    )
    if (purpose === 'transport') {
      expect(options.persistAsset).not.toHaveBeenCalled()
      expect(host.upsertRemoteAssetLink).toHaveBeenCalled()
    } else expect(options.persistAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetType: 'Image',
        libraryKind: 'public_url',
        contentHash,
        width: 7,
        height: 5,
      }),
    )
    expect(result.asset).not.toHaveProperty('contentHash')
  })

  it('promotes an owned provider-generated audio Artifact into public transport for downstream video', async () => {
    const directory = await createTemporaryDirectory('promotion-audio-store-')
    directories.push(directory)
    const audioStore = new AudioArtifactStore(join(directory, 'audio-artifacts'), directory)
    const sink = await audioStore.createSink({
      artifactId: 'generated-audio-artifact-1',
      runId: 'generated-audio-run-1',
      format: 'mp3',
      contentType: 'audio/mpeg',
      correlationId: 'promotion-audio-store-test',
      createdAt: '2026-09-03T00:00:00.000Z',
    })
    await sink.write(MP3_BYTES)
    await sink.close()
    const stored = sink.result()
    expect(await audioStore.get(stored.id)).toEqual(stored)

    const artifact: GenerationArtifact = {
      id: stored.id,
      workflowId: 'workflow-audio-1',
      runId: stored.runId,
      nodeId: 'audio-node-1',
      mediaKind: 'audio',
      role: 'audio',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      origin: 'provider_generation',
      locator: { kind: 'controlled_local', url: stored.fileUrl },
      contentIdentity: stored.contentIdentity,
      metadata: {
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        contentHash: stored.contentHash,
      },
      createdAt: stored.createdAt,
    }
    let currentArtifact = artifact
    const host = {
      getArtifact: vi.fn(async () => currentArtifact),
      findRemoteAssetLink: vi.fn(async () => undefined),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(
        async (
          _workflowId: string,
          _runId: string,
          _artifactId: string,
          _expectedContentIdentity: string,
          _expectedLinkRevision: number | undefined,
          link: RemoteAssetLink,
        ) => {
          currentArtifact = {
            ...currentArtifact,
            remoteAssetLinks: [
              ...(currentArtifact.remoteAssetLinks ?? []).filter((candidate) => candidate.targetKey !== link.targetKey),
              link,
            ],
          }
          return currentArtifact
        },
      ),
    }
    const options = dependencies(host)
    options.resolveMediaArtifact.mockImplementation((artifactId) => audioStore.resolve(artifactId))
    options.objectStorageService.headObject
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValue({ exists: true, size: stored.sizeBytes, contentHash: stored.contentHash })
    options.objectStorageService.uploadFile.mockImplementation(async (input) => ({
      vendor: 'aliyun-oss' as const,
      bucket: 'bucket',
      key: input.objectKey,
      url: `https://cdn.example.test/${input.objectKey}`,
      publicUrl: `https://cdn.example.test/${input.objectKey}`,
      size: input.size,
      mimeType: input.mimeType,
    }))
    const composition = createAssetPromotionMain(options)

    const result = await composition.promote({
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'audio',
      contentIdentity: artifact.contentIdentity,
      targetLibrary: 'public_url',
      name: 'Generated audio for video reference',
    })

    expect(options.resolveMediaArtifact).toHaveBeenCalledWith(stored.id, 'audio')
    expect(options.objectStorageService.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: stored.filePath,
        mimeType: stored.mimeType,
        size: stored.sizeBytes,
        contentHash: stored.contentHash,
      }),
      expect.any(Object),
    )
    expect(options.persistAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetType: 'Audio',
        sourceType: 'remote',
        libraryKind: 'public_url',
        assetUrl: expect.stringMatching(/^https:\/\/cdn\.example\.test\//u),
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        contentHash: stored.contentHash,
      }),
    )
    expect(result).toMatchObject({
      mediaKind: 'audio',
      contentIdentity: stored.contentIdentity,
      targetLibrary: 'public_url',
      status: 'ready',
      asset: {
        assetType: 'Audio',
        assetUrl: expect.stringMatching(/^https:\/\/cdn\.example\.test\//u),
        libraryKind: 'public_url',
      },
    })
    expect(JSON.stringify(result)).not.toContain(stored.filePath)
    expect(JSON.stringify(result)).not.toContain(stored.fileUrl)
  })

  it.each([
    { mediaKind: 'video' as const, assetType: 'Video' as const, mimeType: 'video/mp4', fileName: 'artifact.mp4' },
    { mediaKind: 'audio' as const, assetType: 'Audio' as const, mimeType: 'audio/mpeg', fileName: 'artifact.mp3' },
  ])(
    'persists the verified promotion hash for public $mediaKind assets',
    async ({ mediaKind, assetType, mimeType, fileName }) => {
      const directory = await createTemporaryDirectory(`promotion-${mediaKind}-`)
      directories.push(directory)
      const filePath = join(directory, fileName)
      const bytes = Buffer.from(`owned ${mediaKind} bytes`)
      const contentHash = createHash('sha256').update(bytes).digest('hex')
      await writeFile(filePath, bytes)
      const artifact: GenerationArtifact = {
        id: `artifact-public-${mediaKind}`,
        workflowId: 'workflow-1',
        runId: `run-${mediaKind}`,
        nodeId: `${mediaKind}-node-1`,
        mediaKind,
        role: mediaKind,
        outputIndex: 0,
        isPrimary: true,
        availability: 'available',
        locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/artifact-public-${mediaKind}` },
        contentIdentity: `sha256:${contentHash}`,
        metadata: { mimeType, sizeBytes: bytes.byteLength, contentHash },
        createdAt: '2026-08-17T00:00:00.000Z',
      }
      let currentArtifact = artifact
      const host = {
        getArtifact: vi.fn(async () => currentArtifact),
        findRemoteAssetLink: vi.fn(async () => undefined),
        listRecoverableRemoteAssetLinks: vi.fn(async () => []),
        upsertRemoteAssetLink: vi.fn(
          async (
            _workflowId: string,
            _runId: string,
            _artifactId: string,
            _expectedContentIdentity: string,
            _expectedLinkRevision: number | undefined,
            link: RemoteAssetLink,
          ) => {
            currentArtifact = {
              ...currentArtifact,
              remoteAssetLinks: [
                ...(currentArtifact.remoteAssetLinks ?? []).filter(
                  (candidate) => candidate.targetKey !== link.targetKey,
                ),
                link,
              ],
            }
            return currentArtifact
          },
        ),
      }
      const options = dependencies(host)
      options.resolveMediaArtifact.mockResolvedValue({ filePath, mimeType })
      options.objectStorageService.headObject
        .mockResolvedValueOnce({ exists: false })
        .mockResolvedValue({ exists: true, size: bytes.byteLength, contentHash })
      options.objectStorageService.uploadFile.mockImplementation(async (input) => ({
        vendor: 'aliyun-oss' as const,
        bucket: 'bucket',
        key: input.objectKey,
        url: `https://cdn.example.test/${input.objectKey}`,
        publicUrl: `https://cdn.example.test/${input.objectKey}`,
        size: input.size,
        mimeType: input.mimeType,
      }))
      const composition = createAssetPromotionMain(options)

      const result = await composition.promote({
        workflowId: artifact.workflowId,
        runId: artifact.runId,
        nodeId: artifact.nodeId,
        artifactId: artifact.id,
        mediaKind,
        contentIdentity: artifact.contentIdentity,
        targetLibrary: 'public_url',
        name: `Generated ${mediaKind}`,
      })

      expect(options.persistAsset).toHaveBeenCalledWith(
        expect.objectContaining({
          assetType,
          libraryKind: 'public_url',
          contentHash,
          objectStorageVendor: 'aliyun-oss',
          objectStorageBucket: 'bucket',
        }),
      )
      expect(result.asset).not.toHaveProperty('contentHash')
    },
  )

  it('registers an existing local artifact without copying bytes or exposing its path', async () => {
    const directory = await createTemporaryDirectory('promotion-main-')
    directories.push(directory)
    const filePath = join(directory, 'artifact.png')
    const bytes = await imageBytes(11, 9)
    await writeFile(filePath, bytes)
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    const controlledUrl = 'hoodmagic-image://artifact/artifact-1'
    const artifact: GenerationArtifact = {
      id: 'artifact-1',
      workflowId: 'workflow-1',
      runId: 'run-1',
      nodeId: 'node-1',
      mediaKind: 'image',
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: controlledUrl },
      contentIdentity: `sha256:${contentHash}`,
      metadata: { mimeType: 'image/png', sizeBytes: bytes.byteLength, contentHash },
      createdAt: '2026-07-28T00:00:00.000Z',
    }
    const host = { getArtifact: vi.fn(async () => artifact) }
    const resolveLocalArtifact = vi.fn(async () => ({
      id: artifact.id,
      filePath,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      contentHash,
    }))
    const options = dependencies(host)
    options.resolveImageArtifact.mockImplementation(resolveLocalArtifact)
    const composition = createAssetPromotionMain(options)

    const result = await composition.promote({
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'image',
      contentIdentity: artifact.contentIdentity,
      targetLibrary: 'local',
      name: 'Generated.png',
    })

    expect(resolveLocalArtifact).toHaveBeenCalledWith(artifact.id)
    expect(options.materializePromotedGenerationAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        localFilePath: filePath,
        contentHash,
        assetUrl: controlledUrl,
        width: 11,
        height: 9,
      }),
    )
    expect(result.asset).not.toHaveProperty('localFilePath')
    expect(result.asset).not.toHaveProperty('contentHash')
  })

  it('promotes a V2 image only through its verified content-addressed local resolver', async () => {
    const directory = await createTemporaryDirectory('promotion-native-image-')
    directories.push(directory)
    const bytes = await imageBytes(13, 8)
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    const filePath = join(directory, `${contentHash}.png`)
    await writeFile(filePath, bytes)
    const controlledUrl = `hoodmagic-image://generation-content/${contentHash}`
    const artifact: GenerationArtifact = {
      id: 'artifact-v2-1',
      workflowId: 'workflow-1',
      runId: 'run-v2-1',
      nodeId: 'image-node-1',
      mediaKind: 'image',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: controlledUrl },
      contentIdentity: `sha256:${contentHash}`,
      metadata: {
        storage: 'managed_local',
        contentHash,
        mimeType: 'image/png',
        width: 13,
        height: 8,
        sizeBytes: bytes.byteLength,
        outputIndex: 0,
      },
      createdAt: '2026-07-31T00:00:00.000Z',
    }
    const options = dependencies({ getArtifact: vi.fn(async () => artifact) })
    options.resolveNativeImageContent.mockResolvedValue({
      filePath,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      contentHash,
    })
    const composition = createAssetPromotionMain(options)

    await expect(
      composition.promote({
        workflowId: artifact.workflowId,
        runId: artifact.runId,
        nodeId: artifact.nodeId,
        artifactId: artifact.id,
        mediaKind: 'image',
        contentIdentity: artifact.contentIdentity,
        targetLibrary: 'local',
        name: 'Native.png',
      }),
    ).resolves.toMatchObject({ targetLibrary: 'local', status: 'ready' })

    expect(options.resolveNativeImageContent).toHaveBeenCalledWith(contentHash)
    expect(options.resolveImageArtifact).not.toHaveBeenCalled()
    expect(options.materializePromotedGenerationAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetUrl: controlledUrl,
        contentHash,
        localFilePath: filePath,
        width: 13,
        height: 8,
      }),
    )
  })

  it('derives and adopts the authoritative projected legacy-video identity in Main', async () => {
    const legacy: LegacyVideoRun = {
      id: 'legacy-run-1',
      commandId: 'legacy-command-1',
      workflowId: 'workflow-1',
      nodeId: 'video-node-1',
      status: 'succeeded',
      inputSnapshot: { prompt: 'test' },
      request: { provider: 'hoodmagic', model: 'video-model' },
      taskId: 'provider-task-1',
      output: {
        availability: 'available',
        localFileUrl: 'hoodmagic-media://artifact/provider-task-1',
        createdAt: '2026-07-28T00:00:01.000Z',
      },
      createdAt: '2026-07-28T00:00:00.000Z',
      updatedAt: '2026-07-28T00:00:01.000Z',
      completedAt: '2026-07-28T00:00:01.000Z',
    }
    const adoptReadOnlyProjection = vi.fn(async (_run, artifacts) => artifacts)
    const options = dependencies({ adoptReadOnlyProjection })
    options.resolveLegacyVideoRun.mockResolvedValue(legacy)
    const composition = createAssetPromotionMain(options)

    await expect(
      composition.resolveSource({
        workflowId: legacy.workflowId,
        runId: legacy.id,
        nodeId: legacy.nodeId,
        mediaKind: 'video',
      }),
    ).resolves.toEqual({
      workflowId: legacy.workflowId,
      runId: legacy.id,
      nodeId: legacy.nodeId,
      artifactId: `legacy-video-artifact:${legacy.id}:0`,
      mediaKind: 'video',
      contentIdentity: 'hoodmagic-media://artifact/provider-task-1',
    })
    expect(adoptReadOnlyProjection).toHaveBeenCalledTimes(1)
  })
})
