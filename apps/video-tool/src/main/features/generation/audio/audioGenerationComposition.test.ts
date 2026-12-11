import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { AudioResultReceiptStore } from './AudioResultReceiptStore'
import { describe, expect, it, vi } from 'vitest'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { createAudioGenerationComposition } from './audioGenerationComposition'

const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn() },
  net: { fetch: vi.fn() },
  protocol: { handle: vi.fn() },
}))

vi.mock('electron', () => electron)

const workflowFixture = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('audio-composition-project', '2026-07-28T00:00:00.000Z')
  return {
    ...workflow,
    revision: 4,
    nodes: [
      {
        id: 'audio-node-1',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio',
          prompt: 'Compose this.',
          providerId: 'volcengine-profile',
          model: 'seed-audio-1.0',
          voice: 'seed-audio',
          responseFormat: 'mp3',
          parameterState: {
            schemaId: 'volcengine_seed_audio_v1',
            values: {
              format: 'mp3',
              sampleRate: 44100,
              speechRate: 0,
              loudnessRate: 0,
              pitchRate: 0,
              enableSubtitle: false,
            },
          },
        },
      },
    ],
    edges: [],
  }
}

const runtimeBinding = (): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'audio-model-1',
  providerProfileId: 'volcengine-profile',
  providerConnectionId: 'audio-connection-1',
  adapterId: 'volcengine.seed-audio',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'seed-audio-1.0',
  endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
  endpointConfig: {},
  credentials: { apiKey: 'secret' },
  capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
  capabilityValues: {
    operation: 'audio_generation',
    maxInputChars: 3_000,
    maxOutputDurationSeconds: 120,
    maxImageReferences: 1,
    maxAudioReferences: 3,
    allowsMixedReferences: false,
  },
})

const startInput = {
  commandId: 'audio-command-1',
  workflowId: workflowFixture().id,
  nodeId: 'audio-node-1',
  expectedNodeRevision: 4,
  text: 'Compose this.',
  modelConfigId: 'audio-model-1',
}

describe('createAudioGenerationComposition', () => {
  it('deletes private receipts for removed nodes, deleted workflows and missing runs without removing retained results', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'audio-receipt-deletion-'))
    try {
      const runs = new Map([
        ['keep', { workflowId: 'workflow-a', nodeId: 'keep-node' }],
        ['removed-node', { workflowId: 'workflow-a', nodeId: 'deleted-node' }],
        ['other-workflow', { workflowId: 'workflow-b', nodeId: 'other-node' }],
      ])
      const composition = createAudioGenerationComposition({
        dataDirectory: directory,
        getHost: () => ({ queries: { getRun: async (id: string) => runs.get(id) } }) as never,
        getWorkflow: async () => workflowFixture(),
        resolveActiveText: async () => undefined,
        readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] } }),
      })
      const receipts = new AudioResultReceiptStore(join(composition.artifactRootDirectory, 'private-results'))
      for (const runId of ['keep', 'removed-node', 'other-workflow', 'missing-run'])
        receipts.put({
          runId,
          receivedAt: new Date().toISOString(),
          result: {
            mode: 'immediate',
            audio: new Uint8Array([1]),
            format: 'mp3',
            contentType: 'audio/mpeg',
            subtitleAvailable: false,
          },
        })
      await composition.cleanupWorkflowReceipts('workflow-a', ['keep-node'])
      expect([...receipts.listRunIds()].sort()).toEqual(['keep', 'other-workflow'])
      await composition.cleanupWorkflowReceipts('workflow-a')
      expect(receipts.listRunIds()).toEqual(['other-workflow'])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  it('accepts a V5 Main-only runtime binding without reading the public catalog', async () => {
    const start = vi.fn(async (command) => command)
    const resolveRuntimeBinding = vi.fn(async () => runtimeBinding())
    const host = {
      start,
      registerExecutor: vi.fn(),
      registerPreRecoveryHook: vi.fn(),
    }
    const composition = createAudioGenerationComposition({
      dataDirectory: 'C:\\hoodmagic-data',
      getHost: () => host as never,
      getWorkflow: async () => workflowFixture(),
      resolveActiveText: async () => undefined,
      resolveRuntimeBinding,
      getMediaConfiguration: {
        listMediaCatalog: vi.fn(async () => {
          throw new Error('public catalog must not be read')
        }),
      },
      readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] } }),
    })

    await expect(composition.getRuntime().getAvailability()).resolves.toEqual({
      available: true,
      runtimeV2Enabled: true,
      reason: 'available',
    })
    await expect(composition.getRuntime().start(startInput)).resolves.toMatchObject({
      mediaKind: 'audio',
      configurationSnapshot: {
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        providerConnectionId: 'audio-connection-1',
      },
    })
    expect(resolveRuntimeBinding).toHaveBeenCalledWith('audio-model-1')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('fails closed when Main composition has not injected a V5 runtime resolver', async () => {
    const host = {
      start: vi.fn(),
      registerExecutor: vi.fn(),
      registerPreRecoveryHook: vi.fn(),
    }
    const composition = createAudioGenerationComposition({
      dataDirectory: 'C:\\hoodmagic-data',
      getHost: () => host as never,
      getWorkflow: async () => workflowFixture(),
      resolveActiveText: async () => undefined,
      getMediaConfiguration: {
        listMediaCatalog: vi.fn(),
      },
      readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] } }),
    })

    await expect(composition.getRuntime().getAvailability()).resolves.toEqual({
      available: false,
      runtimeV2Enabled: true,
      reason: 'configuration_required',
    })
    await expect(composition.getRuntime().start(startInput)).rejects.toMatchObject({
      code: 'model_runtime_unavailable',
    })
    expect(host.start).not.toHaveBeenCalled()
  })
})
