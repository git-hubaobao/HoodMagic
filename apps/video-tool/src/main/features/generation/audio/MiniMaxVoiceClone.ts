import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { parseBuffer } from 'music-metadata'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'

export const readVoiceCloneSource = async (
  filePath: string,
  limits: Readonly<{ minSeconds?: number; maxSeconds?: number; maxBytes?: number }> = {},
): Promise<Readonly<{ bytes: Uint8Array; extension: string; mimeType: string }>> => {
  const extension = extname(filePath).toLowerCase()
  const mimeType = ({ '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' } as Record<string, string>)[
    extension
  ]
  if (!mimeType) throw new Error('Voice cloning requires MP3, WAV or M4A.')
  const bytes = await readBoundedRegularFile(filePath, limits.maxBytes ?? 20 * 1024 * 1024)
  const metadata = await parseBuffer(bytes, mimeType, { duration: true, skipCovers: true })
  if (
    !metadata.format.duration ||
    metadata.format.duration < (limits.minSeconds ?? 10) ||
    metadata.format.duration > (limits.maxSeconds ?? 300) ||
    !metadata.format.codec
  ) {
    throw new Error('Voice source must contain between 10 seconds and 5 minutes of audio.')
  }
  return { bytes, extension, mimeType }
}

export const createMiniMaxVoiceClone = async (
  options: Readonly<{
    httpClient: ProviderHttpClient
    binding: MainOnlyResolvedProviderRuntimeBinding
    voiceId: string
    source: Awaited<ReturnType<typeof readVoiceCloneSource>>
    onCreationSubmitted(): Promise<void>
  }>,
): Promise<void> => {
  const { binding, source } = options
  const relay = binding.endpointSchemaId === 'endpoint.openai-compatible.v1'
  const base = binding.endpointConfig.baseUrl
  const apiKey = binding.credentials.apiKey
  if (
    !['minimax.speech', 'minimax.speech-async'].includes(binding.adapterId) ||
    typeof base !== 'string' ||
    typeof apiKey !== 'string' ||
    !apiKey.trim()
  )
    throw new Error('Voice cloning configuration is invalid.')
  const endpoint = new URL(base)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error('Voice cloning endpoint is invalid.')
  const path = endpoint.pathname.replace(/\/+$/u, '').replace(/\/(?:v1|v1beta|api\/v3)$/u, '')
  const routePrefix = `${path}/v1${relay ? '/tts' : ''}`
  const boundary = `hoodmagic-voice-${randomUUID()}`
  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nvoice_clone\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice-source${source.extension}"\r\nContent-Type: ${source.mimeType}\r\n\r\n`,
  )
  const body = Buffer.concat([prefix, source.bytes, Buffer.from(`\r\n--${boundary}--\r\n`)])
  const decode = (response: Awaited<ReturnType<ProviderHttpClient['request']>>): Record<string, unknown> => {
    if (response.status !== 200)
      throw Object.assign(new Error('Voice cloning was rejected.'), { definitiveRejection: true })
    const parsed: unknown = JSON.parse(new TextDecoder().decode(response.body))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Voice cloning response is invalid.')
    const document = parsed as Record<string, unknown>
    const status = document.base_resp as { status_code?: unknown } | undefined
    if (document.error || (status ? status.status_code !== 0 : !relay))
      throw Object.assign(new Error('Voice cloning was rejected.'), { definitiveRejection: true })
    return document
  }
  endpoint.pathname = `${routePrefix}/files/upload`
  const uploaded = decode(
    await options.httpClient.request({
      method: 'POST',
      url: endpoint,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body,
      timeoutMs: 120000,
      correlationId: randomUUID(),
      expectedContent: 'json',
      maxResponseBytes: 1024 * 1024,
    }),
  )
  const fileId = (uploaded.file as { file_id?: unknown } | undefined)?.file_id
  if (!Number.isSafeInteger(fileId) || (fileId as number) < 1) throw new Error('Voice upload identity is invalid.')
  endpoint.pathname = `${routePrefix}/voice_clone`
  await options.onCreationSubmitted()
  const result = decode(
    await options.httpClient.request({
      method: 'POST',
      url: endpoint,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: fileId, voice_id: options.voiceId }),
      timeoutMs: 120000,
      correlationId: randomUUID(),
      expectedContent: 'json',
      maxResponseBytes: 1024 * 1024,
    }),
  )
  if (result.input_sensitive === true)
    throw Object.assign(new Error('Voice source was rejected.'), { definitiveRejection: true })
  if (relay && typeof result.demo_audio !== 'string' && !result.base_resp)
    throw new Error('Voice cloning acceptance is unknown.')
}

