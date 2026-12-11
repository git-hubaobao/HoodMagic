import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowTextAudioAttachment } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { atomicWriteJson } from '../../../persistence/atomicJson'
import { AudioTranscriptionDependencyService } from './AudioTranscriptionDependencyService'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import type { PreparedTextGenerationRequest, TextRuntimeBindingSnapshot } from './TextRequestMapper'

const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
const hash = createHash('sha256').update(bytes).digest('hex')
const attachment: WorkflowTextAudioAttachment = { kind: 'audio', inputId: hash, contentHash: hash, contentIdentity: `sha256:${hash}`, name: 'voice.wav', mimeType: 'audio/wav', sizeBytes: bytes.length, durationSeconds: 2,
  processing: { mode: 'transcription-required', transcriptionModelConfigId: 'gemini-transcriber' } }
const binding: TextRuntimeBindingSnapshot = { modelConfigId: 'gemini-transcriber', providerProfileId: 'google-profile', providerConnectionId: 'google-connection', adapterId: 'google.gemini-text', contractVersion: 1, upstreamModel: 'gemini-3.1-pro-preview',
  executionScope: { version: 1, protocol: 'gemini-generate-content', tokenParameter: 'max_tokens', endpointRevision: 'a'.repeat(64), accountRevision: 'b'.repeat(64), evidenceScope: 'c'.repeat(64) } }
const request: PreparedTextGenerationRequest = { runId: 'target-run', providerId: 'gpt-profile', model: 'gpt-6.1-sol', messages: [{ role: 'user', content: 'Summarize the spoken words.' }], attachments: [attachment], maxTokens: 4096, effectiveConfiguration: {}, transcriptionDependencies: [{ inputId: hash, runtimeBinding: binding, maxTokens: 4096 }] }
const roots: string[] = []
async function root() { const base = join(process.cwd(), '../../tmp/text-audio-dependencies'); await mkdir(base, { recursive: true }); const path = await mkdtemp(join(base, 'fixture-')); roots.push(path); return path }
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))) })

describe('explicit audio transcription dependencies', () => {
  it('sends exact original bytes to the selected service and reuses one durable receipt after retry and restart', async () => {
    const path = await root()
    const generate = vi.fn(async (sent: PreparedTextGenerationRequest) => {
      expect(sent.runtimeBinding).toEqual(binding)
      expect(sent.nativeMedia?.[0]?.bytes).toEqual(bytes)
      expect(sent.nativeMedia?.[0]?.contentHash).toBe(hash)
      return { text: 'spoken fixture words', model: binding.upstreamModel, warnings: [], requestId: 'speech-request' }
    })
    const service = new AudioTranscriptionDependencyService(path, { generate })
    const receipt = await service.resolve(attachment, bytes, request, new AbortController().signal)
    expect(await service.resolve(attachment, bytes, request, new AbortController().signal)).toEqual(receipt)
    expect(await new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, new AbortController().signal)).toEqual(receipt)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(receipt).toMatchObject({ inputId: hash, modelConfigId: binding.modelConfigId, status: 'succeeded', requestId: 'speech-request' })
  })

  it('retains a completed transcript and retries saving without another supplier request', async () => {
    const path = await root(), generate = vi.fn(async () => ({ text: 'saved later', model: binding.upstreamModel, warnings: [] }))
    let failSave = true
    const service = new AudioTranscriptionDependencyService(path, { generate }, async (file, value) => {
      if ((value as { status?: string }).status === 'succeeded' && failSave) { failSave = false; throw new Error('fixture disk unavailable') }
      await atomicWriteJson(file, value)
    })
    await expect(service.resolve(attachment, bytes, request, new AbortController().signal)).rejects.toThrow('fixture disk unavailable')
    expect(await service.resolve(attachment, bytes, request, new AbortController().signal)).toMatchObject({ text: 'saved later', status: 'succeeded' })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('does not automatically repeat a dependency with unknown remote outcome', async () => {
    const path = await root(), generate = vi.fn(async () => { throw Object.assign(new Error('fixture transport ended'), { code: 'network', textExecutionOutcome: 'unknown' }) })
    await expect(new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, new AbortController().signal)).rejects.toThrow()
    await expect(new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, new AbortController().signal)).rejects.toMatchObject({ code: 'text_transcription_outcome_unknown' })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('does not turn an ambiguous submitted cancellation into permission to resubmit', async () => {
    const path = await root(), controller = new AbortController()
    const generate = vi.fn(async () => { controller.abort(); throw Object.assign(new Error('cancelled after dispatch'), { code: 'cancelled', textExecutionOutcome: 'unknown' }) })
    await expect(new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, controller.signal)).rejects.toThrow()
    await expect(new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, new AbortController().signal)).rejects.toMatchObject({ code: 'text_transcription_outcome_unknown' })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('saves a completed transcript before a late cancellation and reuses it without another supplier request', async () => {
    const path = await root(), controller = new AbortController()
    const generate = vi.fn(async () => { controller.abort(); return { text: 'completed before local cancellation', model: binding.upstreamModel, warnings: [] } })
    await expect(new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, controller.signal)).rejects.toThrow()
    expect(await new AudioTranscriptionDependencyService(path, { generate }).resolve(attachment, bytes, request, new AbortController().signal)).toMatchObject({ status: 'succeeded', text: 'completed before local cancellation' })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('rejects replaced bytes and absent service before making any request', async () => {
    const generate = vi.fn(), service = new AudioTranscriptionDependencyService(await root(), { generate })
    await expect(service.resolve(attachment, new Uint8Array([9]), request, new AbortController().signal)).rejects.toMatchObject({ code: 'text_material_identity_mismatch' })
    await expect(service.resolve(attachment, bytes, { ...request, transcriptionDependencies: [] }, new AbortController().signal)).rejects.toMatchObject({ code: 'text_transcription_binding_missing' })
    expect(generate).not.toHaveBeenCalled()
  })

  it('does not treat a no-speech result as sound understanding or request a second transcript', async () => {
    const generate = vi.fn(async () => ({ text: '[NO_SPEECH]', model: binding.upstreamModel, warnings: [] })), service = new AudioTranscriptionDependencyService(await root(), { generate })
    await expect(service.resolve(attachment, bytes, request, new AbortController().signal)).rejects.toMatchObject({ code: 'text_transcription_no_speech' })
    await expect(service.resolve(attachment, bytes, request, new AbortController().signal)).rejects.toMatchObject({ code: 'text_transcription_no_speech' })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('executes the transcript before the target model and persists separate receipt identity in the result', async () => {
    const path = await root(), order: string[] = []
    const transcribe = vi.fn(async (sent: PreparedTextGenerationRequest) => { order.push('transcribe'); expect(sent.nativeMedia?.[0]?.bytes).toEqual(bytes); return { text: 'first-stage transcript', model: binding.upstreamModel, warnings: [] } })
    const service = new AudioTranscriptionDependencyService(path, { generate: transcribe })
    const generate = vi.fn(async (sent: PreparedTextGenerationRequest) => { order.push('text'); expect(sent.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('first-stage transcript') })])); expect(sent.nativeMedia).toBeUndefined(); return { text: 'final answer', model: 'gpt-6.1-sol', warnings: [] } })
    const clock = { now: () => '2026-10-29T00:00:00.000Z' }, ids = { nextId: (scope: string) => `${scope}-fixture` }
    const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'command', workflowId: 'workflow', nodeId: 'original-node', mediaKind: 'text', submittedBy: 'user', expectedNodeRevision: 1,
      inputSnapshot: { prompt: 'Summarize speech', attachments: [attachment], transcriptionDependencies: request.transcriptionDependencies } as never,
      configurationSnapshot: { providerId: 'gpt-profile', model: 'gpt-6.1-sol', maxTokens: 4096 } }, 1, { clock, ids })
    const controller = new AbortController(), cancellation = { signal: controller.signal, get aborted() { return controller.signal.aborted }, throwIfAborted: () => controller.signal.throwIfAborted() }
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, { resolve: async (item, signal, accepted) => { if (item.kind !== 'audio' || !signal || !accepted) throw new Error('fixture context'); const receipt = await service.resolve(item, bytes, accepted, signal); return { kind: 'audio', method: 'transcription', text: receipt.text!, receipt } } })
    const context = { run, clock, ids, cancellation }, prepared = await executor.prepare(context)
    expect(await executor.submit(prepared, context)).toMatchObject({ disposition: 'completed', output: { text: 'final answer', metadata: { transcriptionReceipts: [expect.objectContaining({ inputId: hash, modelConfigId: binding.modelConfigId, status: 'succeeded' })] } } })
    expect(order).toEqual(['transcribe', 'text'])
    const receiptDirectory = join(path, 'generation-v2/audio-transcription-dependencies'), files = await readdir(receiptDirectory)
    expect(JSON.parse(await readFile(join(receiptDirectory, files[0]!), 'utf8')).status).toBe('succeeded')
  })
})
