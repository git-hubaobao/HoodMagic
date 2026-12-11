import { createHash } from 'node:crypto'
import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse } from '@hoodmagic/video-core'
export const GOOGLE_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024
export type GoogleVideoFile = Readonly<{
  name: string
  uri: string
  displayName: string
  mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime'
  sizeBytes: number
  sha256: string
  state: 'PROCESSING' | 'ACTIVE' | 'FAILED'
  expiresAt: string
}>
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
export const googleFilesRoot = (input: string): string => {
  const url = new URL(input)
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'generativelanguage.googleapis.com' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/v1beta'].includes(url.pathname.replace(/\/+$/u, ''))
  )
    throw Error('Google video inputs require the official API root.')
  return url.origin
}
export const googleFileName = (input: unknown): string => {
  if (typeof input !== 'string' || !/^files\/[a-zA-Z0-9-]{1,80}$/u.test(input))
    throw Error('Invalid Google file identity.')
  return input
}
export const googleFileUri = (input: unknown): string => {
  if (typeof input !== 'string') throw Error('Invalid Google file URI.')
  const url = new URL(input)
  if (
    url.origin !== 'https://generativelanguage.googleapis.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !/^\/v1beta\/files\/[a-zA-Z0-9-]{1,80}$/u.test(url.pathname)
  )
    throw Error('Invalid Google file URI.')
  return url.toString()
}
export const canonicalYoutubeVideo = (input: unknown): string => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control characters before URL normalization can hide them.
  if (typeof input !== 'string' || input.length > 512 || /[\u0000-\u0020\\]/u.test(input))
    throw Error('Use a public HTTPS YouTube watch URL.')
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash)
    throw Error('Use a public HTTPS YouTube watch URL.')
  const id =
    url.hostname === 'youtu.be' && /^\/[A-Za-z0-9_-]{11}$/u.test(url.pathname) && !url.search
      ? url.pathname.slice(1)
      : ['youtube.com', 'www.youtube.com'].includes(url.hostname) &&
          url.pathname === '/watch' &&
          [...url.searchParams.keys()].length === 1
        ? url.searchParams.get('v')
        : undefined
  if (!id || !/^[A-Za-z0-9_-]{11}$/u.test(id))
    throw Error('Use a public HTTPS YouTube watch URL without extra parameters.')
  return 'https://www.youtube.com/watch?v=' + id
}
export const decodeGoogleVideoFile = (input: unknown): GoogleVideoFile => {
  const row = record(input),
    name = googleFileName(row.name),
    uri = googleFileUri(row.uri)
  const size = Number(row.sizeBytes),
    hash = typeof row.sha256Hash === 'string' ? Buffer.from(row.sha256Hash, 'base64') : Buffer.alloc(0)
  if (
    uri !== 'https://generativelanguage.googleapis.com/v1beta/' + name ||
    typeof row.displayName !== 'string' ||
    row.displayName.length > 128 ||
    !['video/mp4', 'video/webm', 'video/quicktime'].includes(String(row.mimeType)) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > GOOGLE_VIDEO_INPUT_MAX_BYTES ||
    hash.length !== 32 ||
    hash.toString('base64') !== row.sha256Hash ||
    !['PROCESSING', 'ACTIVE', 'FAILED'].includes(String(row.state)) ||
    typeof row.expirationTime !== 'string' ||
    !Number.isFinite(Date.parse(row.expirationTime)) ||
    (row.source !== undefined && row.source !== 'UPLOADED')
  )
    throw Error('Invalid Google video file metadata.')
  return Object.freeze({
    name,
    uri,
    displayName: row.displayName,
    mimeType: row.mimeType as GoogleVideoFile['mimeType'],
    sizeBytes: size,
    sha256: hash.toString('hex'),
    state: row.state as GoogleVideoFile['state'],
    expiresAt: row.expirationTime,
  })
}
export class GoogleFilesProvider {
  constructor(private readonly client: ProviderHttpClient) {}
  private async request(input: ProviderHttpRequest): Promise<ProviderHttpResponse> {
    try {
      const result = await this.client.request(input)
      if (result.status < 200 || result.status >= 300) throw Error()
      return result
    } catch {
      throw Error('Google Files request was not confirmed. Do not repeat an unknown upload.')
    }
  }
  private decode(response: ProviderHttpResponse): Record<string, unknown> {
    try {
      return record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)))
    } catch {
      throw Error('Invalid Google Files response.')
    }
  }
  private headers(apiKey: string): Record<string, string> {
    if (!apiKey || /[\r\n]/u.test(apiKey)) throw Error('Google API credential is unavailable.')
    return { 'x-goog-api-key': apiKey }
  }
  private base(
    root: string,
    apiKey: string,
    method: ProviderHttpRequest['method'],
    path: string,
    signal?: AbortSignal,
  ): ProviderHttpRequest {
    return {
      method,
      url: new URL(googleFilesRoot(root) + path),
      headers: this.headers(apiKey),
      timeoutMs: 180000,
      maxResponseBytes: 2 * 1024 * 1024,
      expectedContent: 'json',
      correlationId: 'google-image-video-file',
      ...(signal ? { signal } : {}),
    }
  }
  async upload(
    root: string,
    apiKey: string,
    bytes: Uint8Array,
    mimeType: GoogleVideoFile['mimeType'],
    displayName: string,
    signal?: AbortSignal,
  ): Promise<GoogleVideoFile> {
    if (
      !(bytes instanceof Uint8Array) ||
      !bytes.length ||
      bytes.length > GOOGLE_VIDEO_INPUT_MAX_BYTES ||
      !['video/mp4', 'video/webm', 'video/quicktime'].includes(mimeType) ||
      !/^hoodmagic-video-[a-f0-9-]{36}$/u.test(displayName)
    )
      throw Error('Invalid Google video upload.')
    const start = this.base(root, apiKey, 'POST', '/upload/v1beta/files', signal)
    const opened = await this.request({
      ...start,
      expectedContent: 'empty',
      headers: {
        ...start.headers,
        'Content-Type': 'application/json',
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    })
    const raw = Object.entries(opened.headers).find(([name]) => name.toLowerCase() === 'x-goog-upload-url')?.[1]
    if (!raw || raw.length > 4096) throw Error('Google upload session was not returned.')
    const url = new URL(raw)
    if (
      url.origin !== googleFilesRoot(root) ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      url.pathname !== '/upload/v1beta/files' ||
      !url.search ||
      /[\r\n]/u.test(raw)
    )
      throw Error('Unreviewed Google upload session endpoint.')
    const response = await this.request({
      ...start,
      url,
      expectedContent: 'json',
      headers: {
        'Content-Type': mimeType,
        'Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: bytes,
    })
    const file = decodeGoogleVideoFile(this.decode(response).file)
    if (
      file.sha256 !== createHash('sha256').update(bytes).digest('hex') ||
      file.sizeBytes !== bytes.byteLength ||
      file.mimeType !== mimeType ||
      file.displayName !== displayName
    )
      throw Error('Google uploaded video identity does not match the verified input.')
    return file
  }
  async get(root: string, key: string, name: string, signal?: AbortSignal): Promise<GoogleVideoFile> {
    const file = decodeGoogleVideoFile(
      this.decode(await this.request(this.base(root, key, 'GET', '/v1beta/' + googleFileName(name), signal))),
    )
    if (file.name !== name) throw Error('Google returned another file.')
    return file
  }
  async find(
    root: string,
    key: string,
    displayName: string,
    signal?: AbortSignal,
  ): Promise<GoogleVideoFile | undefined> {
    let token: string | undefined
    const seen = new Set<string>()
    for (let page = 0; page < 10; page++) {
      const request = this.base(root, key, 'GET', '/v1beta/files', signal)
      request.url.searchParams.set('pageSize', '100')
      if (token) request.url.searchParams.set('pageToken', token)
      const body = this.decode(await this.request(request))
      if (!Array.isArray(body.files) || body.files.length > 100) throw Error('Invalid Google Files page.')
      const matches = body.files.filter((file) => record(file).displayName === displayName)
      if (matches.length > 1) throw Error('Ambiguous Google uploaded video identity.')
      if (matches[0]) return decodeGoogleVideoFile(matches[0])
      if (body.nextPageToken === undefined || body.nextPageToken === '') return undefined
      if (typeof body.nextPageToken !== 'string' || body.nextPageToken.length > 2048 || seen.has(body.nextPageToken))
        throw Error('Invalid Google Files cursor.')
      token = body.nextPageToken
      seen.add(token)
    }
    throw Error('The explicit Google recovery scan exceeded its bounded page limit.')
  }
  async delete(root: string, key: string, name: string): Promise<void> {
    await this.request({
      ...this.base(root, key, 'DELETE', '/v1beta/' + googleFileName(name)),
      expectedContent: 'empty',
    })
  }
}
