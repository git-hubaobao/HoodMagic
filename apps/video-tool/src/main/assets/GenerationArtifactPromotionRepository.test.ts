import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GenerationArtifact, RemoteAssetLink } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { ArtifactPromotionIdentity } from './assetPromotionTypes'
import {
  type ControlledPromotionLocator,
  GenerationArtifactPromotionRepository,
} from './GenerationArtifactPromotionRepository'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const media = {
  audio: { mimeType: 'audio/mpeg', protocol: 'hoodmagic-media' },
  image: { mimeType: 'image/png', protocol: 'hoodmagic-image' },
  video: { mimeType: 'video/mp4', protocol: 'hoodmagic-media' },
} as const

const link = (revision = 0): RemoteAssetLink => ({
  targetKey: 'target-1',
  targetKind: 'public_url',
  contentHash: 'a'.repeat(64),
  status: 'pending',
  createState: 'not_started',
  revision,
  storage: {
    vendor: 'aliyun-oss',
    accountScope: 'oss-account',
    bucket: 'bucket',
    objectKey: `generated/${'a'.repeat(64)}.bin`,
  },
  updatedAt: '2026-07-28T00:00:00.000Z',
})

const fixture = async (mediaKind: keyof typeof media) => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-promotion-repository-'))
  directories.push(directory)
  const bytes = Buffer.from(`valid-${mediaKind}`)
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  const filePath = join(directory, `artifact-${mediaKind}.bin`)
  await writeFile(filePath, bytes)
  const identity: ArtifactPromotionIdentity = {
    workflowId: 'workflow-1',
    runId: 'run-1',
    nodeId: 'node-1',
    artifactId: `artifact-${mediaKind}`,
    mediaKind,
    contentIdentity: `sha256:${contentHash}`,
  }
  const artifact: GenerationArtifact = {
    id: identity.artifactId,
    runId: identity.runId,
    workflowId: identity.workflowId,
    nodeId: identity.nodeId,
    mediaKind,
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: {
      kind: 'controlled_local',
      url: `${media[mediaKind].protocol}://artifact/${identity.artifactId}`,
    },
    contentIdentity: identity.contentIdentity,
    metadata: {
      mimeType: media[mediaKind].mimeType,
      sizeBytes: bytes.byteLength,
      contentHash,
    },
    createdAt: '2026-07-28T00:00:00.000Z',
    remoteAssetLinks: [],
  }
  return { artifact, bytes, contentHash, filePath, identity }
}

describe('GenerationArtifactPromotionRepository', () => {
  test.each(['image', 'video', 'audio'] as const)('resolves an exact owned %s file', async (mediaKind) => {
    const { artifact, bytes, contentHash, filePath, identity } = await fixture(mediaKind)
    const host = {
      getArtifact: vi.fn(async () => artifact),
      findRemoteAssetLink: vi.fn(),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(),
    }
    const resolveLocalArtifact = vi.fn(async () => ({
      filePath,
      mimeType: media[mediaKind].mimeType,
      sizeBytes: bytes.byteLength,
      contentHash,
    }))
    const repository = new GenerationArtifactPromotionRepository({ host, resolveLocalArtifact })

    await expect(repository.resolve(identity)).resolves.toEqual({
      identity,
      filePath,
      mimeType: media[mediaKind].mimeType,
      sizeBytes: bytes.byteLength,
      contentHash,
    })
    expect(resolveLocalArtifact).toHaveBeenCalledWith(artifact, { kind: 'artifact', artifactId: identity.artifactId })
  })

  test('resolves a projected legacy video by its authoritative controlled locator id', async () => {
    const { artifact, bytes, contentHash, filePath, identity } = await fixture('video')
    const projectedArtifact = {
      ...artifact,
      id: 'legacy-video-artifact:legacy-run-1:0',
      locator: {
        kind: 'controlled_local' as const,
        url: 'hoodmagic-media://artifact/provider-task-1',
      },
      legacyProjection: true,
    }
    const projectedIdentity = {
      ...identity,
      artifactId: projectedArtifact.id,
    }
    const host = {
      getArtifact: vi.fn(async () => projectedArtifact),
      findRemoteAssetLink: vi.fn(),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(),
    }
    const resolveLocalArtifact = vi.fn(async () => ({
      filePath,
      mimeType: 'video/mp4',
      sizeBytes: bytes.byteLength,
      contentHash,
    }))
    const repository = new GenerationArtifactPromotionRepository({ host, resolveLocalArtifact })

    await expect(repository.resolve(projectedIdentity)).resolves.toMatchObject({
      identity: projectedIdentity,
      filePath,
      mimeType: 'video/mp4',
      sizeBytes: bytes.byteLength,
      contentHash,
    })
    expect(resolveLocalArtifact).toHaveBeenCalledWith(projectedArtifact, {
      kind: 'artifact',
      artifactId: 'provider-task-1',
    })
  })

  test('resolves a V2 image only through a validated native content hash locator', async () => {
    const { artifact: legacyArtifact, bytes, contentHash, filePath, identity } = await fixture('image')
    const artifact: GenerationArtifact = {
      ...legacyArtifact,
      locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${contentHash}` },
      metadata: {
        storage: 'managed_local',
        contentHash,
        mimeType: 'image/png',
        width: 3,
        height: 2,
        sizeBytes: bytes.byteLength,
        outputIndex: 0,
      },
      legacyProjection: false,
    }
    const host = {
      getArtifact: vi.fn(async () => artifact),
      findRemoteAssetLink: vi.fn(),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(),
    }
    const resolveLocalArtifact = vi.fn(async (_artifact: GenerationArtifact, locator: ControlledPromotionLocator) =>
      locator.kind === 'generation_image_content' && locator.contentHash === contentHash
        ? { filePath, mimeType: 'image/png', sizeBytes: bytes.byteLength, contentHash }
        : undefined,
    )
    const repository = new GenerationArtifactPromotionRepository({ host, resolveLocalArtifact })

    await expect(repository.resolve(identity)).resolves.toMatchObject({
      identity,
      filePath,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      contentHash,
    })
    expect(resolveLocalArtifact).toHaveBeenCalledWith(artifact, { kind: 'generation_image_content', contentHash })

    host.getArtifact.mockResolvedValueOnce({
      ...artifact,
      metadata: { ...artifact.metadata, contentHash: 'b'.repeat(64) },
    })
    await expect(repository.resolve(identity)).resolves.toBeUndefined()

    host.getArtifact.mockResolvedValueOnce({
      ...artifact,
      metadata: { ...artifact.metadata, remoteUrl: 'https://signed.example.test/?token=secret' },
    })
    await expect(repository.resolve(identity)).resolves.toBeUndefined()
  })

  test('rejects a node, media, content, or controlled-locator identity mismatch before local resolution', async () => {
    const { artifact, filePath, identity } = await fixture('image')
    const host = {
      getArtifact: vi.fn(async () => artifact),
      findRemoteAssetLink: vi.fn(),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(),
    }
    const resolveLocalArtifact = vi.fn(async () => ({
      filePath,
      mimeType: 'image/png',
      sizeBytes: 1,
    }))
    const repository = new GenerationArtifactPromotionRepository({ host, resolveLocalArtifact })

    await expect(repository.resolve({ ...identity, nodeId: 'other-node' })).resolves.toBeUndefined()
    await expect(repository.resolve({ ...identity, mediaKind: 'video' })).resolves.toBeUndefined()
    await expect(repository.resolve({ ...identity, contentIdentity: 'sha256:changed' })).resolves.toBeUndefined()
    expect(resolveLocalArtifact).not.toHaveBeenCalled()

    const wrongLocator = { ...artifact, locator: { kind: 'controlled_local' as const, url: 'file:///tmp/output.png' } }
    host.getArtifact.mockResolvedValueOnce(wrongLocator)
    await expect(repository.resolve(identity)).resolves.toBeUndefined()
  })

  test('maps cross-workflow lookup and recovery matches back to complete source identities', async () => {
    const { artifact, identity } = await fixture('audio')
    const remoteLink = link()
    const host = {
      getArtifact: vi.fn(async () => artifact),
      findRemoteAssetLink: vi.fn(async () => ({ artifact, link: remoteLink })),
      listRecoverableRemoteAssetLinks: vi.fn(async () => [{ artifact, link: remoteLink }]),
      upsertRemoteAssetLink: vi.fn(),
    }
    const repository = new GenerationArtifactPromotionRepository({
      host,
      resolveLocalArtifact: vi.fn(),
    })
    const query = {
      contentHash: remoteLink.contentHash,
      targetKind: remoteLink.targetKind,
      targetKey: remoteLink.targetKey,
    }

    await expect(repository.findRemoteLink(query)).resolves.toEqual({ source: identity, link: remoteLink })
    await expect(repository.listRecoverableRemoteLinks()).resolves.toEqual([{ source: identity, link: remoteLink }])
  })

  test('returns undefined on a revision CAS conflict without hiding a repository failure', async () => {
    const { artifact, identity } = await fixture('image')
    let authoritative = { ...artifact, remoteAssetLinks: [link(0)] }
    const host = {
      getArtifact: vi.fn(async () => authoritative),
      findRemoteAssetLink: vi.fn(),
      listRecoverableRemoteAssetLinks: vi.fn(async () => []),
      upsertRemoteAssetLink: vi.fn(async () => {
        authoritative = { ...authoritative, remoteAssetLinks: [link(1)] }
        throw new Error('revision conflict')
      }),
    }
    const repository = new GenerationArtifactPromotionRepository({
      host,
      resolveLocalArtifact: vi.fn(),
    })

    await expect(
      repository.compareAndSetRemoteLink(identity, identity.contentIdentity, 0, link(1)),
    ).resolves.toBeUndefined()

    host.upsertRemoteAssetLink.mockImplementationOnce(async () => {
      throw new Error('disk unavailable')
    })
    await expect(repository.compareAndSetRemoteLink(identity, identity.contentIdentity, 1, link(2))).rejects.toThrow(
      'disk unavailable',
    )

    host.upsertRemoteAssetLink.mockRejectedValueOnce(new Error('write unavailable'))
    host.getArtifact.mockResolvedValueOnce(authoritative).mockRejectedValueOnce(new Error('read unavailable'))
    await expect(repository.compareAndSetRemoteLink(identity, identity.contentIdentity, 1, link(2))).rejects.toThrow(
      'write unavailable',
    )
  })
})
