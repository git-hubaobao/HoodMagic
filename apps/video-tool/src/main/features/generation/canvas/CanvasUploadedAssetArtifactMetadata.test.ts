import type { GenerationArtifact, GenerationUnitOfWorkFactory } from '@hoodmagic/generation-core'
import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  assertUploadedAssetArtifactMetadata,
  normalizePersistedUploadedAssetArtifact,
  normalizeUploadedAssetArtifact,
  uploadedAssetArtifactMetadataFor,
} from './CanvasUploadedAssetArtifactMetadata'

const hash = 'a'.repeat(64)

const asset = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'asset-1',
  name: 'source.png',
  assetUrl: 'https://assets.example.test/source.png',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'remote',
  libraryKind: 'public_url',
  mimeType: 'image/png',
  sizeBytes: 42,
  contentHash: hash,
  width: 12,
  height: 8,
  ...overrides,
})

const artifact = (overrides: Partial<GenerationArtifact> = {}): GenerationArtifact => ({
  id: 'artifact-1',
  runId: 'run-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  origin: 'uploaded_asset',
  role: 'uploaded_asset',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'remote_reference', url: 'https://assets.example.test/source.png' },
  contentIdentity: `sha256:${hash}`,
  metadata: { assetId: 'asset-1', assetType: 'Image', mimeType: 'image/png', sizeBytes: 42 },
  createdAt: '2026-08-18T00:00:00.000Z',
  remoteAssetLinks: [],
  ...overrides,
})

describe('CanvasUploadedAssetArtifactMetadata', () => {
  it('creates the complete Main-owned adoption metadata contract', () => {
    expect(uploadedAssetArtifactMetadataFor(asset(), hash)).toEqual({
      assetId: 'asset-1',
      assetType: 'Image',
      contentHash: hash,
      width: 12,
      height: 8,
      mimeType: 'image/png',
      sizeBytes: 42,
      sourceKind: 'asset',
    })
  })

  it('accepts only metadata bound to the exact content identity', () => {
    expect(() =>
      assertUploadedAssetArtifactMetadata({
        assetId: 'asset-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${hash}`,
        metadata: uploadedAssetArtifactMetadataFor(asset(), hash),
      }),
    ).not.toThrow()
    expect(() =>
      assertUploadedAssetArtifactMetadata({
        assetId: 'asset-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${hash}`,
        metadata: {
          assetId: 'asset-1',
          assetType: 'Image',
          contentHash: hash,
          sourceKind: 'asset',
        },
      }),
    ).toThrow('Canvas uploaded asset image dimensions are invalid.')
    expect(() =>
      assertUploadedAssetArtifactMetadata({
        assetId: 'asset-1',
        mediaKind: 'image',
        contentIdentity: `sha256:${hash}`,
        metadata: { assetId: 'asset-1', assetType: 'Image', contentHash: hash, sourceKind: 'generation_artifact' },
      }),
    ).toThrow('Canvas uploaded asset metadata is invalid.')
  })

  it('does not require image dimensions for audio and video baselines', () => {
    const { width: _width, height: _height, ...video } = asset({ assetType: 'Video' })
    const metadata = uploadedAssetArtifactMetadataFor(video, hash)

    expect(metadata).not.toHaveProperty('width')
    expect(metadata).not.toHaveProperty('height')
    expect(() =>
      assertUploadedAssetArtifactMetadata({
        assetId: video.id,
        mediaKind: 'video',
        contentIdentity: `sha256:${hash}`,
        metadata,
      }),
    ).not.toThrow()
  })

  it('idempotently backfills an exact legacy adoption artifact without changing its identity', () => {
    const result = normalizeUploadedAssetArtifact(artifact(), asset())

    expect(result).toMatchObject({
      kind: 'normalized',
      changed: true,
      artifact: {
        id: 'artifact-1',
        runId: 'run-1',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        contentIdentity: `sha256:${hash}`,
        availability: 'available',
        metadata: {
          assetId: 'asset-1',
          assetType: 'Image',
          contentHash: hash,
          width: 12,
          height: 8,
          sourceKind: 'asset',
        },
      },
    })
    if (result.kind !== 'normalized') throw new Error('Expected normalization.')
    expect(normalizeUploadedAssetArtifact(result.artifact, asset())).toMatchObject({
      kind: 'normalized',
      changed: false,
      artifact: { id: 'artifact-1', availability: 'available' },
    })
  })

  it('quarantines an uploaded Artifact when its Asset identity does not match', () => {
    expect(normalizeUploadedAssetArtifact(artifact(), asset({ contentHash: 'b'.repeat(64) }))).toMatchObject({
      kind: 'quarantined',
      code: 'asset_identity_invalid',
      artifact: { id: 'artifact-1', availability: 'quarantined' },
    })
    expect(normalizeUploadedAssetArtifact(artifact({ role: 'image' }), asset())).toMatchObject({
      kind: 'quarantined',
      code: 'asset_metadata_invalid',
      artifact: { id: 'artifact-1', availability: 'quarantined' },
    })
  })

  it('persists only an exact metadata backfill through the artifact owner transaction', async () => {
    const legacy = artifact()
    let persisted = legacy
    const replaceArtifactMetadata = vi.fn(async (_artifactId, _identity, input) => {
      persisted = Object.freeze({ ...persisted, availability: input.availability, metadata: input.metadata })
      return persisted
    })
    const store: Pick<GenerationUnitOfWorkFactory, 'transact'> = {
      transact: async (_workflowId, operation) =>
        operation({
          getArtifact: async () => persisted,
          replaceArtifactMetadata,
        } as never),
    }

    await expect(normalizePersistedUploadedAssetArtifact(store, legacy, asset())).resolves.toMatchObject({
      kind: 'normalized',
      changed: true,
      artifact: { id: legacy.id, availability: 'available', metadata: { contentHash: hash, sourceKind: 'asset' } },
    })
    expect(replaceArtifactMetadata).toHaveBeenCalledWith(
      legacy.id,
      legacy.contentIdentity,
      expect.objectContaining({ availability: 'available', metadata: expect.objectContaining({ contentHash: hash }) }),
    )

    await expect(normalizePersistedUploadedAssetArtifact(store, persisted, asset())).resolves.toMatchObject({
      kind: 'normalized',
      changed: false,
    })
    expect(replaceArtifactMetadata).toHaveBeenCalledTimes(1)

    await expect(
      normalizePersistedUploadedAssetArtifact(store, persisted, asset({ contentHash: 'b'.repeat(64) })),
    ).resolves.toMatchObject({
      kind: 'quarantined',
      artifact: { id: legacy.id, availability: 'quarantined' },
    })
    expect(replaceArtifactMetadata).toHaveBeenCalledTimes(2)
  })
})
