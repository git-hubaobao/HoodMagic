import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  type AssetItem,
  createPrimaryWorkflow,
  textGenerationInputLimits,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../../bootstrap/MainWorkflowTextGenerationRuntime'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../../media/mediaConfigurationV5Contracts'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { ManagedTextMediaInputStore } from './ManagedTextMediaInputStore'
import { jsonOnlyHttpClient, listenTextProvider } from './testSupport/LocalTextProvider'

describe('Main text multimodal originals through Canvas admission and HTTP', () => {
  it.each([
    ['chat-completions', 'upload'],
    ['responses', 'upload'],
    ['chat-completions', 'asset-edge'],
    ['responses', 'asset-edge'],
    ['chat-completions', 'remote-asset-edge'],
    ['responses', 'remote-asset-edge'],
    ['chat-completions', 'video-upload'],
    ['responses', 'video-asset-edge'],
    ['chat-completions', 'remote-video-asset-edge'],
    ['responses', 'remote-video-asset-edge'],
  ] as const)(
    'sends exact image bytes for %s / %s and preserves the accepted run after restart',
    async (protocol, entry) => {
      const root = resolve(process.cwd(), '..', '..', 'tmp', 'text-multimodal-integration')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'image-'))
      const video = entry.includes('video')
      const remote = entry.startsWith('remote')
      const upload = entry.endsWith('upload')
      const bytes = await (video
        ? (() => {
            const fixtureFile = join(directory, 'encoded.mp4')
            execFileSync(
              bundledVideoTranscoder(),
              [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc=size=80x60:rate=8:duration=2',
                '-c:v',
                'libx264',
                '-pix_fmt',
                'yuv420p',
                '-y',
                fixtureFile,
              ],
              { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
            )
            return readFile(fixtureFile)
          })()
        : (() => {
            const image = sharp({ create: { width: 24, height: 18, channels: 3, background: '#ef271b' } })
            return (remote ? image.jpeg() : image.png()).toBuffer()
          })())
      const contentHash = createHash('sha256').update(bytes).digest('hex')
      const imageStore = new ManagedImageInputStore(directory)
      const descriptor = video
        ? await new ManagedTextMediaInputStore(directory).put('video', bytes, 'Original video.mp4', 'video/mp4')
        : { kind: 'image' as const, ...(await imageStore.put(bytes)), name: 'Original red image.png' }
      const original = join(directory, video ? 'fixture-original.mp4' : 'fixture-original.png')
      await writeFile(original, bytes)
      const asset: AssetItem = {
        id: 'original-image',
        name: 'Original',
        status: 'Active',
        assetType: video ? 'Video' : 'Image',
        assetUrl: remote
          ? `https://owned-media.invalid/original.${video ? 'mp4' : 'jpg'}`
          : 'hoodmagic-media://asset/original-image',
        ...(remote
          ? { sourceType: 'remote' as const, libraryKind: 'public_url' as const }
          : { localFilePath: original }),
        mimeType: video ? 'video/mp4' : remote ? 'image/jpeg' : 'image/png',
        sizeBytes: bytes.length,
        contentHash,
      }
      const configuration = {
        textToText: true,
        supportsImageInput: true,
        supportsTemperature: false,
        tokenParameter: 'max_completion_tokens',
      }
      const catalog = {
        version: 5,
        providerProfiles: [
          { id: 'profile', providerDefinitionId: 'openai-compatible', name: 'Synthetic fixture', enabled: true },
        ],
        providerConnections: [
          {
            id: 'connection',
            providerProfileId: 'profile',
            slotId: 'text-generation',
            enabled: true,
            endpoint: { status: 'configured' },
            credential: { complete: true, usable: true, fields: [] },
            configurationStatus: { state: 'complete' },
          },
        ],
        mediaModelConfigs: [
          {
            id: 'model-config',
            providerConnectionId: 'connection',
            mediaKind: 'text',
            label: 'GPT fixture',
            upstreamModel: 'gpt-6-astra',
            adapterId: 'openai.chat-completions',
            contractVersion: 1,
            capabilitySchemaId: 'capability.openai.chat-completions.v1',
            capabilityValues: configuration,
            enabled: true,
            buildStatus: { state: 'supported' },
            configurationStatus: { state: 'complete' },
            runtimeReadiness: { state: 'ready' },
            surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
            connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' },
          },
        ],
        retiredModelBindings: [],
        defaults: { defaultTextModelId: 'model-config' },
      } as ProviderConfigurationV5RuntimeCatalogPublicDto
      const textNode = {
        id: 'text',
        type: 'text_generation' as const,
        position: { x: 300, y: 0 },
        data: {
          label: 'Describe image',
          generationPrompt: 'Describe the image.',
          prompt: 'Describe the image.',
          providerId: 'profile',
          model: 'gpt-6-astra',
          modelConfigId: 'model-config',
          temperature: 0.3,
          maxTokens: 64,
          ...(upload ? { attachments: [descriptor] } : {}),
        },
      }
      const workflow: WorkflowDocument = {
        ...createPrimaryWorkflow('multimodal-fixture', '2026-10-15T00:00:00.000Z'),
        revision: 1,
        nodes: upload
          ? [textNode]
          : [
              {
                id: 'source',
                type: video ? 'video_asset' : 'image_asset',
                position: { x: 0, y: 0 },
                data: {
                  assetId: asset.id,
                  assetUrl: asset.assetUrl,
                  name: asset.name,
                  status: 'Active',
                  namespace: 'hoodmagic',
                },
              },
              textNode,
            ],
        edges: upload
          ? []
          : [
              {
                id: 'edge',
                sourceNodeId: 'source',
                sourceHandle: video ? 'video' : 'image',
                targetNodeId: 'text',
                targetHandle: video ? 'referenceVideos' : 'referenceImages',
                order: 0,
              },
            ],
      }
      const submissions: Record<string, unknown>[] = []
      const server = await listenTextProvider((_incoming, response, body) => {
        submissions.push(JSON.parse(body))
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(
          JSON.stringify(
            protocol === 'responses'
              ? {
                  status: 'completed',
                  model: 'gpt-6-astra',
                  output: [
                    {
                      type: 'message',
                      role: 'assistant',
                      status: 'completed',
                      content: [{ type: 'output_text', text: 'The fixture image is red.' }],
                    },
                  ],
                }
              : {
                  model: 'gpt-6-astra',
                  choices: [{ message: { content: 'The fixture image is red.' }, finish_reason: 'stop' }],
                },
          ),
        )
      })
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        modelConfigId: 'model-config',
        providerProfileId: 'profile',
        providerConnectionId: 'connection',
        providerDefinitionId: 'openai-compatible',
        upstreamModel: 'gpt-6-astra',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        mediaKind: 'text',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: server.baseUrl, textProtocol: protocol },
        credentials: { apiKey: 'fixture-only-key' },
        credentialBindingId: 'fixture-credential',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: configuration,
      }
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        getWorkflow: async () => workflow,
        getRuntimeCatalog: async () => catalog,
      })
      const commit = vi.fn(async () => undefined)
      const download = vi.fn(async () => ({ bytes, finalUrl: asset.assetUrl }))
      const core = {
        getVideoToolDataDir: () => directory,
        getTextProviderHttpClient: () => jsonOnlyHttpClient(),
        getProviderGenerationAdapterRegistry: () => createMainProviderGenerationAdapterRegistry(),
        getMediaConfigurationV5Service: () => ({
          resolveRuntimeBinding: async () => binding,
          listRuntimeCatalog: async () => catalog,
        }),
        getCanvasExecutionWorkflow: async () => workflow,
        getWorkflowWithModelConfigMigration: async () => workflow,
        getLocalAssetUploadService: () => ({ ensureImportedOwnerMediaFacts: async () => asset }),
        readVideoToolData: async () => ({ assetCache: { items: [asset] } }),
        getWorkbenchLibraryService: () => ({ initialize: async () => undefined, managed: {} }),
        downloadRemoteAsset: download,
      } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
      const runtime = createMainWorkflowTextGenerationRuntime({
        core,
        getGenerationRuntimeHost: () => host,
        getWorkflowRepository: () => ({ commitGeneratedTextDocument: commit }) as never,
      })
      const service = new CanvasGenerationApplicationService({
        textRuntime: runtime,
        generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow: async () => workflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries, getAsset: async () => asset }),
          resolveCatalogCapability: async (node) => resolveGenerationCatalogCapability(node, catalog),
          resolveStaticAssetContentIdentity: async () => `sha256:${contentHash}`,
          resolveAssetMediaKind: async () => (video ? 'video' : 'image'),
        }),
      })
      try {
        const identity = {
          commandId: 'describe-once',
          workflowId: workflow.id,
          nodeId: 'text',
          expectedWorkflowRevision: 1,
        }
        const preflight = await service.preflight(identityWithoutCommand(identity))
        expect(preflight.ok, JSON.stringify(preflight.diagnostics)).toBe(true)
        const run = await service.start(identity)
        await runtime.waitForIdle()
        const view = await runtime.getNodeView(workflow.id, 'text')
        expect(view.runs[0]).toMatchObject({
          status: 'succeeded',
          configurationSnapshot: { modelConfigId: 'model-config', providerConnectionId: 'connection' },
        })
        expect(submissions).toHaveLength(1)
        const serialized = JSON.stringify(submissions[0])
        if (video) {
          expect(serialized).toContain('Video timestamp')
          expect(serialized).toContain('Audio and events between samples are not analyzed.')
          const frames = [...serialized.matchAll(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/gu)]
          expect(frames.length).toBeGreaterThan(0)
          expect(frames.length).toBeLessThanOrEqual(8)
          const firstFrame = frames[0]?.[1]
          if (!firstFrame) throw new Error('Expected a real encoded frame in the request.')
          expect(await sharp(Buffer.from(firstFrame, 'base64')).metadata()).toMatchObject({ format: 'jpeg' })
        } else expect(serialized).toContain(`data:${asset.mimeType};base64,${bytes.toString('base64')}`)
        if (remote)
          expect(download).toHaveBeenCalledExactlyOnceWith(asset.assetUrl, {
            maxBytes: video ? textGenerationInputLimits.maxVideoBytes : 25 * 1024 * 1024,
            timeoutMs: 30_000,
          })
        else expect(download).not.toHaveBeenCalled()
        expect(serialized).toContain(protocol === 'responses' ? 'input_image' : 'image_url')
        expect(serialized).not.toContain(original)
        expect(serialized).not.toContain('Original red image.png')
        expect(view.activeText).toBe('The fixture image is red.')
        expect(run.inputSnapshot.attachments).toEqual(
          expect.arrayContaining([expect.objectContaining({ contentHash })]),
        )
        expect(run.graphSnapshot?.references).toHaveLength(upload ? 0 : 1)
        await service.start(identity)
        expect(submissions).toHaveLength(1)
        await host.dispose()
        const reopened = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
        try {
          expect((await reopened.queries.requireRun(run.id)).inputSnapshot).toEqual(run.inputSnapshot)
          expect((await reopened.queries.getArtifacts(run.id))[0]?.contentIdentity).toBe(
            view.artifacts[0]?.contentIdentity,
          )
        } finally {
          await reopened.dispose()
        }
      } finally {
        await host.dispose()
        await server.close()
        await rm(directory, { recursive: true, force: true })
      }
    },
  )
})

const identityWithoutCommand = (identity: {
  commandId: string
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
}) => ({
  workflowId: identity.workflowId,
  nodeId: identity.nodeId,
  expectedWorkflowRevision: identity.expectedWorkflowRevision,
})
