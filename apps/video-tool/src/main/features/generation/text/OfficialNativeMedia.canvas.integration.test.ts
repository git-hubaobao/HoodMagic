import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createPrimaryWorkflow, type AssetItem, type ProviderHttpClient, type WorkflowDocument, type WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../../bootstrap/MainWorkflowTextGenerationRuntime'
import type { MainOnlyResolvedProviderRuntimeBinding, ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../../media/mediaConfigurationV5Contracts'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { ManagedTextMediaInputStore } from './ManagedTextMediaInputStore'

const output = 'The synthetic original was analyzed natively.'
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const serviceCases = [
  { adapterId:'google.gemini-text',model:'gemini-3.8-flash',providerDefinitionId:'google',kind:'audio',baseUrl:'https://generativelanguage.googleapis.com/v1beta' },
  { adapterId:'google.gemini-text',model:'gemini-3.8-flash',providerDefinitionId:'google',kind:'video',baseUrl:'https://generativelanguage.googleapis.com/v1beta' },
  { adapterId:'bailian.chat-completions',model:'qwen3.8-omni-flash',providerDefinitionId:'bailian',kind:'audio',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { adapterId:'bailian.chat-completions',model:'qwen3.8-omni-flash',providerDefinitionId:'bailian',kind:'video',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { adapterId:'bailian.anthropic',model:'qwen3.7-plus',providerDefinitionId:'bailian',kind:'video',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { adapterId:'bailian.dashscope',model:'qwen3.7-plus',providerDefinitionId:'bailian',kind:'video',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { adapterId:'bailian.dashscope',model:'qwen-audio-turbo',providerDefinitionId:'bailian',kind:'audio',baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1' },
] as const
const cases = serviceCases.flatMap(service => (['upload','asset-edge'] as const).map(entry => ({...service,entry})))

describe('official Google and Bailian real managed originals through Canvas and restart', () => {
  it.each(cases)('$adapterId / $kind / $entry preserves complete originals and durable text', async ({ kind, entry, model, adapterId, providerDefinitionId, baseUrl }) => {
    const protocol = 'chat-completions' as const
    const temporaryRoot = resolve(process.cwd(), '../../tmp/official-native-text-canvas-acceptance')
    await mkdir(temporaryRoot, { recursive: true })
    const directory = await mkdtemp(join(temporaryRoot, kind + '-'))
    let host: GenerationRuntimeHost | undefined
    let reopened: GenerationRuntimeHost | undefined
    try {
      const original = join(directory, kind === 'audio' ? 'synthetic.wav' : 'synthetic.mp4')
      execFileSync(bundledVideoTranscoder(), [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
        kind === 'audio' ? 'sine=frequency=440:duration=2' : 'color=c=blue:s=160x120:r=8:d=2',
        ...(kind === 'audio' ? ['-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le'] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']),
        '-n', original,
      ], { windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
      const bytes = await readFile(original), contentHash = hash(bytes)
      const mimeType = kind === 'audio' ? 'audio/wav' : 'video/mp4'
      const store = new ManagedTextMediaInputStore(directory)
      const measured = await store.put(kind, bytes, kind === 'audio' ? 'Synthetic sample.wav' : 'Synthetic sample.mp4', mimeType)
      const descriptor: WorkflowTextGenerationAttachment = measured.kind === 'video'
        ? { ...measured, processing: { ...measured.processing, mode: 'native', startSeconds: 0, endSeconds: measured.durationSeconds } }
        : { ...measured, processing: { mode: 'native' } }
      expect(measured.durationSeconds).toBeGreaterThan(1)
      expect(Buffer.from(await store.read(descriptor))).toEqual(bytes)
      const asset: AssetItem = {
        id: 'synthetic-original', name: 'Synthetic original', status: 'Active', assetType: kind === 'audio' ? 'Audio' : 'Video',
        assetUrl: 'hoodmagic-media://asset/synthetic-original', localFilePath: original, mimeType, sizeBytes: bytes.length, contentHash,
      }
      const capabilityValues = { textToText: true, supportsImageInput: true, supportsTemperature: false, protocol, tokenParameter: 'max_tokens' }
      const catalog = {
        version: 5,
        providerProfiles: [{ id: 'profile', providerDefinitionId, name: 'Synthetic official service', enabled: true }],
        providerConnections: [{ id: 'connection', providerProfileId: 'profile', slotId: 'ark-language-image-video', enabled: true, endpoint: { status: 'configured' }, credential: { complete: true, usable: true, fields: [] }, configurationStatus: { state: 'complete' } }],
        mediaModelConfigs: [{ id: 'model-config', providerConnectionId: 'connection', mediaKind: 'text', label: 'Synthetic exact official model', upstreamModel: model, adapterId, contractVersion: 1, capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues, enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' }, runtimeReadiness: { state: 'ready' }, surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } }, connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' } }],
        retiredModelBindings: [], defaults: { defaultTextModelId: 'model-config' },
      } as ProviderConfigurationV5RuntimeCatalogPublicDto
      const textNode: WorkflowDocument['nodes'][number] = {
        id: 'text', type: 'text_generation', position: { x: 300, y: 0 },
        data: {
          label: 'Native original acceptance', prompt: 'Describe the complete synthetic original.', generationPrompt: 'Describe the complete synthetic original.',
          providerId: 'profile', model, modelConfigId: 'model-config', temperature: 0.3, maxTokens: 128,
          ...(entry === 'upload' ? { attachments: [descriptor] } : kind === 'audio'
            ? { audioContextProcessing: { mode: 'native' } }
            : { videoContextProcessing: { mode: 'native', startSeconds: 0, endSeconds: 2, maxFrames: 1 } }),
        },
      }
      const workflow: WorkflowDocument = {
        ...createPrimaryWorkflow('native-media-fixture', '2026-10-16T00:00:00.000Z'), revision: 1,
        nodes: entry === 'upload' ? [textNode] : [
          { id: 'source', type: kind === 'audio' ? 'audio_asset' : 'video_asset', position: { x: 0, y: 0 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'hoodmagic' } },
          textNode,
        ],
        edges: entry === 'upload' ? [] : [{ id: 'edge', sourceNodeId: 'source', sourceHandle: kind, targetNodeId: 'text', targetHandle: kind === 'audio' ? 'referenceAudios' : 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'source', assetId: asset.id } }],
      }
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        modelConfigId: 'model-config', providerProfileId: 'profile', providerConnectionId: 'connection', providerDefinitionId,
        upstreamModel: model, adapterId, contractVersion: 1, mediaKind: 'text',
        endpointSchemaId: providerDefinitionId==='google'?'endpoint.google-gemini.v1':'endpoint.openai-compatible.v1', endpointConfig: { baseUrl, textProtocol: protocol },
        credentials: { apiKey: 'test-native-text' }, credentialBindingId: 'synthetic-credential-revision',
        capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues,
      }
      const submissions: { url: string; body: Record<string, unknown> }[] = []
      const client: ProviderHttpClient = {
        request: vi.fn(async request => {
          submissions.push({ url: String(request.url), body: JSON.parse(String(request.body)) as Record<string, unknown> })
          const response = adapterId==='google.gemini-text' ? {candidates:[{finishReason:'STOP',content:{parts:[{text:output}]}}]} :
            adapterId==='bailian.anthropic' ? {stop_reason:'end_turn',content:[{type:'text',text:output}]} :
            adapterId==='bailian.dashscope' ? {output:{choices:[{finish_reason:'stop',message:{content:[{text:output}]}}]}} :
            {model,choices:[{message:{content:output},finish_reason:'stop'}]}
          return { status: 200, elapsedMs: 0, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(response)) }
        }),
      }
      const download = vi.fn(async () => { throw Error('Native fixture must never access a network or remote asset') })
      const commit = vi.fn(async () => undefined)
      const core = {
        getVideoToolDataDir: () => directory, getTextProviderHttpClient: () => client,
        getProviderGenerationAdapterRegistry: () => createMainProviderGenerationAdapterRegistry(),
        getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding: async () => binding, listRuntimeCatalog: async () => catalog }),
        getCanvasExecutionWorkflow: async () => workflow, getWorkflowWithModelConfigMigration: async () => workflow,
        getLocalAssetUploadService: () => ({ ensureImportedOwnerMediaFacts: async () => asset }),
        readVideoToolData: async () => ({ assetCache: { items: [asset] } }),
        getWorkbenchLibraryService: () => ({ initialize: async () => undefined, managed: {} }),
        downloadRemoteAsset: download,
      } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
      const makeRuntime = (target: GenerationRuntimeHost) => createMainWorkflowTextGenerationRuntime({
        core, getGenerationRuntimeHost: () => target, getWorkflowRepository: () => ({ commitGeneratedTextDocument: commit }) as never,
      })
      host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow, getRuntimeCatalog: async () => catalog })
      const runtime = makeRuntime(host)
      const service = new CanvasGenerationApplicationService({
        textRuntime: runtime, generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow: async () => workflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries, getAsset: async () => asset }),
          resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, catalog),
          resolveStaticAssetContentIdentity: async () => 'sha256:' + contentHash, resolveAssetMediaKind: async () => kind,
        }),
      })
      const identity = { commandId: 'native-original-once', workflowId: workflow.id, nodeId: 'text', expectedWorkflowRevision: 1 }
      const preflight = await service.preflight({ workflowId: workflow.id, nodeId: 'text', expectedWorkflowRevision: 1 })
      expect(preflight.ok, JSON.stringify(preflight.diagnostics)).toBe(true)
      const run = await service.start(identity)
      await runtime.waitForIdle()
      const view = await runtime.getNodeView(workflow.id, 'text')
      expect(view.runs[0], JSON.stringify(view.runs[0])).toMatchObject({ status: 'succeeded' })
      expect(view.activeText).toBe(output)
      expect(view.artifacts[0]?.mediaKind).toBe('text')
      expect(commit).toHaveBeenCalled()
      expect(submissions).toHaveLength(1)
      const submission = submissions[0]!
      expect(submission.url).toBe(adapterId==='google.gemini-text' ? baseUrl+'/models/'+model+':generateContent' :
        adapterId==='bailian.anthropic' ? 'https://dashscope.aliyuncs.com/apps/anthropic/v1/messages' :
        adapterId==='bailian.dashscope' ? 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation' :
        baseUrl+'/chat/completions')
      if(adapterId!=='google.gemini-text') expect(submission.body.model).toBe(model)
      const serialized = JSON.stringify(submission.body)
      expect(serialized).not.toContain('Video timestamp')
      expect(serialized).not.toContain('data:image/jpeg')
      expect(serialized).not.toContain(original)
      expect(serialized).not.toContain('Synthetic sample')
      expect(serialized).toContain(bytes.toString('base64'))
      if(adapterId==='google.gemini-text') expect(serialized).toContain('"inline_data"')
      else if(adapterId==='bailian.anthropic') expect(serialized).toContain('"type":"video"')
      else if(adapterId==='bailian.dashscope') expect(serialized).toContain('"'+kind+'"')
      else expect(serialized).toContain('"type":"'+(kind==='audio'?'input_audio':'video_url')+'"')
      const attachments = run.inputSnapshot.attachments as unknown as WorkflowTextGenerationAttachment[]
      expect(attachments).toEqual(expect.arrayContaining([expect.objectContaining({ kind, contentHash, sizeBytes: bytes.length, processing: expect.objectContaining({ mode: 'native' }) })]))
      expect(JSON.stringify(run.inputSnapshot)).not.toContain(bytes.toString('base64'))
      expect(run.graphSnapshot?.references).toHaveLength(entry === 'upload' ? 0 : 1)
      expect(download).not.toHaveBeenCalled()
      await service.start(identity)
      expect(submissions).toHaveLength(1)
      await host.dispose(); host = undefined
      reopened = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow, getRuntimeCatalog: async () => catalog })
      const restarted = makeRuntime(reopened)
      const restored = await restarted.getNodeView(workflow.id, 'text')
      expect(restored.activeText).toBe(output)
      expect(restored.artifacts[0]?.contentIdentity).toBe(view.artifacts[0]?.contentIdentity)
      expect((await reopened.queries.requireRun(run.id)).inputSnapshot).toEqual(run.inputSnapshot)
      expect(submissions).toHaveLength(1)
    } finally {
      await host?.dispose(); await reopened?.dispose()
      if (!resolve(directory).startsWith(temporaryRoot + sep)) throw Error('Unsafe fixture cleanup')
      await rm(directory, { recursive: true, force: true })
    }
  }, 30000)
})
