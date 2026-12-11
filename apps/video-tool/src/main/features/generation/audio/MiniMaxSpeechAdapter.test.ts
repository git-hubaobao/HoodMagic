import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { createPrimaryWorkflow, type ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { audioCapabilityDiagnostic } from '../canvas/CanvasAudioGenerationPreflight'
import { CanvasGenerationCommandFactory } from '../canvas/CanvasGenerationCommandFactory'
import { AudioArtifactStore } from './AudioArtifactStore'
import { AudioGenerationExecutor } from './AudioGenerationExecutor'
import { AudioGenerationInvocationCompiler } from './AudioGenerationInvocation'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { AudioProviderAdapterRegistry, audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { MiniMaxSpeechAdapter } from './MiniMaxSpeechAdapter'

const binding = (upstreamModel = 'speech-2.8-hd'): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'speech-model',
  providerProfileId: 'minimax-profile',
  providerConnectionId: 'speech-account',
  adapterId: 'minimax.speech',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel,
  endpointSchemaId: 'endpoint.minimax-h3.v1',
  endpointConfig: { baseUrl: 'https://api.minimax.cn/v1' },
  credentials: { apiKey: 'fixture-secret' },
  capabilitySchemaId: 'capability.minimax.speech.v1',
  capabilityValues: {
    operation: 'audio_generation',
    maxInputChars: 9999,
    maxOutputDurationSeconds: 1800,
    maxImageReferences: 0,
    maxAudioReferences: 0,
    allowsMixedReferences: false,
  },
})
const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
const parameters = () => createAudioParameterSchemaRegistry().validate({ schemaId: 'minimax_speech_v1', values: {} })

describe('MiniMax speech official HTTP production chain', () => {
  it.each([false, true])('retains a fully received late result but never dispatches an already-aborted request (relay=%s)', async relay => {
    const controller = new AbortController()
    const resolved = relay ? { ...binding(), endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: { baseUrl: 'https://relay.example/proxy/v1' } } : binding()
    const request = vi.fn<ProviderHttpClient['request']>(async () => {
      controller.abort()
      return { status: 200, elapsedMs: 1, headers: { 'content-type': relay ? 'audio/mpeg' : 'application/json' },
        body: relay ? new Uint8Array(mp3) : Buffer.from(JSON.stringify({ base_resp: { status_code: 0 }, data: { status: 2, audio: mp3.toString('hex') } })) }
    })
    const adapter = new MiniMaxSpeechAdapter({ request })
    const input = { model: audioAdapterModelFromRuntimeBinding(resolved), binding: resolved, signal: controller.signal,
      requestId: 'local-abort-race', workflowId: 'workflow', input: { prompt: 'Hello', parameterState: parameters(), references: [] } }
    expect(await adapter.execute(input)).toMatchObject({ mode: 'immediate', audio: new Uint8Array(mp3) })
    await expect(adapter.execute({ ...input, requestId: 'already-aborted' })).rejects.toThrow()
    expect(request).toHaveBeenCalledOnce()
  })

  it('uses declared third-party speech binary protocol with preserved proxy prefix and one submission', async () => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({ status: 200, elapsedMs: 1, headers: { 'content-type': 'audio/mpeg' }, body: new Uint8Array(mp3) }))
    const resolved = { ...binding(), endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: { baseUrl: 'https://relay.example/proxy/v1' } }
    const result = await new MiniMaxSpeechAdapter({ request }).execute({ model: audioAdapterModelFromRuntimeBinding(resolved), binding: resolved, signal: new AbortController().signal, requestId: 'relay-speech', workflowId: 'workflow', input: { prompt: '你好', parameterState: parameters(), references: [] } })
    expect(result).toMatchObject({ mode: 'immediate', format: 'mp3', audio: new Uint8Array(mp3) })
    expect(request).toHaveBeenCalledTimes(1)
    const sent = request.mock.calls[0]![0]
    expect(sent.url.toString()).toBe('https://relay.example/proxy/v1/audio/speech')
    expect(JSON.parse(sent.body as string)).toEqual({ model: 'speech-2.8-hd', input: '你好', voice: 'male-qn-qingse', speed: 1, response_format: 'mp3', stream: false, metadata: { voice_setting: { voice_id: 'male-qn-qingse', speed: 1, vol: 1, pitch: 0 }, audio_setting: { sample_rate: 32000, format: 'mp3', channel: 1, bitrate: 128000 } } })
  })
  it.each(
    ['speech-2.8-hd', 'speech-2.8-turbo'].flatMap((model) =>
      ['api.minimax.cn', 'api.minimaxi.com', 'api.minimax.io', 'relay.example'].map((host) => [model, host] as const),
    ),
  )('encodes %s at %s on real HTTP transport and restores the saved playable artifact', async (upstreamModel, host) => {
    const relay = host === 'relay.example'
    const requests: { path: string; authorization: string | undefined; body: Record<string, unknown> }[] = []
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      requests.push({
        path: request.url ?? '',
        authorization: request.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString()),
      })
      response.setHeader('content-type', relay ? 'audio/mpeg' : 'application/json')
      response.end(
        relay ? mp3 : JSON.stringify({
          base_resp: { status_code: 0 },
          data: { audio: mp3.toString('hex'), status: 2 },
          extra_info: { audio_length: 500 },
          trace_id: 'speech-result',
        }),
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Fixture address unavailable')
    const httpClient = new FetchProviderHttpClient({
      fetch: async (url, init) => {
        const target = new URL(String(url))
        expect(target.origin).toBe(`https://${host}`)
        return fetch(`http://127.0.0.1:${address.port}${target.pathname}`, init)
      },
    })
    try {
      const resolved = { ...binding(upstreamModel), ...(relay ? {endpointSchemaId:'endpoint.openai-compatible.v1'} : {}), endpointConfig: { baseUrl: `https://${host}/v1` } }
      const model = audioAdapterModelFromRuntimeBinding(resolved)
      const node = {
        id: 'speech-node',
        type: 'audio_generation' as const,
        position: { x: 0, y: 0 },
        data: {
          label: 'Speech',
          prompt: '你好，欢迎使用语音合成。',
          providerId: resolved.providerProfileId,
          modelConfigId: model.id,
          model: upstreamModel,
          parameterState: parameters(),
        },
      }
      const snapshot = {
        workflowId: 'speech-workflow',
        workflowRevision: 1,
        targetNodeId: node.id,
        outputMediaKind: 'audio' as const,
        model: { providerId: resolved.providerProfileId, modelId: upstreamModel, modelConfigId: model.id },
        prompt: { sourceNodeId: node.id, contentIdentity: 'inline:1:speech-node', text: node.data.prompt },
        references: [],
        invocationInputs: [],
        configuration: {},
      }
      const capability = {
        providerId: resolved.providerProfileId,
        modelId: upstreamModel,
        modelConfigId: model.id,
        outputMediaKind: 'audio' as const,
        acceptedInputMediaKinds: [],
        executionConfiguration: {
          modelConfigId: model.id,
          providerConnectionId: model.providerConnectionId,
          adapterId: model.adapterId,
          contractVersion: 1,
          upstreamModel,
          capabilities: resolved.capabilityValues,
        },
      }
      expect(audioCapabilityDiagnostic(node, capability, snapshot)).toBeUndefined()
      const command = new CanvasGenerationCommandFactory().create({
        identity: {
          commandId: 'speech-command',
          workflowId: snapshot.workflowId,
          nodeId: node.id,
          expectedWorkflowRevision: 1,
        },
        workflow: {
          ...createPrimaryWorkflow('speech-project', '2026-09-21T00:00:00.000Z'),
          id: snapshot.workflowId,
          revision: 1,
          nodes: [node],
          edges: [],
        },
        node,
        snapshot,
        capability,
      })
      const run = createAcceptedGenerationRun(command, 1, {
        clock: { now: () => new Date().toISOString() },
        ids: { nextId: () => 'speech-run' },
      })
      const root = join(process.cwd(), '..', '..', 'tmp')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'speech-contract-'))
      const store = new AudioArtifactStore(directory)
      const executor = new AudioGenerationExecutor({
        adapters: new AudioProviderAdapterRegistry([new MiniMaxSpeechAdapter(httpClient)], [model]),
        invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => resolved }),
        artifactStore: store,
      })
      const context = {
        run,
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted() {} },
        ids: { nextId: () => 'speech-artifact' },
        clock: { now: () => new Date().toISOString() },
      }
      const result = await executor.submit(await executor.prepare(context), context)
      expect(result.disposition).toBe('completed')
      expect(requests).toEqual([
        {
          path: relay ? '/v1/audio/speech' : '/v1/t2a_v2',
          authorization: 'Bearer fixture-secret',
          body: relay ? {
            model: upstreamModel, input: '你好，欢迎使用语音合成。', voice:'male-qn-qingse', speed:1, response_format:'mp3', stream:false,
            metadata:{voice_setting:{voice_id:'male-qn-qingse',speed:1,vol:1,pitch:0},audio_setting:{sample_rate:32000,format:'mp3',channel:1,bitrate:128000}},
          } : {
            model: upstreamModel,
            text: '你好，欢迎使用语音合成。',
            stream: false,
            output_format: 'hex',
            voice_setting: { voice_id: 'male-qn-qingse', speed: 1, vol: 1, pitch: 0 },
            audio_setting: { sample_rate: 32000, format: 'mp3', channel: 1, bitrate: 128000 },
          },
        },
      ])
      // Submission now durably records the provider result. Finalization owns file commit.
      // Recreate the executor before materializing to cover restart without another speech POST.
      const reopened = new AudioArtifactStore(directory)
      const resumed = new AudioGenerationExecutor({
        adapters: new AudioProviderAdapterRegistry([new MiniMaxSpeechAdapter(httpClient)], [model]),
        invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => resolved }),
        artifactStore: reopened,
      })
      const [materialized] = await resumed.materialize(run, context)
      expect(materialized).toBeDefined()
      expect(requests).toHaveLength(1)
      const repeated = await resumed.materialize(run, context)
      expect(repeated[0]?.id).toBe(materialized!.id)
      expect(requests).toHaveLength(1)
      const artifact = await reopened.resolve(materialized!.id)
      expect(artifact?.mimeType).toBe('audio/mpeg')
      if (!artifact) throw new Error('Stored audio artifact is missing')
      expect(await readFile(artifact.filePath)).toEqual(mp3)
      expect(JSON.stringify(run)).not.toContain('fixture-secret')
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('rejects a wrong account, generation references, undeclared voices and unsupported parameters before transport', async () => {
    const request = vi.fn<ProviderHttpClient['request']>()
    const adapter = new MiniMaxSpeechAdapter({ request })
    const resolved = binding()
    const model = audioAdapterModelFromRuntimeBinding(resolved)
    const base = {
      model,
      binding: resolved,
      signal: new AbortController().signal,
      requestId: 'test',
      workflowId: 'workflow',
      input: { prompt: 'Hello', parameterState: parameters(), references: [] },
    }
    await expect(
      adapter.execute({ ...base, binding: { ...resolved, providerConnectionId: 'another-account' } }),
    ).rejects.toThrow('binding')
    await expect(adapter.execute({ ...base, input: { ...base.input, references: [{}] } })).rejects.toThrow('references')
    for (const values of [{ voiceId: 'unknown-account-voice' }, { speed: 3 }, { sampleRate: 48000 }, { pitch: 0.5 }]) {
      await expect(
        adapter.execute({
          ...base,
          input: { ...base.input, parameterState: { schemaId: 'minimax_speech_v1', values } },
        }),
      ).rejects.toThrow()
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('never retries an ambiguous creation and cancels before transmission', async () => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => {
      throw new Error('connection ended')
    })
    const adapter = new MiniMaxSpeechAdapter({ request })
    const resolved = binding()
    const controller = new AbortController()
    const input = {
      model: audioAdapterModelFromRuntimeBinding(resolved),
      binding: resolved,
      signal: controller.signal,
      requestId: 'test',
      workflowId: 'workflow',
      input: { prompt: 'Hello', parameterState: parameters(), references: [] },
    }
    await expect(adapter.execute(input)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', retryable: false })
    expect(request).toHaveBeenCalledTimes(1)
    controller.abort()
    await expect(adapter.execute(input)).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
})

it.each<[number, unknown, string, string]>([
  [401, {}, 'AUTH_INVALID', 'audio_provider_rejected'],
  [500, {}, 'PROVIDER_PROTOCOL_ERROR', 'audio_provider_rejected'],
  [429, {}, 'RATE_LIMITED', 'audio_provider_rejected'],
  ...[1004, 2049].map<[number, unknown, string, string]>((status_code) => [
    200,
    { base_resp: { status_code } },
    'AUTH_INVALID',
    'audio_provider_rejected',
  ]),
  ...[1002, 2045, 2056].map<[number, unknown, string, string]>((status_code) => [
    200,
    { base_resp: { status_code } },
    'RATE_LIMITED',
    'audio_provider_rejected',
  ]),
  [200, { base_resp: { status_code: 1008 } }, 'INVALID_INPUT', 'audio_provider_balance_insufficient'],
  [200, { base_resp: { status_code: 1001 } }, 'PROVIDER_TIMEOUT', 'audio_provider_rejected'],
  ...[2013, 20132, 2042].map<[number, unknown, string, string]>((status_code) => [
    200,
    { base_resp: { status_code } },
    'INVALID_INPUT',
    'audio_parameters_invalid',
  ]),
  [200, { base_resp: { status_code: 98765 } }, 'INVALID_INPUT', 'audio_provider_rejected'],
  [200, {}, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid'],
  [
    200,
    { base_resp: { status_code: 0 }, data: { status: 2, audio: 'not-hex' } },
    'PROVIDER_PROTOCOL_ERROR',
    'audio_result_invalid',
  ],
])('classifies HTTP %s and documented business responses safely', async (status, payload, code, messageKey) => {
  const request = vi.fn<ProviderHttpClient['request']>(async () => ({
    status,
    elapsedMs: 0,
    headers: {},
    body: new TextEncoder().encode(JSON.stringify(payload)),
  }))
  const adapter = new MiniMaxSpeechAdapter({ request })
  const resolved = binding()
  await expect(
    adapter.execute({
      model: audioAdapterModelFromRuntimeBinding(resolved),
      binding: resolved,
      signal: new AbortController().signal,
      requestId: 'error-request',
      workflowId: 'workflow',
      input: { prompt: 'Hello', parameterState: parameters(), references: [] },
    }),
  ).rejects.toMatchObject({ code, messageKey, retryable: false })
  expect(request).toHaveBeenCalledTimes(1)
})

