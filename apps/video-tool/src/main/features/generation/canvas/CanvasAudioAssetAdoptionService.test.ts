import type { AssetItem, CanvasCommandEnvelope, WorkflowDocument } from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasAssetAdoptionInput } from '../GenerationRuntimeHostAssetAdoption'
import { CanvasAssetAdoptionService } from './CanvasAssetAdoptionService'
import { canvasAssetAdoptionReceipt } from './CanvasAssetAdoptionTestFixture'

const contentHash = 'a'.repeat(64)
const remoteAudioAsset: AssetItem = {
  id: 'remote-audio-asset-1',
  name: 'short-reference.wav',
  assetUrl: 'https://audio-assets.example.test/isolation/short-reference.wav',
  assetType: 'Audio',
  status: 'Active',
  sourceType: 'remote',
  libraryKind: 'public_url',
  objectStorageVendor: 'aliyun-oss',
  objectStorageBucket: 'private-bucket',
  objectStorageKey: 'isolation/short-reference.wav',
  mimeType: 'audio/wav',
  sizeBytes: 8_044,
  contentHash,
}

const audioWorkflow = (): WorkflowDocument => {
  const base = createPrimaryWorkflow('canvas-audio-adoption-service', '2026-09-03T00:00:00.000Z')
  return {
    ...base,
    revision: 7,
    nodes: [
      {
        id: 'audio-node-1',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio',
          prompt: 'source',
          providerId: 'provider-1',
          model: 'seed-audio-1.0',
        },
      },
    ],
    edges: [],
  } as WorkflowDocument
}

const command = Object.freeze({
  commandId: 'bind-remote-audio-1',
  workflowId: 'workflow-canvas-audio-adoption-service-primary',
  nodeId: 'audio-node-1',
  assetId: remoteAudioAsset.id,
  expectedWorkflowRevision: 7,
})

const createService = (materialize: () => Promise<Readonly<{ url: string }>>) => {
  let current = audioWorkflow()
  const applyCanvasCommand = vi.fn(async (envelope: CanvasCommandEnvelope) => {
    const operation = envelope.operations[0]
    if (!operation || operation.type !== 'replace_nodes') throw new Error('Expected a replace-nodes command.')
    current = { ...current, nodes: [...operation.nodes], revision: current.revision + 1 }
    return { workflow: current, duplicate: false }
  })
  const adoptCanvasAsset = vi.fn(async (input: CanvasAssetAdoptionInput) => canvasAssetAdoptionReceipt(input))
  const materializer = { materialize: vi.fn(materialize), getMaterialized: vi.fn() }
  const service = new CanvasAssetAdoptionService({
    assets: {
      getAsset: vi.fn(async () => remoteAudioAsset),
      persistVerifiedFacts: vi.fn(),
    },
    assetIntegrityResolver: {
      resolveAndPersist: vi.fn(async () => remoteAudioAsset),
    },
    audioAssetAdoptionMaterializer: materializer,
    generationHost: { adoptCanvasAsset } as never,
    workflows: {
      getWorkflow: vi.fn(async () => current),
      applyCanvasCommand,
    },
  })
  return { adoptCanvasAsset, applyCanvasCommand, materializer, service }
}

describe('CanvasAssetAdoptionService remote audio', () => {
  it('adopts a remote audio source only through a controlled local artifact locator', async () => {
    const fixture = createService(async () => ({
      url: 'hoodmagic-media://artifact/audio-adoption-controlled-1',
    }))

    const result = await fixture.service.bindAndAdopt(command)
    expect(result).toMatchObject({
      workflow: { revision: 8 },
    })

    expect(fixture.materializer.materialize).toHaveBeenCalledWith(remoteAudioAsset)
    expect(fixture.adoptCanvasAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaKind: 'audio',
        assetId: remoteAudioAsset.id,
        locator: {
          kind: 'controlled_local',
          url: 'hoodmagic-media://artifact/audio-adoption-controlled-1',
        },
      }),
    )
    expect(JSON.stringify(fixture.adoptCanvasAsset.mock.calls)).not.toContain(remoteAudioAsset.assetUrl)
    expect(JSON.stringify(fixture.adoptCanvasAsset.mock.calls)).not.toContain('remote_reference')
    expect(result.workflow.nodes[0]?.data).toMatchObject({
      sourceAsset: {
        assetId: remoteAudioAsset.id,
        assetUrl: `hoodmagic-media://asset/${remoteAudioAsset.id}`,
      },
    })
  })

  it('does not bind the workflow or create an adoption run when remote audio materialization fails', async () => {
    const fixture = createService(async () => {
      throw new Error('remote bytes did not verify')
    })

    await expect(fixture.service.bindAndAdopt(command)).rejects.toMatchObject({
      code: 'asset_content_unreadable',
    })

    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.adoptCanvasAsset).not.toHaveBeenCalled()
  })
})
