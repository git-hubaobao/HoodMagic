import { createHash } from 'node:crypto'
import { mkdir, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { canonicalJson } from '@hoodmagic/generation-core'
import type { WorkflowTextAudioAttachment } from '@hoodmagic/video-core'
import { atomicWriteJson, serializeJsonPathOperation } from '../../../persistence/atomicJson'
import type { TextProviderGateway } from './TextProviderGateway'
import type { PreparedTextGenerationRequest, TextRuntimeBindingSnapshot } from './TextRequestMapper'

export type AudioTranscriptionReceipt = Readonly<{
  schema: 1; id: string; inputId: string; modelConfigId: string; bindingIdentity: string
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  text?: string; requestId?: string; failureCode?: string
}>

/** Main-owned speech dependency. Successful receipts survive retry and restart. */
export class AudioTranscriptionDependencyService {
  private readonly directory: string
  private readonly pendingSaves = new Map<string, AudioTranscriptionReceipt>()
  constructor(dataDirectory: string, private readonly gateway: TextProviderGateway,
    private readonly writeReceipt: typeof atomicWriteJson = atomicWriteJson) {
    this.directory = join(dataDirectory, 'generation-v2', 'audio-transcription-dependencies')
  }

  async resolve(attachment: WorkflowTextAudioAttachment, bytes: Uint8Array, request: PreparedTextGenerationRequest, signal: AbortSignal): Promise<AudioTranscriptionReceipt> {
    const dependency = request.transcriptionDependencies?.find(d => d.inputId === attachment.inputId)
    const binding = dependency?.runtimeBinding
    if (!binding || attachment.processing.mode !== 'transcription-required' || binding.modelConfigId !== attachment.processing.transcriptionModelConfigId || !binding.executionScope) throw Object.assign(new Error('The transcription dependency has no frozen service binding.'), { code: 'text_transcription_binding_missing' })
    if (bytes.byteLength !== attachment.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== attachment.contentHash) throw Object.assign(new Error('The transcription original no longer matches the accepted audio.'), { code: 'text_material_identity_mismatch' })
    const bindingIdentity = createHash('sha256').update(canonicalJson(binding)).digest('hex')
    const id = createHash('sha256').update(canonicalJson({ version: 1, inputId: attachment.inputId, bindingIdentity, maxTokens: dependency!.maxTokens, language: 'auto', mode: 'speech-only' })).digest('hex')
    const path = join(this.directory, `${id}.json`)
    return serializeJsonPathOperation(path, async () => {
      signal.throwIfAborted()
      await mkdir(this.directory, { recursive: true })
      let saved: AudioTranscriptionReceipt | undefined
      try {
        const stat = await lstat(path)
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw new Error('Unsafe transcription receipt.')
        saved = JSON.parse(await readFile(path, 'utf8')) as AudioTranscriptionReceipt
        if (saved.schema !== 1 || saved.id !== id || saved.inputId !== attachment.inputId || saved.bindingIdentity !== bindingIdentity || saved.modelConfigId !== binding.modelConfigId || !['running', 'succeeded', 'failed', 'cancelled', 'unknown'].includes(saved.status)) throw new Error('Transcription receipt identity mismatch.')
      } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error }
      if (saved?.status === 'succeeded') {
        if (typeof saved.text !== 'string' || !saved.text.trim() || saved.text.length > 300000) throw new Error('Transcription receipt text is invalid.')
        return saved
      }
      const pendingSave = this.pendingSaves.get(id)
      if (pendingSave) { await this.writeReceipt(path, pendingSave); this.pendingSaves.delete(id); return pendingSave }
      if (saved?.failureCode === 'text_transcription_no_speech') throw Object.assign(new Error('No spoken words were found in this original.'), { code: 'text_transcription_no_speech' })
      // A process crash or ambiguous HTTP outcome must never trigger another paid call automatically.
      if (saved?.status === 'running' || saved?.status === 'unknown') throw Object.assign(new Error('暂未确认转写结果，请核对原转写任务 / Transcription outcome is unknown; check the original dependency before retrying.'), { code: 'text_transcription_outcome_unknown' })
      const receipt: AudioTranscriptionReceipt = { schema: 1, id, inputId: attachment.inputId, modelConfigId: binding.modelConfigId, bindingIdentity, status: 'running' }
      await this.writeReceipt(path, receipt)
      let providerCompleted = false
      try {
        signal.throwIfAborted()
        const output = await this.gateway.generate(this.transcriptionRequest(id, attachment, bytes, binding, dependency!.maxTokens), signal)
        providerCompleted = true
        const text = output.text.trim()
        if (!text || text === '[NO_SPEECH]' || text.length > 300000) throw Object.assign(new Error('音频没有可用讲话转写；请使用原生音频理解分析声音 / No usable speech transcript; use native audio understanding for sound analysis.'), { code: 'text_transcription_no_speech' })
        const completed: AudioTranscriptionReceipt = { ...receipt, status: 'succeeded', text,
          ...(output.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(output.requestId) ? { requestId: output.requestId } : {}) }
        // Bound transient memory. Evicted entries remain durably running, so a
        // later retry still cannot submit another supplier request.
        if (this.pendingSaves.size >= 64) this.pendingSaves.delete(this.pendingSaves.keys().next().value!)
        this.pendingSaves.set(id, completed)
        await this.writeReceipt(path, completed)
        this.pendingSaves.delete(id)
        // Cancellation stops the dependent generation, but a completed paid
        // transcript is still durable and reusable on an explicit retry.
        signal.throwIfAborted()
        return completed
      } catch (error) {
        const candidate = error as { code?: unknown; textExecutionOutcome?: unknown }
        const failureCode = typeof candidate.code === 'string' && /^[a-z0-9_]{1,80}$/u.test(candidate.code) ? candidate.code : 'text_transcription_failed'
        // If response persistence failed, the durable running receipt blocks a second supplier request.
        // A cancelled request after provider completion is equally ambiguous until its output is saved.
        if (!providerCompleted || failureCode === 'text_transcription_no_speech') await this.writeReceipt(path, { ...receipt, status: candidate.textExecutionOutcome === 'unknown' ? 'unknown' : signal.aborted ? 'cancelled' : 'failed', failureCode })
        throw error
      }
    })
  }

  private transcriptionRequest(id: string, attachment: WorkflowTextAudioAttachment, bytes: Uint8Array, binding: TextRuntimeBindingSnapshot, maxTokens: number): PreparedTextGenerationRequest {
    return { runId: `transcription:${id}`, providerId: binding.providerProfileId, model: binding.upstreamModel,
      runtimeBinding: binding, messages: [{ role: 'user', content: 'Transcribe only the spoken words from this audio, preserving the original language. Return only the transcript. Do not analyze music, timbre, emotion or environmental sounds. If there is no speech, return exactly [NO_SPEECH].' }],
      nativeMedia: [{ kind: 'audio', mimeType: attachment.mimeType, bytes, contentHash: attachment.contentHash, ...(attachment.durationSeconds === undefined ? {} : { durationSeconds: attachment.durationSeconds }) }],
      maxTokens, effectiveConfiguration: { purpose: 'speech-only-transcription', dependencyId: id } }
  }
}
