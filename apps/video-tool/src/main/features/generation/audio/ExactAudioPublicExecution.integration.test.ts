import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { isOfficialModelRetired } from '../../../media/registry/officialModelRetirements'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import {
  type AudioAdapterId,
  audioAdapterModelFromRuntimeBinding,
  audioIntentForAdapter,
  isActiveAudioModel,
} from './AudioProviderAdapter'
import { createExactAudioExecutionFixture } from './ExactAudioExecutionTestFixture'

type Target = Readonly<{
  definition: string
  scope: string
  baseUrl: string
  adapter: AudioAdapterId
  model: string
  reopen: boolean
}>
const targets: readonly Target[] = [
  ...['speech-2.6-hd', 'speech-2.6-turbo', 'speech-02-hd', 'speech-02-turbo', 'speech-01-hd', 'speech-01-turbo'].map(
    (model, index) => ({
      definition: 'minimax',
      scope: 'minimax.speech',
      baseUrl: 'https://api.minimax.cn',
      adapter: 'minimax.speech' as const,
      model,
      reopen: index === 0,
    }),
  ),
  ...['cosyvoice-v3.5-plus', 'cosyvoice-v3.5-flash', 'cosyvoice-v3-plus', 'cosyvoice-v3-flash', 'cosyvoice-v2'].map(
    (model, index) => ({
      definition: 'bailian',
      scope: 'bailian.audio',
      baseUrl: 'https://dashscope.aliyuncs.com/api/v1',
      adapter: 'bailian.speech-synthesizer' as const,
      model,
      reopen: index === 0,
    }),
  ),
  ...['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-pro-preview-tts'].map((model, index) => ({
    definition: 'google',
    scope: 'google.audio',
    baseUrl: 'https://generativelanguage.googleapis.com',
    adapter: 'google.tts' as const,
    model,
    reopen: index === 0,
  })),
  {
    definition: 'google',
    scope: 'google.audio',
    baseUrl: 'https://generativelanguage.googleapis.com',
    adapter: 'google.lyria',
    model: 'lyria-3-clip-preview',
    reopen: true,
  },
  ...['MiniMax/speech-2.8-turbo', 'MiniMax/speech-02-hd', 'MiniMax/speech-02-turbo'].map((model, index) => ({
    definition: 'bailian',
    scope: 'bailian.hosted-speech',
    baseUrl: 'https://dashscope.aliyuncs.com',
    adapter: 'bailian.minimax-speech' as const,
    model,
    reopen: index === 0,
  })),

]
const text = 'A calm, clear original synthetic tone.'
const lyrics = '[Verse]\nA quiet wave returns to shore'
const key = 'exact-audio-synthetic-key'
const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
const mp3 = execFileSync(
  ffmpeg,
  [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=24000:duration=1',
    '-c:a',
    'libmp3lame',
    '-b:a',
    '128k',
    '-f',
    'mp3',
    'pipe:1',
  ],
  { maxBuffer: 1024 * 1024, windowsHide: true },
)
const wav = (() => {
  const rate = 24_000
  const bytes = Buffer.alloc(44 + rate * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(rate * 2, 40)
  for (let sample = 0; sample < rate; sample++)
    bytes.writeInt16LE(Math.round(Math.sin((sample * 2 * Math.PI * 440) / rate) * 4000), 44 + sample * 2)
  return bytes
})()

/** Closed synthetic HTTP transport: no global fetch, DNS, account, upload, clone or billable request. */
const strictTransport = (target: Target) => {
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = []
  const voiceId = target.model + '-existing-fixture-voice'
  const music = audioIntentForAdapter(target.adapter) === 'music'
  const bytes = music ? mp3 : wav
  const resultUrl = 'https://fixture.oss-cn-beijing.aliyuncs.com/exact-result.' + (music ? 'mp3' : 'wav')
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
  const fetchImpl: ProviderFetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Record<string, unknown>)
    calls.push({ method, url: url.toString(), ...(body ? { body } : {}) })
    if (url.toString() === resultUrl) {
      expect(method).toBe('GET')
      expect([...headers]).toEqual([])
      expect(body).toBeUndefined()
      return new Response(bytes, { headers: { 'content-type': music ? 'audio/mpeg' : 'audio/wav' } })
    }
    expect(url.origin).toBe(new URL(target.baseUrl).origin)
    if (!(target.adapter === 'bailian.speech-synthesizer' && url.pathname === '/api/v1/models'))
      expect(url.search).toBe('')
    expect(headers.get(target.adapter.startsWith('google.') ? 'x-goog-api-key' : 'authorization')).toBe(
      target.adapter.startsWith('google.') ? key : 'Bearer ' + key,
    )
    expect(headers.has(target.adapter.startsWith('google.') ? 'authorization' : 'x-goog-api-key')).toBe(false)
    if (target.adapter === 'bailian.speech-synthesizer' && url.pathname === '/api/v1/models') {
      expect(method).toBe('GET')
      expect(body).toBeUndefined()
      expect(url.search).toBe('?page_no=1&page_size=100')
      return json({ output: { models: [{ model: target.model }], total: 1, page_no: 1, page_size: 100 } })
    }

    if (
      target.adapter === 'bailian.speech-synthesizer' &&
      url.pathname === '/api/v1/services/audio/tts/customization'
    ) {
      expect(method).toBe('POST')
      expect(body).toEqual({
        model: 'voice-enrollment',
        input: { action: 'list_voice', page_index: 0, page_size: 100 },
      })
      return json({
        output: {
          voice_list: [
            { voice_id: voiceId, status: 'OK' },
            { voice_id: 'different-model-existing-fixture-voice', status: 'OK' },
          ],
        },
      })
    }

    expect(method).toBe('POST')
    if (target.adapter === 'minimax.speech') {
      expect(url.pathname).toBe('/v1/t2a_v2')
      expect(body).toEqual({
        model: target.model,
        text,
        stream: false,
        output_format: 'hex',
        voice_setting: { voice_id: 'male-qn-qingse', speed: 1, vol: 1, pitch: 0 },
        audio_setting: { sample_rate: 32000, format: 'wav', channel: 1 },
      })
      return json({
        base_resp: { status_code: 0 },
        data: { status: 2, audio: wav.toString('hex') },
        extra_info: { audio_length: 1000 },
      })
    }
    if (target.adapter === 'bailian.minimax-speech') {
      expect(url.pathname).toBe('/api/v1/services/aigc/multimodal-generation/generation')
      expect(body).toEqual({
        model: target.model,
        input: {
          text,
          output_format: 'hex',
          voice_setting: { voice_id: 'male-qn-qingse', speed: 1, vol: 1, pitch: 0 },
          audio_setting: { format: 'wav', sample_rate: 32000, channel: 1 },
        },
      })
      return json({
        output: { base_resp: { status_code: 0 }, data: { status: 2, audio: wav.toString('hex') } },
        request_id: 'exact-hosted-response',
      })
    }
    if (target.adapter === 'bailian.speech-synthesizer') {
      expect(url.pathname).toBe('/api/v1/services/audio/tts/SpeechSynthesizer')
      expect(body).toEqual({ model: target.model, input: { text, voice: voiceId, format: 'wav' } })
      return json({ output: { finish_reason: 'stop', audio: { url: resultUrl, duration: 1 } } })
    }
    if (target.adapter === 'google.tts') {
      expect(url.pathname).toBe('/v1beta/interactions')
      const modern = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'].includes(target.model)
      expect(body).toEqual({
        model: target.model,
        store: false,
        input: modern ? [{ type: 'user_input', content: [{ type: 'text', text }] }] : text,
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: 'Kore' }] },
      })
      return json({
        steps: [
          {
            type: 'model_output',
            content: [
              {
                type: 'audio',
                mime_type: modern ? 'audio/wav' : 'audio/l16;rate=24000',
                data: (modern ? wav : wav.subarray(44)).toString('base64'),
              },
            ],
          },
        ],
      })
    }
    if (target.adapter === 'google.lyria') {
      expect(url.pathname).toBe('/v1beta/interactions')
      expect(body).toEqual({ model: target.model, store: false, input: [{ type: 'text', text }] })
      return json({
        steps: [
          { type: 'model_output', content: [{ type: 'audio', mime_type: 'audio/mpeg', data: mp3.toString('base64') }] },
        ],
      })
    }
    throw new Error('Unexpected audio fixture request')
  }
  return { fetchImpl, calls, bytes, voiceId }
}

describe('exact positive audio public admission and managed execution', () => {
  it('pins the missing positive set without treating a retired prefix as a whole family', () => {
    expect(targets).toHaveLength(18)
    expect(new Set(targets.map((target) => target.adapter + ':' + target.model)).size).toBe(18)
    for (const target of targets) {
      expect(isActiveAudioModel(target.adapter, target.model)).toBe(true)
      expect(isOfficialModelRetired(target.definition, target.model)).toBe(false)
    }
    for (const model of ['cosyvoice-v1', 'cosyvoice-v3', 'cosyvoice-clone-v1']) {
      expect(isOfficialModelRetired('bailian', model)).toBe(true)
      expect(targets.some((target) => target.model === model)).toBe(false)
    }
  })

  it.each(targets)(
    '$adapter / $model selects publicly, executes its exact wire contract and saves decodable audio',
    async (target) => {
      const root = join(process.cwd(), '../../tmp')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'exact-audio-public-'))
      const transport = strictTransport(target)
      let fixture = await createExactAudioExecutionFixture(directory, transport.fetchImpl)
      try {
        const { registryFingerprint } = await fixture.installations.listProviderDefinitions()
        const installation = await fixture.installations.upsertProviderInstallation({
          registryFingerprint,
          providerDefinitionId: target.definition,
          connectionKind: target.definition === 'third-party-compatible' ? 'custom' : 'official',
          connectionScope: target.scope,
          url: target.baseUrl,
          apiKey: key,
        })
        const preview = await fixture.installations.previewProviderModels({ providerInstallationId: installation.id })
        expect(await fixture.installations.listManagedModels()).toHaveLength(0)
        const candidate = preview.items.find(
          (item) => item.upstreamModel === target.model && item.mediaKind === 'audio',
        )
        if (!candidate) throw new Error(target.model + ' public preview missing')
        expect(candidate).toMatchObject({ supportState: 'supported', alreadyAdded: false })
        const added = await fixture.installations.addSelectedProviderModels({
          registryFingerprint,
          providerInstallationId: installation.id,
          previewToken: preview.previewToken,
          selectedModelIds: [candidate.id],
        })
        expect(added.addedCount).toBe(1)
        const selected = added.models[0]
        if (!selected) throw new Error(target.model + ' selected model missing')
        await fixture.installations.setDefaultManagedModel({
          registryFingerprint,
          mediaKind: 'audio',
          modelConfigId: selected.id,
        })
        expect(
          transport.calls.every(
            (call) => call.method === 'GET' && ['/v1/models', '/api/v1/models'].includes(new URL(call.url).pathname),
          ),
        ).toBe(true)
        const binding = await fixture.resolveBinding(selected.id)
        expect(binding).toMatchObject({
          adapterId: target.adapter,
          upstreamModel: target.model,
          providerDefinitionId: target.definition,
        })
        const model = audioAdapterModelFromRuntimeBinding(binding)
        const values =
          target.adapter === 'bailian.speech-synthesizer'
            ? { format: 'wav', voiceId: transport.voiceId }
            : { format: audioIntentForAdapter(target.adapter) === 'music' ? 'mp3' : 'wav' }
        if (target.adapter === 'bailian.speech-synthesizer') {
          const synced = await fixture.voices.sync(selected.id)
          expect(synced).toHaveLength(1)
          expect(synced[0]).toMatchObject({ voiceId: transport.voiceId, state: 'ready', enabled: true, kind: 'cloned' })
        }
        expect((await fixture.chat.configuration()).models).toContainEqual(
          expect.objectContaining({ id: selected.id, upstreamModel: target.model, mode: audioIntentForAdapter(target.adapter) }),
        )
        const parameterState = createAudioParameterSchemaRegistry().validateForModel(
          {
            schemaId: model.capabilities.parameterSchemaId,
            values,
          },
          model,
        )
        expect((await fixture.chat.configuration()).models.map((item) => item.id)).toContain(selected.id)
        const workflow: WorkflowDocument = {
          ...createPrimaryWorkflow('exact-audio-project', '2026-10-16T00:00:00.000Z'),
          revision: 1,
          nodes: [
            {
              id: 'exact-audio-node',
              type: 'audio_generation',
              position: { x: 0, y: 0 },
              data: {
                label: target.model,
                prompt: text,
                audioIntent: audioIntentForAdapter(target.adapter),
                providerId: binding.providerProfileId,
                modelConfigId: selected.id,
                model: target.model,
                parameterState,
                ...(audioIntentForAdapter(target.adapter) === 'music'
                  ? {
                      audioContent: {
                        lyrics: '',
                        instrumental: false,
                        musicInputMode: 'description',
                      },
                    }
                  : {}),
              },
            },
          ],
          edges: [],
        }
        await writeFile(join(directory, 'workflow.json'), JSON.stringify(workflow))
        const run = await fixture.application.start({
          commandId: 'exact-audio-start',
          workflowId: workflow.id,
          nodeId: 'exact-audio-node',
          expectedWorkflowRevision: 1,
        })
        await fixture.host.waitForRun(run.id)
        const completed = await fixture.host.queries.requireRun(run.id)
        expect(completed.status, JSON.stringify(completed.error)).toBe('succeeded')
        expect(completed.inputSnapshot).toMatchObject({
          upstreamModel: target.model,
          adapterId: target.adapter,
          modelConfigId: selected.id,
        })
        const view = await fixture.runtime.getNodeView(workflow.id, 'exact-audio-node')
        expect(view.artifacts).toHaveLength(1)
        expect(view.activeArtifact).toMatchObject({
          mediaKind: 'audio',
          availability: 'available',
          locator: { kind: 'controlled_local' },
        })
        const activeArtifact = view.activeArtifact
        if (!activeArtifact) throw new Error(target.model + ' active artifact missing')
        const artifact = await fixture.artifacts.get(activeArtifact.id)
        if (!artifact) throw new Error(target.model + ' managed original missing')
        const saved = await readFile(artifact.filePath)
        expect(saved).toEqual(transport.bytes)
        expect(activeArtifact.metadata.sha256).toBe(createHash('sha256').update(saved).digest('hex'))
        const decoded = execFileSync(
          ffmpeg,
          [
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            artifact.filePath,
            '-ac',
            '1',
            '-ar',
            '24000',
            '-f',
            's16le',
            'pipe:1',
          ],
          { maxBuffer: 1024 * 1024, windowsHide: true },
        )
        expect(decoded.length).toBeGreaterThanOrEqual(48_000)
        const synthesis = transport.calls.filter((call) => call.method === 'POST' && call.body?.model === target.model)
        expect(synthesis).toHaveLength(1)
        expect(JSON.stringify(completed)).not.toContain(key)
        expect(JSON.stringify(view)).not.toContain('https://fixture.')

        if (target.reopen) {
          const callCount = transport.calls.length
          const defaults = (await fixture.configuration.listRuntimeCatalog()).defaults
          await fixture.close()
          fixture = await createExactAudioExecutionFixture(directory, transport.fetchImpl)
          await fixture.host.recoverOnStartup()
          expect((await fixture.configuration.listRuntimeCatalog()).defaults).toEqual(defaults)
          expect(await fixture.resolveBinding(selected.id)).toMatchObject({
            modelConfigId: selected.id,
            providerConnectionId: binding.providerConnectionId,
            adapterId: target.adapter,
            upstreamModel: target.model,
          })
          const restored = await fixture.runtime.getNodeView(workflow.id, 'exact-audio-node')
          expect(restored.activeArtifact?.id).toBe(view.activeArtifact?.id)
          expect((await fixture.host.queries.requireRun(run.id)).inputSnapshot).toEqual(completed.inputSnapshot)
          const reopenedArtifact = await fixture.artifacts.resolve(artifact.id)
          if (!reopenedArtifact) throw new Error(target.model + ' reopened managed original missing')
          expect(await readFile(reopenedArtifact.filePath)).toEqual(saved)
          expect((await fixture.chat.configuration()).models).toContainEqual(
            expect.objectContaining({ id: selected.id, upstreamModel: target.model }),
          )
          if (target.adapter === 'bailian.speech-synthesizer') {
            expect(await fixture.voices.list(selected.id)).toContainEqual(
              expect.objectContaining({ voiceId: transport.voiceId, state: 'ready' }),
            )
          }
          expect(transport.calls).toHaveLength(callCount)
        }
        await writeFile(join(directory, 'execution-evidence.json'), JSON.stringify({
          adapter: target.adapter, upstreamModel: target.model, runId: run.id,
          modelConfigId: selected.id, artifactId: artifact.id,
          bytes: saved.length, sha256: createHash('sha256').update(saved).digest('hex'),
          decodedPcmBytes: decoded.length, decodedSampleRate: 24000,
          persistedRestartVerified: target.reopen,
          transport: transport.calls.map((call) => ({ method: call.method, pathname: new URL(call.url).pathname })),
          liveProvider: false,
        }, null, 2))
      } finally {
        await fixture.close()
      }
    },
    30_000,
  )
})
