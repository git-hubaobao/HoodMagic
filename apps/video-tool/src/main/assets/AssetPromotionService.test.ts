import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  type ArtifactPromotionIdentity,
  type ArtifactPromotionRepository,
  type ArtifactPromotionTarget,
  type ArtifactRemoteLink,
  AssetPromotionError,
  AssetPromotionService,
  buildContentAddressedObjectKey,
  createArtifactPromotionTargetKey,
  type ObjectStoragePromotionPort,
  type PromoteArtifactInput,
  type RemoteAssetPromotionPort,
  type RemoteAssetRecord,
  RemoteAssetSubmissionUnknownError,
  type ResolvedLocalArtifact,
} from './AssetPromotionService'

const directories: string[] = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const identity = (mediaKind: ArtifactPromotionIdentity['mediaKind'] = 'image'): ArtifactPromotionIdentity => ({
  workflowId: 'workflow-1',
  runId: 'run-1',
  nodeId: 'node-1',
  artifactId: `artifact-${mediaKind}`,
  mediaKind,
  contentIdentity: `identity-${mediaKind}`,
})

const target = (
  kind: ArtifactPromotionTarget['kind'] = 'public_url',
  options: Readonly<{ account?: string; cleanup?: 'retain' | 'delete_after_remote_active' }> = {},
): ArtifactPromotionTarget => {
  const storage = {
    vendor: 'aliyun-oss',
    accountScope: options.account ?? 'storage-account-1',
    region: 'cn-test',
    endpoint: 'https://oss.example.com',
    bucket: 'bucket',
    keyPrefix: 'hoodmagic',
    publicDomain: 'https://cdn.example.com',
  }
  return kind === 'public_url'
    ? { kind, storage }
    : {
        kind,
        storage,
        remoteAsset: { provider: 'hoodmagic-assets', accountScope: 'asset-account-1', groupId: 7 },
        cleanupPolicy: options.cleanup ?? 'retain',
      }
}

class MemoryArtifactRepository implements ArtifactPromotionRepository {
  readonly writes: ArtifactRemoteLink[] = []
  readonly sources: ResolvedLocalArtifact[] = []
  private readonly linksByArtifact = new Map<string, ArtifactRemoteLink[]>()

  constructor(source: ResolvedLocalArtifact) {
    this.addSource(source)
  }

  addSource(source: ResolvedLocalArtifact): void {
    this.sources.push(source)
    this.linksByArtifact.set(source.identity.artifactId, [])
  }

  inject(owner: ArtifactPromotionIdentity, link: ArtifactRemoteLink): void {
    this.linksByArtifact.get(owner.artifactId)?.push(link)
  }

  latest(owner: ArtifactPromotionIdentity): ArtifactRemoteLink | undefined {
    return this.linksByArtifact.get(owner.artifactId)?.at(-1)
  }

  resolve = vi.fn(async (requested: ArtifactPromotionIdentity) =>
    this.sources.find((source) => JSON.stringify(source.identity) === JSON.stringify(requested)),
  )

  getRemoteLinks = vi.fn(async (owner: ArtifactPromotionIdentity) => this.linksByArtifact.get(owner.artifactId) ?? [])

  findRemoteLink = vi.fn(async (query) => {
    for (const source of this.sources) {
      const link = (this.linksByArtifact.get(source.identity.artifactId) ?? []).find(
        (candidate) =>
          candidate.contentHash === query.contentHash &&
          candidate.targetKind === query.targetKind &&
          candidate.targetKey === query.targetKey,
      )
      if (link) return { source: source.identity, link }
    }
    return undefined
  })

  listRecoverableRemoteLinks = vi.fn(async () => {
    const matches = []
    for (const source of this.sources) {
      for (const link of this.linksByArtifact.get(source.identity.artifactId) ?? []) {
        if (link.status !== 'ready' || link.cleanup?.status === 'pending' || link.cleanup?.status === 'failed') {
          matches.push({ source: source.identity, link })
        }
      }
    }
    return matches
  })

  compareAndSetRemoteLink = vi.fn(
    async (
      owner: ArtifactPromotionIdentity,
      expectedContentIdentity: string,
      expectedRevision: number | undefined,
      link: ArtifactRemoteLink,
    ) => {
      if (owner.contentIdentity !== expectedContentIdentity) return undefined
      const links = this.linksByArtifact.get(owner.artifactId)
      if (!links) throw new Error('Unknown test artifact.')
      const index = links.findIndex((candidate) => candidate.targetKey === link.targetKey)
      const current = links[index]
      if (current?.revision !== expectedRevision || link.revision !== (current?.revision ?? -1) + 1) return undefined
      this.writes.push(link)
      if (index < 0) links.push(link)
      else links[index] = link
      return link
    },
  )
}

const sourceFile = async (
  mediaKind: ArtifactPromotionIdentity['mediaKind'] = 'image',
  bytes = Buffer.from(`verified-${mediaKind}`),
): Promise<ResolvedLocalArtifact> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-asset-promotion-'))
  directories.push(directory)
  const mimeType = mediaKind === 'image' ? 'image/png' : mediaKind === 'video' ? 'video/mp4' : 'audio/mpeg'
  const filePath = join(directory, `artifact.${mimeType.split('/')[1]}`)
  await writeFile(filePath, bytes)
  return {
    identity: identity(mediaKind),
    filePath,
    mimeType,
    sizeBytes: bytes.byteLength,
    contentHash: createHash('sha256').update(bytes).digest('hex'),
  }
}

const sourceHash = (source: ResolvedLocalArtifact): string => {
  if (!source.contentHash) throw new Error('Test source requires a content hash.')
  return source.contentHash
}

const storageFixture = () => {
  const objects = new Map<string, { bytes: Buffer; contentHash: string; mimeType: string }>()
  const scoped = (storage: ArtifactPromotionTarget['storage'], key: string) => `${storage.accountScope}\0${key}`
  const port: ObjectStoragePromotionPort = {
    headObject: vi.fn(async (storage, key) => {
      const object = objects.get(scoped(storage, key))
      return object
        ? { exists: true, sizeBytes: object.bytes.length, contentHash: object.contentHash }
        : { exists: false }
    }),
    uploadFile: vi.fn(async (storage, input) => {
      const bytes = await readFile(input.filePath)
      objects.set(scoped(storage, input.objectKey), {
        bytes,
        contentHash: input.contentHash,
        mimeType: input.mimeType,
      })
      return { objectKey: input.objectKey, sizeBytes: bytes.length, mimeType: input.mimeType }
    }),
    deleteObject: vi.fn(async (storage, key) => {
      objects.delete(scoped(storage, key))
    }),
    publicUrl: vi.fn((_storage, key) => `https://cdn.example.com/${key}`),
  }
  return { objects, port, scoped }
}

const providerFixture = (status: RemoteAssetRecord['status'] = 'Active') => {
  const port: RemoteAssetPromotionPort = {
    create: vi.fn<RemoteAssetPromotionPort['create']>(async (_target, request) => ({
      id: 'remote-1',
      assetType: request.assetType,
      groupId: request.groupId,
      status,
      ...(status === 'Active' ? { transportLocator: 'asset://remote-1' } : {}),
    })),
    get: vi.fn<RemoteAssetPromotionPort['get']>(async (_target, id) => ({
      id,
      assetType: 'Image',
      groupId: 7,
      status: 'Active',
      transportLocator: `asset://${id}`,
    })),
  }
  return port
}

const storedLink = (
  source: ResolvedLocalArtifact,
  promotionTarget: ArtifactPromotionTarget,
  changes: Partial<ArtifactRemoteLink>,
): ArtifactRemoteLink => {
  const objectKey = buildContentAddressedObjectKey(
    promotionTarget.storage.keyPrefix,
    source.identity.mediaKind,
    sourceHash(source),
    source.mimeType,
  )
  return {
    targetKey: createArtifactPromotionTargetKey(promotionTarget),
    targetKind: promotionTarget.kind,
    contentHash: sourceHash(source),
    status: 'pending',
    createState: 'not_started',
    revision: 0,
    storage: {
      vendor: promotionTarget.storage.vendor,
      accountScope: promotionTarget.storage.accountScope,
      bucket: promotionTarget.storage.bucket,
      objectKey,
    },
    cleanup: { policy: 'retain', status: 'not_required' },
    updatedAt: '2026-07-27T00:00:00.000Z',
    ...changes,
  }
}

describe('AssetPromotionService durable state machine', () => {
  test.each([
    ['image', 'image/png', 'generated-images', 'png'],
    ['video', 'video/mp4', 'generated-videos', 'mp4'],
    ['audio', 'audio/mpeg', 'generated-audio', 'mp3'],
  ] as const)('builds stable content-addressed %s keys', (kind, mime, directory, extension) => {
    const hash = 'a'.repeat(64)
    expect(buildContentAddressedObjectKey('team/results', kind, hash, mime)).toBe(
      `team/results/${directory}/sha256/aa/${hash}.${extension}`,
    )
  })

  test('includes account and cleanup policy in the target identity', () => {
    const keys = [
      createArtifactPromotionTargetKey(target('provider_asset')),
      createArtifactPromotionTargetKey(target('provider_asset', { account: 'other' })),
      createArtifactPromotionTargetKey(target('provider_asset', { cleanup: 'delete_after_remote_active' })),
    ]
    expect(new Set(keys)).toHaveLength(3)
  })

  test.each(['image', 'video', 'audio'] as const)(
    'promotes %s through revision CAS and releases its lease',
    async (kind) => {
      const source = await sourceFile(kind)
      const artifacts = new MemoryArtifactRepository(source)
      const { port } = storageFixture()
      const service = new AssetPromotionService({
        artifacts,
        objectStorage: port,
        leaseOwner: 'instance-a',
        now: () => '2026-07-28T00:00:00.000Z',
      })

      const result = await service.promote({ source: source.identity, target: target(), name: 'Result' })

      expect(result.link).toMatchObject({ status: 'ready', createState: 'not_started' })
      expect(result.link.lease).toBeUndefined()
      expect(artifacts.writes.map((link) => link.revision)).toEqual(artifacts.writes.map((_, index) => index))
      expect(artifacts.writes.map((link) => link.status)).toContain('uploading')
      expect(port.headObject).toHaveBeenCalledTimes(2)
    },
  )

  test('fails closed on a CAS conflict before transport work', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    artifacts.compareAndSetRemoteLink.mockResolvedValueOnce(undefined)
    const { port } = storageFixture()
    const service = new AssetPromotionService({ artifacts, objectStorage: port })

    await expect(service.promote({ source: source.identity, target: target(), name: 'Result' })).rejects.toMatchObject({
      code: 'promotion_state_conflict',
      retryable: true,
    })
    expect(port.headObject).not.toHaveBeenCalled()
  })

  test('persists submitting before invoking remote create and binds the returned identity', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    vi.mocked(remoteAssets.create).mockImplementation(async (_target, request) => {
      expect(artifacts.latest(source.identity)).toMatchObject({
        status: 'submitting',
        createState: 'submitting',
      })
      expect(artifacts.latest(source.identity)?.remoteAsset).toBeUndefined()
      return {
        id: 'remote-1',
        assetType: request.assetType,
        groupId: request.groupId,
        status: 'Active',
        transportLocator: 'asset://remote-1',
      }
    })
    const service = new AssetPromotionService({ artifacts, objectStorage: port, remoteAssets })

    const result = await service.promote({
      source: source.identity,
      target: target('provider_asset'),
      name: 'Generated.png',
    })

    expect(result.link).toMatchObject({
      status: 'ready',
      createState: 'bound',
      remoteAsset: { assetId: 'remote-1', provider: 'hoodmagic-assets', accountScope: 'asset-account-1' },
    })
    expect(result.link.lease).toBeUndefined()
  })

  test('seals an ambiguous create outcome and never automatically creates again', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    vi.mocked(remoteAssets.create).mockRejectedValue(new RemoteAssetSubmissionUnknownError())
    const service = new AssetPromotionService({ artifacts, objectStorage: port, remoteAssets })
    const input = {
      source: source.identity,
      target: target('provider_asset'),
      name: 'Generated.png',
    } satisfies PromoteArtifactInput

    await expect(service.promote(input)).rejects.toMatchObject({
      code: 'remote_asset_submission_unknown',
      retryable: false,
    })
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'failed',
      createState: 'outcome_unknown',
      errorCode: 'remote_asset_submission_unknown',
      retryable: false,
    })
    await expect(service.promote(input)).rejects.toMatchObject({ code: 'promotion_retry_blocked' })
    expect(remoteAssets.create).toHaveBeenCalledTimes(1)
  })

  test('allows retry after a create failure explicitly known to have no remote outcome', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    vi.mocked(remoteAssets.create)
      .mockRejectedValueOnce(new Error('connection rejected before submission'))
      .mockImplementationOnce(async (_target, request) => ({
        id: 'remote-retry',
        assetType: request.assetType,
        groupId: request.groupId,
        status: 'Active',
        transportLocator: 'asset://remote-retry',
      }))
    const service = new AssetPromotionService({ artifacts, objectStorage: port, remoteAssets })
    const input = {
      source: source.identity,
      target: target('provider_asset'),
      name: 'Generated.png',
    } satisfies PromoteArtifactInput

    await expect(service.promote(input)).rejects.toMatchObject({ code: 'promotion_transport_failed', retryable: true })
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'failed',
      createState: 'not_started',
      retryable: true,
    })
    await expect(service.promote(input)).resolves.toMatchObject({ transportLocator: 'asset://remote-retry' })
    expect(remoteAssets.create).toHaveBeenCalledTimes(2)
  })

  test('recovery converts a crashed unbound submitting window to outcome_unknown', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset')
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        status: 'submitting',
        createState: 'submitting',
        lease: { owner: 'dead-instance', expiresAt: '2026-07-27T00:00:00.000Z' },
      }),
    )
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      leaseOwner: 'new-instance',
      now: () => '2026-07-28T00:00:00.000Z',
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 1, failed: 0 })
    expect(artifacts.latest(source.identity)).toMatchObject({ status: 'failed', createState: 'outcome_unknown' })
    expect(remoteAssets.create).not.toHaveBeenCalled()
  })

  test('recovery queries a bound processing asset without resolving bytes or recreating', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset')
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        status: 'processing',
        createState: 'bound',
        remoteAsset: {
          provider: 'hoodmagic-assets',
          accountScope: 'asset-account-1',
          groupId: 7,
          assetId: 'remote-recovered',
        },
      }),
    )
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    const input = { source: source.identity, target: promotionTarget, name: 'Recovered.png' }
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      resolveRecoveryTarget: vi.fn(async () => input),
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 1, blocked: 0, failed: 0 })
    expect(remoteAssets.get).toHaveBeenCalledWith(
      expect.objectContaining({ accountScope: 'asset-account-1' }),
      'remote-recovered',
    )
    expect(remoteAssets.create).not.toHaveBeenCalled()
    expect(artifacts.resolve).not.toHaveBeenCalled()
    expect(artifacts.latest(source.identity)).toMatchObject({ status: 'ready', createState: 'bound' })
  })

  test('recovery persists a bound query failure and releases its lease', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset')
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        status: 'processing',
        createState: 'bound',
        remoteAsset: {
          provider: 'hoodmagic-assets',
          accountScope: 'asset-account-1',
          groupId: 7,
          assetId: 'remote-unavailable',
        },
      }),
    )
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    vi.mocked(remoteAssets.get).mockRejectedValue(new Error('private upstream failure'))
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 0, failed: 1 })
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'failed',
      createState: 'bound',
      errorCode: 'promotion_transport_failed',
      retryable: true,
    })
    expect(artifacts.latest(source.identity)?.lease).toBeUndefined()
    expect(JSON.stringify(artifacts.writes)).not.toContain('private upstream failure')
  })

  test('recovery rejects a corrupted provider account binding before remote access', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset')
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        status: 'processing',
        createState: 'bound',
        remoteAsset: {
          provider: 'hoodmagic-assets',
          accountScope: 'different-account',
          groupId: 7,
          assetId: 'remote-wrong-account',
        },
      }),
    )
    const { port } = storageFixture()
    const remoteAssets = providerFixture()
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 1, failed: 0 })
    expect(remoteAssets.get).not.toHaveBeenCalled()
    expect(port.deleteObject).not.toHaveBeenCalled()
  })

  test('recovery retries an expired pending upload only after resolving its exact target', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target()
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        lease: { owner: 'dead-instance', expiresAt: '2026-07-27T00:00:00.000Z' },
      }),
    )
    const { port } = storageFixture()
    const input = { source: source.identity, target: promotionTarget, name: 'Recovered.png' }
    const resolveRecoveryTarget = vi.fn(async () => input)
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget,
      leaseOwner: 'new-instance',
      now: () => '2026-07-28T00:00:00.000Z',
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 1, blocked: 0, failed: 0 })
    expect(resolveRecoveryTarget).toHaveBeenCalledTimes(1)
    expect(port.uploadFile).toHaveBeenCalledTimes(1)
    expect(artifacts.latest(source.identity)).toMatchObject({ status: 'ready' })
    expect(artifacts.latest(source.identity)?.lease).toBeUndefined()
  })

  test('recovery does not steal an unexpired foreign lease', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target()
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        lease: { owner: 'live-instance', expiresAt: '2026-07-28T00:05:00.000Z' },
      }),
    )
    const { port } = storageFixture()
    const resolveRecoveryTarget = vi.fn()
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget,
      leaseOwner: 'other-instance',
      now: () => '2026-07-28T00:00:00.000Z',
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 1, failed: 0 })
    expect(resolveRecoveryTarget).not.toHaveBeenCalled()
    expect(port.uploadFile).not.toHaveBeenCalled()
  })

  test('deletes an exact temporary object only after the remote asset is Active', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { objects, port, scoped } = storageFixture()
    const remoteAssets = providerFixture()
    vi.mocked(port.deleteObject).mockImplementation(async (storage, objectKey) => {
      expect(artifacts.latest(source.identity)).toMatchObject({
        status: 'ready',
        cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
      })
      objects.delete(scoped(storage, objectKey))
    })
    const service = new AssetPromotionService({ artifacts, objectStorage: port, remoteAssets })

    const result = await service.promote({
      source: source.identity,
      target: target('provider_asset', { cleanup: 'delete_after_remote_active' }),
      name: 'Generated.png',
    })

    expect(port.deleteObject).toHaveBeenCalledTimes(1)
    expect(result.link.cleanup).toEqual({ policy: 'delete_after_remote_active', status: 'completed' })
    expect(result.link.status).toBe('ready')
  })

  test('persists cleanup failure without failing an Active provider asset', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    vi.mocked(port.deleteObject).mockRejectedValue(new Error('secret upstream body'))
    const remoteAssets = providerFixture()
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      cleanupAttempts: 1,
    })

    await expect(
      service.promote({
        source: source.identity,
        target: target('provider_asset', { cleanup: 'delete_after_remote_active' }),
        name: 'Generated.png',
      }),
    ).resolves.toMatchObject({
      transportLocator: 'asset://remote-1',
      link: {
        status: 'ready',
        cleanup: {
          policy: 'delete_after_remote_active',
          status: 'failed',
          errorCode: 'promotion_cleanup_failed',
        },
      },
    })
    expect(JSON.stringify(artifacts.writes)).not.toContain('secret upstream body')
  })

  test('recovers a ready pending cleanup by exact target identity after restart', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset', { cleanup: 'delete_after_remote_active' })
    const pending = storedLink(source, promotionTarget, {
      status: 'ready',
      createState: 'bound',
      publicUrl: 'https://cdn.example.com/temporary.png',
      remoteAsset: {
        provider: 'hoodmagic-assets',
        accountScope: 'asset-account-1',
        groupId: 7,
        assetId: 'remote-active',
      },
      cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
    })
    artifacts.inject(source.identity, pending)
    const { objects, port, scoped } = storageFixture()
    objects.set(scoped(promotionTarget.storage, pending.storage.objectKey), {
      bytes: await readFile(source.filePath),
      contentHash: sourceHash(source),
      mimeType: source.mimeType,
    })
    const remoteAssets = providerFixture()
    const resolveRecoveryTarget = vi.fn(async () => ({
      source: source.identity,
      target: promotionTarget,
      name: 'Recovered.png',
    }))
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      resolveRecoveryTarget,
      leaseOwner: 'restarted-instance',
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 1, blocked: 0, failed: 0 })

    expect(port.deleteObject).toHaveBeenCalledWith(promotionTarget.storage, pending.storage.objectKey)
    expect(port.headObject).toHaveBeenNthCalledWith(1, promotionTarget.storage, pending.storage.objectKey)
    expect(resolveRecoveryTarget).toHaveBeenCalledWith({ source: source.identity, link: pending })
    expect(remoteAssets.get).not.toHaveBeenCalled()
    expect(remoteAssets.create).not.toHaveBeenCalled()
    expect(artifacts.resolve).not.toHaveBeenCalled()
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'ready',
      createState: 'bound',
      remoteAsset: { assetId: 'remote-active' },
      cleanup: { policy: 'delete_after_remote_active', status: 'completed' },
    })
  })

  test('retries a failed cleanup with bounded exponential backoff without failing the Active asset', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset', { cleanup: 'delete_after_remote_active' })
    const failed = storedLink(source, promotionTarget, {
      status: 'ready',
      createState: 'bound',
      publicUrl: 'https://cdn.example.com/temporary.png',
      remoteAsset: {
        provider: 'hoodmagic-assets',
        accountScope: 'asset-account-1',
        groupId: 7,
        assetId: 'remote-active',
      },
      cleanup: {
        policy: 'delete_after_remote_active',
        status: 'failed',
        errorCode: 'promotion_cleanup_failed',
      },
    })
    artifacts.inject(source.identity, failed)
    const { objects, port, scoped } = storageFixture()
    objects.set(scoped(promotionTarget.storage, failed.storage.objectKey), {
      bytes: await readFile(source.filePath),
      contentHash: sourceHash(source),
      mimeType: source.mimeType,
    })
    vi.mocked(port.deleteObject).mockRejectedValue(new Error('private deletion failure'))
    const delay = vi.fn(async () => undefined)
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
      cleanupAttempts: 3,
      cleanupBaseDelayMs: 100,
      cleanupMaxDelayMs: 150,
      delay,
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 0, failed: 1 })

    expect(port.deleteObject).toHaveBeenCalledTimes(3)
    expect(delay.mock.calls).toEqual([[100], [150]])
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'ready',
      createState: 'bound',
      remoteAsset: { assetId: 'remote-active' },
      cleanup: {
        policy: 'delete_after_remote_active',
        status: 'failed',
        errorCode: 'promotion_cleanup_failed',
      },
    })
    expect(artifacts.latest(source.identity)?.lease).toBeUndefined()
    expect(JSON.stringify(artifacts.writes)).not.toContain('private deletion failure')
  })

  test('caps cleanup attempts and backoff even when configuration exceeds safety bounds', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset', { cleanup: 'delete_after_remote_active' })
    const pending = storedLink(source, promotionTarget, {
      status: 'ready',
      createState: 'bound',
      remoteAsset: {
        provider: 'hoodmagic-assets',
        accountScope: 'asset-account-1',
        groupId: 7,
        assetId: 'remote-active',
      },
      cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
    })
    artifacts.inject(source.identity, pending)
    const { objects, port, scoped } = storageFixture()
    objects.set(scoped(promotionTarget.storage, pending.storage.objectKey), {
      bytes: await readFile(source.filePath),
      contentHash: sourceHash(source),
      mimeType: source.mimeType,
    })
    vi.mocked(port.deleteObject).mockRejectedValue(new Error('still unavailable'))
    const delay = vi.fn(async () => undefined)
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
      cleanupAttempts: 99,
      cleanupBaseDelayMs: 4_000,
      cleanupMaxDelayMs: 99_999,
      delay,
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 0, failed: 1 })
    expect(port.deleteObject).toHaveBeenCalledTimes(5)
    expect(delay.mock.calls).toEqual([[4_000], [5_000], [5_000], [5_000]])
    expect(artifacts.latest(source.identity)?.status).toBe('ready')
  })

  test('fails closed without deleting when cleanup object content identity differs', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset', { cleanup: 'delete_after_remote_active' })
    const pending = storedLink(source, promotionTarget, {
      status: 'ready',
      createState: 'bound',
      remoteAsset: {
        provider: 'hoodmagic-assets',
        accountScope: 'asset-account-1',
        groupId: 7,
        assetId: 'remote-active',
      },
      cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
    })
    artifacts.inject(source.identity, pending)
    const { objects, port, scoped } = storageFixture()
    objects.set(scoped(promotionTarget.storage, pending.storage.objectKey), {
      bytes: Buffer.from('different object'),
      contentHash: 'f'.repeat(64),
      mimeType: source.mimeType,
    })
    const delay = vi.fn(async () => undefined)
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
      delay,
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 0, blocked: 0, failed: 1 })
    expect(port.deleteObject).not.toHaveBeenCalled()
    expect(delay).not.toHaveBeenCalled()
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'ready',
      remoteAsset: { assetId: 'remote-active' },
      cleanup: {
        policy: 'delete_after_remote_active',
        status: 'failed',
        errorCode: 'promotion_cleanup_object_identity_invalid',
      },
    })
  })

  test('marks cleanup completed when a prior delete succeeded before persistence', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const promotionTarget = target('provider_asset', { cleanup: 'delete_after_remote_active' })
    artifacts.inject(
      source.identity,
      storedLink(source, promotionTarget, {
        status: 'ready',
        createState: 'bound',
        remoteAsset: {
          provider: 'hoodmagic-assets',
          accountScope: 'asset-account-1',
          groupId: 7,
          assetId: 'remote-active',
        },
        cleanup: { policy: 'delete_after_remote_active', status: 'pending' },
      }),
    )
    const { port } = storageFixture()
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      resolveRecoveryTarget: async () => ({
        source: source.identity,
        target: promotionTarget,
        name: 'Recovered.png',
      }),
    })

    await expect(service.recover()).resolves.toEqual({ recovered: 1, blocked: 0, failed: 0 })
    expect(port.deleteObject).not.toHaveBeenCalled()
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'ready',
      cleanup: { policy: 'delete_after_remote_active', status: 'completed' },
    })
  })

  test('retains a bound remote id after poll timeout and resumes without duplicate create', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    const remoteAssets = providerFixture('Processing')
    let reads = 0
    vi.mocked(remoteAssets.get).mockImplementation(async (_target, id) => {
      reads += 1
      return {
        id,
        assetType: 'Image',
        groupId: 7,
        status: reads === 1 ? 'Processing' : 'Active',
        ...(reads === 1 ? {} : { transportLocator: `asset://${id}` }),
      }
    })
    const service = new AssetPromotionService({
      artifacts,
      objectStorage: port,
      remoteAssets,
      remotePollAttempts: 1,
      delay: async () => undefined,
    })
    const input = {
      source: source.identity,
      target: target('provider_asset'),
      name: 'Generated.png',
    } satisfies PromoteArtifactInput

    await expect(service.promote(input)).rejects.toMatchObject({ code: 'promotion_remote_asset_pending' })
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'failed',
      createState: 'bound',
      remoteAsset: { assetId: 'remote-1' },
    })
    await expect(service.promote(input)).resolves.toMatchObject({ transportLocator: 'asset://remote-1' })
    expect(remoteAssets.create).toHaveBeenCalledTimes(1)
  })

  test('deduplicates concurrent promotion and releases in-memory entries', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    const service = new AssetPromotionService({ artifacts, objectStorage: port })
    const input = { source: source.identity, target: target(), name: 'Result' } satisfies PromoteArtifactInput

    const first = service.promote(input)
    const second = service.promote(input)
    expect(first).toBe(second)
    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
    expect(port.uploadFile).toHaveBeenCalledTimes(1)
    expect(service.inFlightCount).toBe(0)
    expect(service.targetInFlightCount).toBe(0)
  })

  test('rejects signed public URLs and never persists query data', async () => {
    const source = await sourceFile()
    const artifacts = new MemoryArtifactRepository(source)
    const { port } = storageFixture()
    vi.mocked(port.publicUrl).mockReturnValue('https://cdn.example.com/object?signature=secret')
    const service = new AssetPromotionService({ artifacts, objectStorage: port })

    await expect(service.promote({ source: source.identity, target: target(), name: 'Result' })).rejects.toBeInstanceOf(
      AssetPromotionError,
    )
    expect(artifacts.latest(source.identity)).toMatchObject({
      status: 'failed',
      errorCode: 'promotion_public_url_invalid',
      retryable: false,
    })
    expect(JSON.stringify(artifacts.writes)).not.toContain('signature=secret')
  })
})
