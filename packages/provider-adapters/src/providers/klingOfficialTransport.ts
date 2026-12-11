import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse } from '@hoodmagic/video-core'
import { asRecord, authHeaders, VideoProviderError } from '../common'
import type { VideoProviderCallOptions } from './types'

export const klingOfficialEndpoint = (baseUrl: string, path: string): URL => {
  let url: URL
  try { url = new URL(baseUrl) } catch { throw new VideoProviderError('kling_endpoint_invalid', 'Invalid Kling endpoint.') }
  if (url.protocol !== 'https:' || url.hostname !== 'api-beijing.klingai.com' || url.port || url.username || url.password || url.search || url.hash || !['', '/', '/v1', '/v1/'].includes(url.pathname))
    throw new VideoProviderError('kling_endpoint_invalid', 'Use the official Kling service URL.')
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('..') || path.includes('#'))
    throw new VideoProviderError('kling_path_invalid', 'Invalid Kling operation path.')
  return new URL(path, url.origin)
}
export const klingOfficialHeaders = (apiKey: string): Record<string, string> => {
  if (!apiKey.trim() || /[\r\n]/u.test(apiKey)) throw new VideoProviderError('kling_credential_invalid', 'Kling API Key is required.')
  return authHeaders(apiKey)
}
export const decodeKlingResponse = (response: ProviderHttpResponse): Record<string, unknown> => {
  if (response.status < 200 || response.status >= 300) throw new VideoProviderError('kling_http_error', 'Kling request failed.', { status: response.status })
  let value: Record<string, unknown>
  try { value = asRecord(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))) }
  catch { throw new VideoProviderError('kling_response_invalid', 'Invalid Kling response.') }
  if (value.code !== 0) throw new VideoProviderError('kling_api_error', 'Kling rejected the request.')
  return value
}
export const callKlingOfficial = async (
  client: ProviderHttpClient, baseUrl: string, apiKey: string, path: string,
  body?: Record<string, unknown>, options?: VideoProviderCallOptions, serializeBody: (body: Record<string, unknown>) => string = JSON.stringify,
): Promise<Record<string, unknown>> => {
  const request: ProviderHttpRequest = {
    method: body ? 'POST' : 'GET', url: klingOfficialEndpoint(baseUrl, path),
    headers: klingOfficialHeaders(apiKey), ...(body ? { body: serializeBody(body) } : {}),
    expectedContent: 'json', timeoutMs: options?.timeoutMs ?? 30_000,
    maxResponseBytes: options?.maxResponseBytes ?? 1_048_576,
    correlationId: options?.correlationId ?? 'kling-official',
    ...(options?.signal ? { signal: options.signal } : {}),
  }
  // No automatic POST replay: a timeout can mean the paid operation was accepted.
  return decodeKlingResponse(await client.request(request))
}
