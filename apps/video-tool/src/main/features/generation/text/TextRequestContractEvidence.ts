import { createHash } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import type { ProviderHttpRequest } from '@hoodmagic/video-core'
import type { OpenAiLlmProtocol } from '../../../media/openAiLlm'
import type { TextRuntimeAdapterId } from './TextRequestMapper'

const evidenceChannel = channel('hoodmagic:text-request-contract')
const bodyFieldNames = new Set([
  'model', 'messages', 'input', 'max_tokens', 'max_completion_tokens', 'max_output_tokens',
  'stream', 'store', 'temperature', 'conversation', 'stream_options', 'enable_thinking',
])
const partTypes = ['text', 'input_text', 'image_url', 'input_image', 'video_url', 'input_video', 'input_audio', 'audio_url', 'input_file', 'unknown_part'] as const
type PartType = (typeof partTypes)[number]
type PartSummary = { type: PartType; count: number; textCharacters: number; textBytes: number; inlineMediaBytes: number; externalReferences: number; serializedBytes: number }
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const safeId = (value: unknown): string | null => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(value) && !value.includes('://') ? value : null
const safeFinite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null

/** Optional in-process instrumentation of the final serialized request, never the prompt or media itself. */
export const publishTextRequestContract = (
  request: ProviderHttpRequest,
  adapterId: TextRuntimeAdapterId,
  protocol: OpenAiLlmProtocol,
): void => {
  if (!evidenceChannel.hasSubscribers || typeof request.body !== 'string') return
  const body: unknown = JSON.parse(request.body)
  if (!isRecord(body)) return
  const summaries = new Map<PartType, PartSummary>()
  const orderedInputParts: Readonly<{ index: number; type: PartType; mimeType?: string; bytes?: number; sha256?: string }>[] = []
  const recordPart = (value: unknown) => {
    const part = typeof value === 'string' ? { type: 'text', text: value } : isRecord(value) ? value : {}
    const type = typeof part.type === 'string' && (partTypes as readonly string[]).includes(part.type) ? part.type as PartType : 'unknown_part'
    const summary = summaries.get(type) ?? { type, count: 0, textCharacters: 0, textBytes: 0, inlineMediaBytes: 0, externalReferences: 0, serializedBytes: 0 }
    summary.count += 1
    summary.serializedBytes += Buffer.byteLength(JSON.stringify(value), 'utf8')
    if ((type === 'text' || type === 'input_text') && typeof part.text === 'string') {
      summary.textCharacters += part.text.length
      summary.textBytes += Buffer.byteLength(part.text, 'utf8')
    }
    const media = type === 'image_url' || type === 'input_image' ? part.image_url
      : type === 'video_url' || type === 'input_video' ? part.video_url
      : type === 'audio_url' ? part.audio_url : type === 'input_file' ? part.file_data ?? part.file_url
      : type === 'input_audio' && isRecord(part.input_audio) ? part.input_audio.data : undefined
    const source = typeof media === 'string' ? media : isRecord(media) && typeof media.url === 'string' ? media.url : undefined
    if (source !== undefined) {
      if (source.startsWith('data:')) {
        const comma = source.indexOf(',')
        if (comma >= 0 && source.slice(0, comma).endsWith(';base64')) summary.inlineMediaBytes += Buffer.byteLength(source.slice(comma + 1), 'base64')
      } else if (type === 'input_audio' && isRecord(part.input_audio)) summary.inlineMediaBytes += Buffer.byteLength(source, 'base64')
      else summary.externalReferences += 1
    }
    const inline = source?.match(/^data:([A-Za-z0-9.+/-]+);base64,(.*)$/su)
    const payload = inline ? Buffer.from(inline[2]!, 'base64')
      : (type === 'text' || type === 'input_text') && typeof part.text === 'string' ? Buffer.from(part.text, 'utf8') : undefined
    orderedInputParts.push(Object.freeze({ index: orderedInputParts.length, type,
      ...(inline ? { mimeType: inline[1]! } : {}),
      ...(payload ? { bytes: payload.length, sha256: createHash('sha256').update(payload).digest('hex') } : {}),
    }))
    summaries.set(type, summary)
  }
  const messages = Array.isArray(body.input) ? body.input : Array.isArray(body.messages) ? body.messages : []
  for (const message of messages) {
    if (!isRecord(message)) continue
    if (Array.isArray(message.content)) for (const part of message.content) recordPart(part)
    else if (typeof message.content === 'string') recordPart(message.content)
  }
  if (typeof body.input === 'string') recordPart(body.input)
  const tokenParameter = ['max_output_tokens', 'max_completion_tokens', 'max_tokens'].find(field => Object.hasOwn(body, field)) ?? null
  const pathname = request.url.pathname
  const path = /^\/(?:(?:v1|api|v3)\/)*(?:responses|chat\/completions)$/u.test(pathname) ? pathname : 'custom_path'
  evidenceChannel.publish(Object.freeze({
    schemaVersion: 1,
    correlationId: safeId(request.correlationId), adapterId, protocol, model: safeId(body.model),
    originHash: createHash('sha256').update(request.url.origin).digest('hex').slice(0, 16),
    path,
    bodyKeys: Object.freeze(Object.keys(body).map(field => bodyFieldNames.has(field) ? field : 'unknown_field').sort()),
    stream: typeof body.stream === 'boolean' ? body.stream : null,
    store: typeof body.store === 'boolean' ? body.store : null,
    tokenParameter,
    tokenValue: tokenParameter ? safeFinite(body[tokenParameter]) : null,
    temperature: safeFinite(body.temperature),
    inputParts: Object.freeze([...summaries.values()].sort((left, right) => left.type.localeCompare(right.type)).map(value => Object.freeze(value))),
    orderedInputParts: Object.freeze(orderedInputParts),
    serializedBytes: Buffer.byteLength(request.body, 'utf8'),
  }))
}

const timingChannel = channel('hoodmagic:text-stage-timing')
export function publishTextStageTiming(runId: string, stage: 'preparation' | 'headers' | 'first_event' | 'first_text' | 'terminal' | 'persist' | 'artifact_save' | 'target_adoption', elapsedMs: number): void {
  if (!timingChannel.hasSubscribers || !safeId(runId) || !Number.isFinite(elapsedMs) || elapsedMs < 0) return
  timingChannel.publish(Object.freeze({ schemaVersion: 1, runId, stage, elapsedMs: Math.round(elapsedMs) }))
}
