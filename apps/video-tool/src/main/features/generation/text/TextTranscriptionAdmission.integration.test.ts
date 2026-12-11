import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow, type ProviderHttpClient, type WorkflowDocument, type WorkflowTextAudioAttachment } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../../bootstrap/MainWorkflowTextGenerationRuntime'
import type { MainOnlyResolvedProviderRuntimeBinding, ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../../media/mediaConfigurationV5Contracts'
import { resolveTextInputPolicy } from '../../../media/textModelCapabilities'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { ManagedTextMediaInputStore } from './ManagedTextMediaInputStore'

const definitions = [
  { id: 'speech-target', profile: 'gpt-profile', connection: 'gpt-connection', provider: 'openai-compatible', model: 'gpt-6.1-sol', adapter: 'openai.chat-completions', endpointSchema: 'endpoint.openai-compatible.v1', baseUrl: 'https://fixture.invalid/v1', protocol: 'responses', tokenParameter: 'max_output_tokens' },
  { id: 'native-service', profile: 'google-profile', connection: 'google-connection', provider: 'google', model: 'gemini-3.1-pro-preview', adapter: 'google.gemini-text', endpointSchema: 'endpoint.google-gemini.v1', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'chat-completions', tokenParameter: 'max_tokens' },
] as const
const capabilities = (item: typeof definitions[number]) => ({ textToText: true, supportsImageInput: true, supportsTemperature: false, protocol: item.protocol, tokenParameter: item.tokenParameter })
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const wav = (sizeBytes = 48044) => {
  const bytes = Buffer.alloc(sizeBytes)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(48000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

async function fixture() {
  const root = resolve('../../tmp/main-tests'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'text-transcription-admission-'))
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5, retiredModelBindings: [], defaults: { defaultTextModelId: 'speech-target' },
    providerProfiles: definitions.map(item => ({ id: item.profile, providerDefinitionId: item.provider, name: item.provider, enabled: true })),
    providerConnections: definitions.map(item => ({ id: item.connection, providerProfileId: item.profile, slotId: 'text-generation', enabled: true, endpoint: { status: 'configured' }, credential: { complete: true, usable: true, fields: [] }, configurationStatus: { state: 'complete' } })),
    mediaModelConfigs: definitions.map(item => ({ id: item.id, providerConnectionId: item.connection, mediaKind: 'text', label: item.model, upstreamModel: item.model, adapterId: item.adapter, contractVersion: 1, capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: capabilities(item), enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' }, runtimeReadiness: { state: 'ready' }, connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' }, surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } } })),
  }
  const bindings = new Map<string, MainOnlyResolvedProviderRuntimeBinding>(definitions.map(item => [item.id, {
    modelConfigId: item.id, providerProfileId: item.profile, providerConnectionId: item.connection, providerDefinitionId: item.provider,
    mediaKind: 'text', adapterId: item.adapter, contractVersion: 1, upstreamModel: item.model,
    endpointSchemaId: item.endpointSchema, endpointConfig: { baseUrl: item.baseUrl, textProtocol: item.protocol },
    credentialBindingId: 'synthetic-admission-fixture', credentials: { apiKey: 'test-synthetic-admission-fixture' },
    capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: capabilities(item),
  }]))
  let workflow: WorkflowDocument = { ...createPrimaryWorkflow('transcription-admission', '2026-10-29T00:00:00.000Z'), revision: 1, nodes: [], edges: [] }
  const submissions: { stage: 'transcription' | 'target'; body: Record<string, unknown> }[] = []
  const request = vi.fn<ProviderHttpClient['request']>(async input => {
    const body = JSON.parse(String(input.body)) as Record<string, unknown>
    const stage = String(input.url).includes('generativelanguage.googleapis.com') ? 'transcription' : 'target'
    submissions.push({ stage, body })
    const response = stage === 'transcription'
      ? { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'The birch tree.' }] } }] }
      : { status: 'completed', model: 'gpt-6.1-sol', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Speech summary.' }] }] }
    return { status: 200, elapsedMs: 0, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(response)) }
  })
  const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow, getRuntimeCatalog: async () => catalog, reconcileDelayMs: 0 })
  const resolveBinding = vi.fn(async (id: string) => {
    const binding = bindings.get(id); if (!binding) throw new Error('Unknown fixture binding')
    return binding
  })
  const commit = vi.fn(async () => 'applied' as const)
  const core = {
    getVideoToolDataDir: () => directory, getTextProviderHttpClient: () => ({ request }),
    getProviderGenerationAdapterRegistry: () => createMainProviderGenerationAdapterRegistry(),
    getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding: resolveBinding, listRuntimeCatalog: async () => catalog }),
    getCanvasExecutionWorkflow: async () => workflow, getWorkflowWithModelConfigMigration: async () => workflow,
  } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
  const runtime = createMainWorkflowTextGenerationRuntime({ core, getGenerationRuntimeHost: () => host, getWorkflowRepository: () => ({ commitGeneratedTextDocument: commit }) as never })
  const application = new CanvasGenerationApplicationService({ textRuntime: runtime, generationHost: host,
    preflight: new CanvasGenerationPreflightService({ getWorkflow: async () => workflow,
      bindings: new CanvasGenerationBindingResolver({ queries: host.queries, getAsset: async () => { throw new Error('Direct original fixture must not resolve a separate asset') } }),
      resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, catalog),
    }),
  })
  const media = new ManagedTextMediaInputStore(directory)
  return {
    directory, host, runtime, media, request, submissions, resolveBinding,
    async attach(bytes: Uint8Array) {
      const measured = await media.put('audio', bytes, 'accepted-original.wav', 'audio/wav')
      const attachment: WorkflowTextAudioAttachment = { ...measured, processing: { mode: 'transcription-required', transcriptionModelConfigId: 'native-service' } }
      expect(attachment.contentHash).toBe(sha256(bytes))
      expect(attachment.sizeBytes).toBe(bytes.byteLength)
      return attachment
    },
    async start(prompt: string, attachment: WorkflowTextAudioAttachment, commandId: string) {
      workflow = { ...workflow, revision: workflow.revision + 1, nodes: [{ id: 'original-target', type: 'text_generation', position: { x: 0, y: 0 }, data: { label: 'Original target', prompt, generationPrompt: prompt, documentText: 'Original body retained', modelConfigId: 'speech-target', providerId: 'gpt-profile', model: 'gpt-6.1-sol', maxTokens: 256, temperature: 0.3, attachments: [attachment] } }] }
      return application.start({ commandId, workflowId: workflow.id, nodeId: 'original-target', expectedWorkflowRevision: workflow.revision })
    },
    async view() { return runtime.getNodeView(workflow.id, 'original-target') },
    async receipts() { return readdir(join(directory, 'generation-v2', 'audio-transcription-dependencies')).catch((error: unknown) => { if ((error as { code?: unknown }).code === 'ENOENT') return []; throw error }) },
    async dispose() { await host.dispose(); await rm(directory, { recursive: true, force: true }) },
  }
}

it('rejects music, timbre and environmental sound analysis through actual Main dependency admission before either request', async () => {
  const f = await fixture()
  try {
    const bytes = wav(), attachment = await f.attach(bytes)
    const prompts = ['分析音乐结构', '分析讲话者音色', '识别环境声', 'Analyze the music', 'Analyze the timbre', 'Identify environmental sound']
    for (const [index, prompt] of prompts.entries()) {
      await expect(f.start(prompt, attachment, `reject-sound-${index}`)).rejects.toMatchObject({ code: 'text_audio_understanding_required' })
      await f.runtime.waitForIdle()
      expect(f.request).not.toHaveBeenCalled()
      expect(f.submissions).toEqual([])
      expect((await f.view()).runs).toEqual([])
      expect(await f.receipts()).toEqual([])
      expect(Buffer.from(await f.media.read(attachment))).toEqual(bytes)
    }
    // The same real Main/executor/gateway fixture must make both requests when speech-only input is permitted.
    const accepted = await f.start('Summarize the spoken words.', attachment, 'speech-positive-control')
    await f.runtime.waitForIdle()
    expect((await f.view()).runs.find(run => run.id === accepted.id)).toMatchObject({ status: 'succeeded' })
    expect(f.submissions.map(item => item.stage)).toEqual(['transcription', 'target'])
    expect(await f.receipts()).toHaveLength(1)
  } finally { await f.dispose() }
}, 30000)

it('rejects a verified audio original above the selected service limit before accepting a dependency or dispatching', async () => {
  const f = await fixture()
  try {
    const service = definitions[1], policy = resolveTextInputPolicy(service.model, capabilities(service), { adapterId: service.adapter })
    expect(policy.audio.mode).toBe('native')
    const serviceLimit = policy.audio.maxBytes
    if (serviceLimit === undefined) throw new Error('Exact native audio service must declare its original limit')
    expect(serviceLimit).toBe(12 * 1024 * 1024)
    const bytes = wav(serviceLimit + 2), attachment = await f.attach(bytes)
    expect(attachment.sizeBytes).toBeGreaterThan(serviceLimit)
    f.resolveBinding.mockClear()
    await expect(f.start('Summarize the spoken words.', attachment, 'reject-over-service-limit')).rejects.toMatchObject({ code: 'text_transcription_model_unavailable' })
    await f.runtime.waitForIdle()
    expect(f.resolveBinding.mock.calls.map(([id]) => id)).toEqual(['speech-target', 'native-service'])
    expect(f.request).not.toHaveBeenCalled()
    expect(f.submissions).toEqual([])
    expect((await f.view()).runs).toEqual([])
    expect(await f.receipts()).toEqual([])
    const retained = await f.media.read(attachment)
    expect(retained.byteLength).toBe(bytes.byteLength)
    expect(sha256(retained)).toBe(sha256(bytes))
    const smaller = await f.attach(wav())
    const accepted = await f.start('Summarize the spoken words.', smaller, 'within-limit-positive-control')
    await f.runtime.waitForIdle()
    expect((await f.view()).runs.find(run => run.id === accepted.id)).toMatchObject({ status: 'succeeded' })
    expect(f.submissions.map(item => item.stage)).toEqual(['transcription', 'target'])
  } finally { await f.dispose() }
}, 30000)
