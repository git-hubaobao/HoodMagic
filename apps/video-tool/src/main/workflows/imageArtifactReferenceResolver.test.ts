import { createHash } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'

import { ImageArtifactReferenceResolver, updateImageArtifactPromotion } from './imageArtifactReferenceResolver'

describe('image artifact promotion persistence', () => {
  it('re-finds the artifact and rejects a parent hash change', () => {
    const hash = 'a'.repeat(64)
    const data = createDefaultVideoToolData()
    data.imageArtifacts.push({
      id: 'artifact-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath: 'C:/controlled/artifact.png',
      fileUrl: 'hoodmagic-image://artifact-1',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: hash,
      contentIdentity: 'identity',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    })
    expect(() =>
      updateImageArtifactPromotion(data, 'artifact-1', 'b'.repeat(64), {
        contentHash: hash,
        targetKind: 'public_url',
        targetKey: 'target',
        status: 'pending',
        updatedAt: '2026-07-17T00:00:00.000Z',
      }),
    ).toThrow(/content/i)
  })

  it('durably promotes exact verified bytes to a derived stable public URL for MiniMax', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-promotion-'))
    const filePath = join(directory, 'image.png')
    const bytes = Buffer.from('verified-image-bytes')
    await writeFile(filePath, bytes)
    const hash = createHash('sha256').update(bytes).digest('hex')
    const data = createDefaultVideoToolData()
    data.imageArtifacts.push({
      id: 'artifact-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath,
      fileUrl: 'hoodmagic-image://artifact/artifact-1',
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      source: 'provider_base64',
      contentHash: hash,
      contentIdentity: 'identity',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    })
    const transitions: string[] = []
    const resolver = new ImageArtifactReferenceResolver({
      dataStore: {
        read: async () => data,
        transact: async (mutator) => {
          const next = await mutator(data)
          Object.assign(data, next)
          transitions.push(data.imageArtifacts[0]!.promotions.at(-1)!.status)
          return data
        },
      },
      objectStorage: {
        headObject: async () =>
          transitions.includes('uploading') && transitions.length > 2
            ? { exists: true, size: bytes.byteLength, contentHash: hash }
            : { exists: false },
        uploadFile: async (input) => ({
          vendor: 'aliyun-oss',
          bucket: 'bucket',
          key: input.objectKey!,
          url: 'https://signed.invalid/object?secret=1',
          publicUrl: 'https://signed.invalid/object?secret=1',
          size: input.size,
          mimeType: input.mimeType,
        }),
        deleteObject: async () => undefined,
      },
      probePublicUrl: async (url) => expect(url).toMatch(/^https:\/\/bucket\.oss\.example\.com\//),
      now: () => '2026-07-17T00:00:00.000Z',
    })
    const source = {
      kind: 'image_node_run' as const,
      workflowId: 'workflow-1',
      runId: 'run-1',
      outputId: 'output-1',
      artifactId: 'artifact-1',
    }
    const result = await resolver.resolveImageArtifactReference({
      artifact: data.imageArtifacts[0]!,
      source,
      expectedContentHash: hash,
      videoProvider: 'minimax',
      objectStorageConfig: {
        enabled: true,
        vendor: 'aliyun-oss',
        authMode: 'long_term_key',
        credentialRefreshBeforeExpireSeconds: 300,
        region: 'cn-test',
        endpoint: 'oss.example.com',
        bucket: 'bucket',
        keyPrefix: 'images',
        publicDomain: undefined,
        generatePublicUrl: true,
        autoCreateSeedanceAsset: false,
        autoPollAssetActive: false,
      },
    })
    expect(result).toEqual({
      source,
      contentHash: hash,
      resolvedUrl: expect.stringMatching(/^https:\/\/bucket\.oss\.example\.com\//),
    })
    expect(transitions).toEqual(['pending', 'uploading', 'uploading', 'ready'])
    expect(JSON.stringify(data.imageArtifacts[0]!.promotions)).not.toContain('signed.invalid')
    expect((resolver as unknown as { remoteLocks: Map<string, Promise<void>> }).remoteLocks.size).toBe(0)
  })

  it('rejects private HoodMagic asset transport for MiniMax before reading an artifact', async () => {
    const resolver = new ImageArtifactReferenceResolver()

    await expect(
      resolver.resolveImageArtifactReference({
        artifact: {} as never,
        source: {} as never,
        expectedContentHash: 'a'.repeat(64),
        videoProvider: 'minimax',
        referenceTransport: 'hoodmagic_asset',
        objectStorageConfig: {} as never,
      } as never),
    ).rejects.toThrow('model_protocol_retired')
  })

  it('fails before remote work when the local bytes no longer match the stable hash', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-promotion-'))
    const filePath = join(directory, 'image.png')
    await writeFile(filePath, 'changed')
    const resolver = new ImageArtifactReferenceResolver({
      dataStore: {
        read: async () => createDefaultVideoToolData(),
        transact: async (mutator) => mutator(createDefaultVideoToolData()),
      },
      objectStorage: {
        headObject: async () => {
          throw new Error('must not call')
        },
        uploadFile: async () => {
          throw new Error('must not call')
        },
        deleteObject: async () => {
          throw new Error('must not call')
        },
      },
      probePublicUrl: async () => {
        throw new Error('must not call')
      },
    })
    const hash = 'a'.repeat(64)
    const artifact = {
      id: 'artifact-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath,
      fileUrl: 'hoodmagic-image://artifact/artifact-1',
      mimeType: 'image/png' as const,
      sizeBytes: 7,
      source: 'provider_base64' as const,
      contentHash: hash,
      contentIdentity: 'identity',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    }
    await expect(
      resolver.resolveImageArtifactReference({
        artifact,
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-1',
          runId: 'run-1',
          outputId: 'output-1',
          artifactId: 'artifact-1',
        },
        expectedContentHash: hash,
        videoProvider: 'volcengine',
        objectStorageConfig: {} as never,
      }),
    ).rejects.toThrow('promotion_source_invalid')
  })
})
