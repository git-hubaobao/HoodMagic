import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { klingOfficialEndpoint, klingOfficialHeaders } from './klingOfficialTransport'

export type KlingElementReferenceType = 'image_refer' | 'video_refer'
export type KlingElementCreateInput = Readonly<{
  name: string; description: string; referenceType: KlingElementReferenceType
  images?: readonly string[]; videoUrl?: string; voiceId?: string
  tags?: readonly string[]; externalTaskId: string
}>
const fail = (): never => { throw new Error('Kling element resource contract is invalid.') }
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail()
export const klingElementId = (value: unknown): string => {
  const id = typeof value === 'string' ? value : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : ''
  if (!/^[1-9][0-9]{0,18}$/u.test(id) || BigInt(id) > 9223372036854775807n) return fail()
  return id
}
/** Tokenize outside JSON strings before parsing so remote int64 IDs never pass through a Number. */
export const parseKlingElementResponse = (text: string): Record<string, unknown> => {
  if (text.length > 2_097_152) return fail()
  let out = '', index = 0
  while (index < text.length) {
    const char = text[index]!
    if (char === '"') {
      const start = index++
      while (index < text.length) {
        if (text[index] === '\\') { index += 2; continue }
        if (text[index++] === '"') break
      }
      out += text.slice(start, index)
    } else if (char === '-' || /[0-9]/u.test(char)) {
      const token = text.slice(index).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/u)?.[0]
      if (!token) return fail()
      out += /^-?[0-9]{16,}$/u.test(token) ? JSON.stringify(token) : token
      index += token.length
    } else { out += char; index++ }
  }
  try { return record(JSON.parse(out)) } catch { return fail() }
}
/** element_id has an upstream JSON long contract, not a floating point number. */
export const stringifyKlingElementRequest = (body: Record<string, unknown>): string => {
  const encode = (value: unknown, key?: string, depth = 0): string => {
    if (depth > 16) return fail()
    if (key === 'element_id') return klingElementId(value)
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
    if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
    if (Array.isArray(value)) return '[' + value.map(item => encode(item, undefined, depth + 1)).join(',') + ']'
    if (value && typeof value === 'object') return '{' + Object.entries(value).filter(([,item]) => item !== undefined).map(([name,item]) => JSON.stringify(name) + ':' + encode(item,name,depth + 1)).join(',') + '}'
    return fail()
  }
  return encode(body)
}
const safeId = (id: string): string => /^[A-Za-z0-9_.:-]{1,256}$/u.test(id) ? id : fail()
export class KlingElementProvider {
  constructor(private readonly client: ProviderHttpClient) {}
  private async call(baseUrl: string, apiKey: string, path: string, body?: Record<string, unknown>, page?: { pageNum: number; pageSize: number }): Promise<Record<string, unknown>> {
    const url = klingOfficialEndpoint(baseUrl, path)
    if (page) {
      if (!Number.isSafeInteger(page.pageNum) || page.pageNum < 1 || page.pageNum > 1000 || !Number.isSafeInteger(page.pageSize) || page.pageSize < 1 || page.pageSize > 500) return fail()
      url.searchParams.set('pageNum', String(page.pageNum)); url.searchParams.set('pageSize', String(page.pageSize))
    }
    const response = await this.client.request({ method: body ? 'POST' : 'GET', url, headers: klingOfficialHeaders(apiKey), ...(body ? { body: JSON.stringify(body) } : {}),
      timeoutMs: 60_000, maxResponseBytes: 2_097_152, expectedContent: 'json', correlationId: 'kling-elements' })
    if (response.status < 200 || response.status >= 300) throw new Error('Kling element resource request failed.')
    const result = parseKlingElementResponse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))
    if (result.code !== 0) throw new Error('Kling element resource request was rejected.')
    return result
  }
  create(baseUrl: string, apiKey: string, input: KlingElementCreateInput): Promise<Record<string, unknown>> {
    if (!input.name.trim() || [...input.name].length > 20 || !input.description.trim() || [...input.description].length > 100 || input.tags?.some(tag => !/^o_10[1-8]$/u.test(tag)) || new Set(input.tags ?? []).size !== (input.tags?.length ?? 0)) return fail()
    safeId(input.externalTaskId)
    if (input.voiceId !== undefined) safeId(input.voiceId)
    if (input.referenceType === 'image_refer') {
      if (!input.images || input.images.length < 2 || input.images.length > 4 || input.videoUrl !== undefined || input.images.some(image => !/^[A-Za-z0-9+/]+=*$/u.test(image) || image.length > 14_000_000)) return fail()
    } else if (input.referenceType === 'video_refer') {
      let url: URL
      try { url = new URL(input.videoUrl ?? '') } catch { return fail() }
      if (input.images !== undefined || url.protocol !== 'https:' || url.username || url.password || url.hash) return fail()
    } else return fail()
    return this.call(baseUrl, apiKey, '/v1/general/advanced-custom-elements', {
      element_name: input.name, element_description: input.description, reference_type: input.referenceType,
      ...(input.images ? { element_image_list: { frontal_image: input.images[0], refer_images: input.images.slice(1).map(image_url => ({ image_url })) } } : {}),
      ...(input.videoUrl ? { element_video_list: { refer_videos: [{ video_url: input.videoUrl }] } } : {}),
      ...(input.voiceId ? { element_voice_id: input.voiceId } : {}),
      ...(input.tags?.length ? { tag_list: input.tags.map(tag_id => ({ tag_id })) } : {}),
      external_task_id: input.externalTaskId,
    })
  }
  query(baseUrl: string, apiKey: string, taskId: string): Promise<Record<string, unknown>> {
    return this.call(baseUrl, apiKey, '/v1/general/advanced-custom-elements/' + encodeURIComponent(safeId(taskId)))
  }
  list(baseUrl: string, apiKey: string, kind: 'custom' | 'official', pageNum = 1, pageSize = 100): Promise<Record<string, unknown>> {
    if (kind !== 'custom' && kind !== 'official') return fail()
    return this.call(baseUrl, apiKey, kind === 'custom' ? '/v1/general/advanced-custom-elements' : '/v1/general/advanced-presets-elements', undefined, { pageNum, pageSize })
  }
  delete(baseUrl: string, apiKey: string, elementId: string): Promise<Record<string, unknown>> {
    // Unlike generation element_list, this deletion endpoint explicitly requires a string.
    return this.call(baseUrl, apiKey, '/v1/general/delete-elements', { element_id: klingElementId(elementId) })
  }
}
