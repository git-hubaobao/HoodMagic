import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { createAuthoritativeVideoReferenceResolver } from './authoritativeVideoReferenceResolver'

const hash = 'a'.repeat(64)
const identity = `sha256:${hash}`

const sourceRun = (): GenerationRun =>
  ({
    id: 'run-1',
    workflowId: 'workflow-1',
    nodeId: 'image-1',
    mediaKind: 'image',
    status: 'succeeded',
    artifactIds: ['artifact-1'],
  }) as unknown as GenerationRun

const sourceArtifact = (): GenerationArtifact =>
  ({
    id: 'artifact-1',
    runId: 'run-1',
    workflowId: 'workflow-1',
    nodeId: 'image-1',
    mediaKind: 'image',
    availability: 'available',
    origin: 'provider_generation',
    contentIdentity: identity,
    metadata: { contentHash: hash },
    locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' },
  }) as unknown as GenerationArtifact

describe('createAuthoritativeVideoReferenceResolver', () => {
  it('rejects a durable artifact whose owner differs from the Main-compiled selected source node', async () => {
    const promoteGenerationArtifact = vi.fn()
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: { getRun: async () => sourceRun(), getArtifacts: async () => [sourceArtifact()] },
      readAsset: vi.fn(), promoteLocalAsset: vi.fn(), resolvePublicAsset: vi.fn(), promoteGenerationArtifact,
    })
    await expect(resolver.resolve({ workflowId: 'workflow-1', providerId: 'provider-1', modelConfigId: 'model-1',
      reference: { kind: 'generation_artifact', origin: 'provider_generation', runId: 'run-1', artifactId: 'artifact-1', ownerNodeId: 'wrong-node',
        contentIdentity: identity, contentHash: hash, mediaKind: 'image', role: 'first_frame', order: 0 } })).resolves.toBeUndefined()
    expect(promoteGenerationArtifact).not.toHaveBeenCalled()
  })
  it('resolves a local static asset only through its Main-owned hash and promoted transport', async () => {
    const promoteLocalAsset = vi.fn(async () => 'https://cdn.example.test/references/image.png')
    const localAsset: AssetItem = {
      id: 'asset-1',
      name: 'Reference',
      assetUrl: 'hoodmagic-media://artifact/asset-1',
      url: 'https://untrusted.example.test/renderer-claim.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: 'C:\\owned\\asset-1.png',
      mimeType: 'image/png',
      sizeBytes: 42,
      contentHash: hash,
    }
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: { getRun: vi.fn(), getArtifacts: vi.fn() },
      readAsset: vi.fn(async () => localAsset),
      promoteLocalAsset,
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact: vi.fn(),
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId: 'asset-1',
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      }),
    ).resolves.toMatchObject({
      kind: 'asset',
      assetId: 'asset-1',
      contentIdentity: identity,
      url: 'https://cdn.example.test/references/image.png',
    })
    expect(promoteLocalAsset).toHaveBeenCalledWith(expect.objectContaining({ expectedContentIdentity: identity }))
  })

  it('resolves an uploaded remote-reference asset only through the controlled public-asset resolver', async () => {
    const resolvePublicAsset = vi.fn(async () => 'https://canvas-assets.example.test/video-inputs/sha256/aa/input.png')
    const remoteAsset: AssetItem = {
      id: 'asset-remote-1',
      name: 'Uploaded reference',
      assetUrl: 'https://untrusted.example.test/ignored-by-main.png',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      mimeType: 'image/png',
      sizeBytes: 42,
      contentHash: hash,
      objectStorageVendor: 'aliyun-oss',
      objectStorageBucket: 'canvas-assets',
      objectStorageKey: 'uploads/asset-remote-1.png',
    }
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: { getRun: vi.fn(), getArtifacts: vi.fn() },
      readAsset: vi.fn(async () => remoteAsset),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset,
      promoteGenerationArtifact: vi.fn(),
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'asset',
          origin: 'uploaded_asset',
          assetId: remoteAsset.id,
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      }),
    ).resolves.toMatchObject({
      kind: 'asset',
      origin: 'uploaded_asset',
      assetId: remoteAsset.id,
      contentHash: hash,
      url: 'https://canvas-assets.example.test/video-inputs/sha256/aa/input.png',
    })
    expect(resolvePublicAsset).toHaveBeenCalledWith({ asset: remoteAsset, expectedContentIdentity: identity })
  })

  it('resolves a generated artifact only after exact durable run/artifact identity checks', async () => {
    const promoteGenerationArtifact = vi.fn(async () => 'https://cdn.example.test/references/generated.png')
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: {
        getRun: vi.fn(async () => sourceRun()),
        getArtifacts: vi.fn(async () => [sourceArtifact()]),
      },
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact,
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'generation_artifact',
          origin: 'provider_generation',
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      }),
    ).resolves.toMatchObject({
      kind: 'generation_artifact',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      url: 'https://cdn.example.test/references/generated.png',
    })
    expect(promoteGenerationArtifact).toHaveBeenCalledWith({
      workflowId: 'workflow-1',
      runId: 'run-1',
      nodeId: 'image-1',
      artifactId: 'artifact-1',
      mediaKind: 'image',
      contentIdentity: identity,
    })
  })

  it('resolves an Audio -> Video generated artifact from the persisted sha256 metadata', async () => {
    const audioRun = {
      ...sourceRun(),
      id: 'run-audio-1',
      nodeId: 'audio-1',
      mediaKind: 'audio' as const,
      artifactIds: ['artifact-audio-1'],
    }
    const audioArtifact = {
      ...sourceArtifact(),
      id: 'artifact-audio-1',
      runId: audioRun.id,
      nodeId: audioRun.nodeId,
      mediaKind: 'audio' as const,
      metadata: { sha256: hash },
      locator: { kind: 'controlled_local' as const, url: 'hoodmagic-media://artifact/artifact-audio-1' },
    }
    const promoteGenerationArtifact = vi.fn(async () => 'https://cdn.example.test/references/generated.mp3')
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: {
        getRun: vi.fn(async () => audioRun),
        getArtifacts: vi.fn(async () => [audioArtifact]),
      },
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact,
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'generation_artifact',
          origin: 'provider_generation',
          runId: audioRun.id,
          artifactId: audioArtifact.id,
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'audio',
          role: 'reference_audio',
          order: 0,
        },
      }),
    ).resolves.toMatchObject({
      kind: 'generation_artifact',
      mediaKind: 'audio',
      nodeId: audioRun.nodeId,
      url: 'https://cdn.example.test/references/generated.mp3',
    })
    expect(promoteGenerationArtifact).toHaveBeenCalledWith({
      workflowId: 'workflow-1',
      runId: audioRun.id,
      nodeId: audioRun.nodeId,
      artifactId: audioArtifact.id,
      mediaKind: 'audio',
      contentIdentity: identity,
    })
  })

  it('never routes an uploaded remote-reference artifact through the generated-artifact promoter', async () => {
    const promoteGenerationArtifact = vi.fn()
    const uploadedArtifact = {
      ...sourceArtifact(),
      origin: 'uploaded_asset' as const,
      role: 'uploaded_asset',
      locator: { kind: 'remote_reference' as const, url: 'https://canvas-assets.example.test/uploads/adoption.png' },
      metadata: { assetId: 'asset-uploaded-1', contentHash: hash, sourceKind: 'asset' },
    }
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: {
        getRun: vi.fn(async () => sourceRun()),
        getArtifacts: vi.fn(async () => [uploadedArtifact]),
      },
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact,
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'generation_artifact',
          origin: 'provider_generation',
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      }),
    ).resolves.toBeUndefined()
    expect(promoteGenerationArtifact).not.toHaveBeenCalled()
  })

  it('fails closed when a generated artifact no longer belongs to the submitted workflow', async () => {
    const promoteGenerationArtifact = vi.fn()
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: {
        getRun: vi.fn(async () => ({ ...sourceRun(), workflowId: 'other-workflow' })),
        getArtifacts: vi.fn(async () => [sourceArtifact()]),
      },
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact,
    })

    await expect(
      resolver.resolve({
        workflowId: 'workflow-1',
        providerId: 'provider-1',
        modelConfigId: 'model-1',
        reference: {
          kind: 'generation_artifact',
          origin: 'provider_generation',
          runId: 'run-1',
          artifactId: 'artifact-1',
          contentIdentity: identity,
          contentHash: hash,
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      }),
    ).resolves.toBeUndefined()
    expect(promoteGenerationArtifact).not.toHaveBeenCalled()
  })
})
it('uses Main-produced inline data only for a local asset, without object-storage calls', async () => {
 const localAsset = { id: 'asset-1', name: 'Reference', assetUrl: 'hoodmagic-media://artifact/asset-1', assetType: 'Image', status: 'Active', sourceType: 'local_file', libraryKind: 'local', localFilePath: 'C:\\owned\\asset-1.png', mimeType: 'image/png', sizeBytes: 42, contentHash: hash } as AssetItem
 const promoteLocalAsset = vi.fn()
 const inlineLocalImage = vi.fn(async () => 'data:image/png;base64,aGVsbG8=')
 const resolver = createAuthoritativeVideoReferenceResolver({ queries: { getRun: vi.fn(), getArtifacts: vi.fn() }, readAsset: async () => localAsset, promoteLocalAsset, inlineLocalImage, resolvePublicAsset: vi.fn(), promoteGenerationArtifact: vi.fn() })
 const result = await resolver.resolve({ workflowId: 'workflow-1', providerId: 'provider-1', modelConfigId: 'model-1', reference: { kind: 'asset', origin: 'uploaded_asset', assetId: 'asset-1', contentIdentity: identity, contentHash: hash, mediaKind: 'image', role: 'first_frame', order: 0 } })
 expect(result?.url).toBe('data:image/png;base64,aGVsbG8=')
 expect(inlineLocalImage).toHaveBeenCalledWith(expect.objectContaining({ modelConfigId: 'model-1', expectedContentIdentity: identity }))
 expect(promoteLocalAsset).not.toHaveBeenCalled()
})
