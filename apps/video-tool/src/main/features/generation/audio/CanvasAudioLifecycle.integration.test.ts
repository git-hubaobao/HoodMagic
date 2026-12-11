import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPrimaryWorkflow, type ProviderHttpClient } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { AudioArtifactStore } from './AudioArtifactStore'
import { AudioGenerationRuntime } from './AudioGenerationRuntime'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { registerAudioGenerationRuntime } from './registerAudioGenerationRuntime'

it.each(['speech-2.8-hd', 'speech-2.8-turbo'])(
  'submits %s through real Canvas preflight and durable host, restores selection, and retries current graph',
  async (upstreamModel) => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'canvas-audio-lifecycle-'))
    const binding = {
      modelConfigId: 'speech-model',
      providerProfileId: 'speech-profile',
      providerConnectionId: 'lifecycle-account',
      adapterId: 'minimax.speech' as const,
      contractVersion: 1 as const,
      mediaKind: 'audio' as const,
      upstreamModel,
      endpointSchemaId: 'endpoint.minimax-h3.v1',
      endpointConfig: { baseUrl: 'https://api.minimax.cn' },
      credentials: { apiKey: 'lifecycle-synthetic' },
      capabilitySchemaId: 'capability.minimax.speech.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: 9999,
        maxOutputDurationSeconds: 1800,
        maxImageReferences: 0,
        maxAudioReferences: 0,
        allowsMixedReferences: false,
      },
    }
    const audioNode = {
      id: 'speech-node',
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Speech',
        prompt: '大家好，我是一只可爱的黑色柴犬。',
        modelConfigId: binding.modelConfigId,
        providerId: binding.providerProfileId,
        model: upstreamModel,
        parameterState: { schemaId: 'minimax_speech_v1', values: {} },
      },
    }
    let workflow = {
      ...createPrimaryWorkflow('lifecycle-project', '2026-09-21T00:00:00.000Z'),
      revision: 1,
      nodes: [audioNode],
      edges: [],
    }
    const getWorkflow = async () => workflow
    const capability = {
      providerId: binding.providerProfileId,
      modelId: upstreamModel,
      modelConfigId: binding.modelConfigId,
      outputMediaKind: 'audio' as const,
      acceptedInputMediaKinds: [],
      executionConfiguration: {
        modelConfigId: binding.modelConfigId,
        providerConnectionId: binding.providerConnectionId,
        adapterId: binding.adapterId,
        contractVersion: 1 as const,
        upstreamModel,
        capabilities: binding.capabilityValues,
      },
    }
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(input.url.pathname).toBe('/v1/t2a_v2')
      expect(JSON.parse(String(input.body))).toMatchObject({
        model: upstreamModel,
        text: workflow.nodes[0]?.data.prompt,
      })
      return {
        status: 200,
        headers: {},
        elapsedMs: 1,
        body: Buffer.from(
          JSON.stringify({ base_resp: { status_code: 0 }, data: { status: 2, audio: mp3.toString('hex') } }),
        ),
      }
    })
    const build = () => {
      const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow })
      const artifacts = new AudioArtifactStore(join(directory, 'audio'))
      registerAudioGenerationRuntime({
        host,
        artifactStore: artifacts,
        httpClient: { request },
        resolveRuntimeBinding: async () => binding,
      })
      const application = new CanvasGenerationApplicationService({
        generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveCatalogCapability: async () => capability,
        }),
      })
      const runtime = new AudioGenerationRuntime({
        host,
        getWorkflow,
        resolveModel: async () => audioAdapterModelFromRuntimeBinding(binding),
      })
      runtime.registerCanvasStart((identity) => application.start(identity))
      return { host, application, runtime, artifacts }
    }
    let active = build()
    try {
      const identity = {
        commandId: 'lifecycle-start',
        workflowId: workflow.id,
        nodeId: audioNode.id,
        expectedWorkflowRevision: 1,
      }
      const preflight = await active.application.preflight({
        workflowId: workflow.id,
        nodeId: audioNode.id,
        expectedWorkflowRevision: 1,
      })
      expect(preflight.diagnostics).toEqual([])
      expect(preflight.ok).toBe(true)
      const [run, duplicate] = await Promise.all([
        active.application.start(identity),
        active.application.start(identity),
      ])
      expect(duplicate.id).toBe(run.id)
      await active.host.waitForRun(run.id)
      expect(await active.host.queries.getRun(run.id)).toMatchObject({ status: 'succeeded' })
      const view = await active.runtime.getNodeView(workflow.id, audioNode.id)
      expect(view.activeArtifact?.locator.kind).toBe('controlled_local')
      expect(view.artifacts).toHaveLength(1)
      const artifact = await active.artifacts.resolve(view.activeArtifact?.id ?? '')
      expect(artifact).toBeDefined()
      if (!artifact) throw new Error('Saved artifact missing')
      expect(await readFile(artifact.filePath)).toEqual(mp3)
      expect(request).toHaveBeenCalledTimes(1)
      await active.host.dispose()
      active = build()
      const restored = await active.runtime.getNodeView(workflow.id, audioNode.id)
      expect(restored.activeArtifact?.id).toBe(view.activeArtifact?.id)
      expect(restored.runs).toHaveLength(1)
      workflow = {
        ...workflow,
        revision: 2,
        nodes: [{ ...audioNode, data: { ...audioNode.data, prompt: '这是修改后的重试正文。' } }],
      }
      const retried = await active.runtime.retrySameSnapshot(run.id, 'lifecycle-retry')
      await active.host.waitForRun(retried.id)
      expect(retried.id).not.toBe(run.id)
      expect(retried.inputSnapshot.prompt).toBe(workflow.nodes[0]?.data.prompt)
      expect((await active.host.queries.getRun(run.id))?.inputSnapshot.prompt).toBe(audioNode.data.prompt)
      expect(await active.host.queries.getRun(retried.id)).toMatchObject({ status: 'succeeded' })
      expect(request).toHaveBeenCalledTimes(2)
    } finally {
      await active.host.dispose()
    }
  },
)

it.each(
  ['speech-2.8-hd', 'speech-2.8-turbo'].flatMap((upstreamModel) => [
    { upstreamModel, status: 401, businessCode: 0, code: 'audio_provider_auth_invalid' },
    { upstreamModel, status: 429, businessCode: 0, code: 'audio_provider_rate_limited' },
    { upstreamModel, status: 200, businessCode: 1004, code: 'audio_provider_auth_invalid' },
    { upstreamModel, status: 200, businessCode: 1002, code: 'audio_provider_rate_limited' },
  ]),
)(
  'persists $upstreamModel HTTP $status / business $businessCode as $code across restart',
  async ({ upstreamModel, status, businessCode, code }) => {
    const root = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'canvas-audio-failure-'))
    const binding = {
      modelConfigId: 'speech-model',
      providerProfileId: 'speech-profile',
      providerConnectionId: 'failure-account',
      adapterId: 'minimax.speech' as const,
      contractVersion: 1 as const,
      mediaKind: 'audio' as const,
      upstreamModel,
      endpointSchemaId: 'endpoint.minimax-h3.v1',
      endpointConfig: { baseUrl: 'https://api.minimax.cn' },
      credentials: { apiKey: 'failure-synthetic' },
      capabilitySchemaId: 'capability.minimax.speech.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: 9999,
        maxOutputDurationSeconds: 1800,
        maxImageReferences: 0,
        maxAudioReferences: 0,
        allowsMixedReferences: false,
      },
    }
    const node = {
      id: 'speech-node',
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Speech',
        prompt: 'Test speech',
        providerId: binding.providerProfileId,
        modelConfigId: binding.modelConfigId,
        model: upstreamModel,
        parameterState: { schemaId: 'minimax_speech_v1', values: {} },
      },
    }
    const workflow = {
      ...createPrimaryWorkflow('failure-project', '2026-09-21T00:00:00.000Z'),
      revision: 1,
      nodes: [node],
      edges: [],
    }
    const getWorkflow = async () => workflow
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      expect(input.url.pathname).toBe('/v1/t2a_v2')
      return {
        status,
        headers: {},
        elapsedMs: 1,
        body: Buffer.from(
          JSON.stringify({ base_resp: { status_code: businessCode, status_msg: 'private-provider-detail' } }),
        ),
      }
    })
    const createHost = () => {
      const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow })
      registerAudioGenerationRuntime({
        host,
        artifactStore: new AudioArtifactStore(join(directory, 'audio')),
        httpClient: { request },
        resolveRuntimeBinding: async () => binding,
      })
      return host
    }
    let host = createHost()
    try {
      const application = new CanvasGenerationApplicationService({
        generationHost: host,
        preflight: new CanvasGenerationPreflightService({
          getWorkflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveCatalogCapability: async () => ({
            providerId: binding.providerProfileId,
            modelId: upstreamModel,
            modelConfigId: binding.modelConfigId,
            outputMediaKind: 'audio',
            acceptedInputMediaKinds: [],
            executionConfiguration: {
              modelConfigId: binding.modelConfigId,
              providerConnectionId: binding.providerConnectionId,
              adapterId: binding.adapterId,
              contractVersion: 1,
              upstreamModel,
              capabilities: binding.capabilityValues,
            },
          }),
        }),
      })
      const run = await application.start({
        commandId: 'failure-start',
        workflowId: workflow.id,
        nodeId: node.id,
        expectedWorkflowRevision: 1,
      })
      await host.waitForRun(run.id)
      const persisted = await host.queries.getRun(run.id)
      expect(persisted).toMatchObject({ status: 'failed', error: { code, retryable: false } })
      expect(JSON.stringify(persisted)).not.toContain('private-provider-detail')
      expect(await host.queries.getArtifacts(run.id)).toEqual([])
      expect(request).toHaveBeenCalledTimes(1)
      await host.dispose()
      host = createHost()
      const runtime = new AudioGenerationRuntime({
        host,
        getWorkflow,
        resolveModel: async () => audioAdapterModelFromRuntimeBinding(binding),
      })
      const restored = await runtime.getNodeView(workflow.id, node.id)
      expect(restored.runs).toEqual([
        expect.objectContaining({ id: run.id, status: 'failed', error: expect.objectContaining({ code }) }),
      ])
      expect(restored.activeArtifact).toBeUndefined()
      expect(request).toHaveBeenCalledTimes(1)
    } finally {
      await host.dispose()
    }
  },
)
