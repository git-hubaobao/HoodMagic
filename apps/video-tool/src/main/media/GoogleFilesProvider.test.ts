import { createHash } from 'node:crypto'
import type { ProviderHttpClient, ProviderHttpResponse } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  canonicalYoutubeVideo,
  decodeGoogleVideoFile,
  GoogleFilesProvider,
  googleFilesRoot,
} from './GoogleFilesProvider'

const root = 'https://generativelanguage.googleapis.com',
  id = '37f8e64e-0121-43d1-adef-427e912f02ed',
  bytes = Buffer.from('isolated-video-fixture')
const payload = (patch: Record<string, unknown> = {}) => ({
  name: 'files/abc-123',
  uri: root + '/v1beta/files/abc-123',
  displayName: 'hoodmagic-video-' + id,
  mimeType: 'video/mp4',
  sizeBytes: String(bytes.length),
  sha256Hash: createHash('sha256').update(bytes).digest('base64'),
  state: 'ACTIVE',
  expirationTime: '2099-01-01T00:00:00Z',
  source: 'UPLOADED',
  ...patch,
})
const response = (body: unknown, headers: Record<string, string> = {}): ProviderHttpResponse => ({
  status: 200,
  headers,
  elapsedMs: 1,
  body: Buffer.from(JSON.stringify(body)),
})
describe('official Google Files image input codec', () => {
  it('uses a bounded resumable upload and never forwards the API key to the upload session', async () => {
    const request = vi
      .fn<ProviderHttpClient['request']>()
      .mockResolvedValueOnce(response({}, { 'x-goog-upload-url': root + '/upload/v1beta/files?upload_id=opaque' }))
      .mockResolvedValueOnce(response({ file: payload() }))
    const file = await new GoogleFilesProvider({ request }).upload(
      root,
      'fixture-key',
      bytes,
      'video/mp4',
      'hoodmagic-video-' + id,
    )
    expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    const [start, upload] = request.mock.calls.map((call) => call[0])
    expect(start?.url.toString()).toBe(root + '/upload/v1beta/files')
    expect(start?.headers).toMatchObject({
      'x-goog-api-key': 'fixture-key',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length),
    })
    expect(JSON.parse(String(start?.body))).toEqual({ file: { display_name: 'hoodmagic-video-' + id } })
    expect(upload?.headers).not.toHaveProperty('x-goog-api-key')
    expect(upload?.headers).toMatchObject({ 'X-Goog-Upload-Command': 'upload, finalize' })
    expect(upload?.body).toEqual(bytes)
  })
  it.each([
    'https://evil.example/upload/v1beta/files?upload_id=x',
    root + '/other?upload_id=x',
    root + '/upload/v1beta/files',
  ])('rejects unreviewed upload session %s before bytes leave', async (url) => {
    const request = vi.fn<ProviderHttpClient['request']>().mockResolvedValue(response({}, { 'x-goog-upload-url': url }))
    await expect(
      new GoogleFilesProvider({ request }).upload(root, 'fixture-key', bytes, 'video/mp4', 'hoodmagic-video-' + id),
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('does not retry an ambiguous POST and checks response byte identity', async () => {
    const request = vi.fn<ProviderHttpClient['request']>().mockRejectedValue(new Error('lost'))
    await expect(
      new GoogleFilesProvider({ request }).upload(root, 'fixture-key', bytes, 'video/mp4', 'hoodmagic-video-' + id),
    ).rejects.toThrow('not confirmed')
    expect(request).toHaveBeenCalledTimes(1)
    request
      .mockReset()
      .mockResolvedValueOnce(response({}, { 'x-goog-upload-url': root + '/upload/v1beta/files?upload_id=x' }))
      .mockResolvedValueOnce(response({ file: payload({ sha256Hash: Buffer.alloc(32, 1).toString('base64') }) }))
    await expect(
      new GoogleFilesProvider({ request }).upload(root, 'fixture-key', bytes, 'video/mp4', 'hoodmagic-video-' + id),
    ).rejects.toThrow('identity')
  })
  it('pins GET and DELETE to a validated file name', async () => {
    const request = vi.fn<ProviderHttpClient['request']>().mockResolvedValue(response(payload())),
      provider = new GoogleFilesProvider({ request })
    await provider.get(root, 'fixture-key', 'files/abc-123')
    await provider.delete(root, 'fixture-key', 'files/abc-123')
    expect(request.mock.calls.map((call) => call[0].method)).toEqual(['GET', 'DELETE'])
    await expect(provider.get(root, 'fixture-key', 'files/../secret')).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(2)
  })
  it('recovers by exact unique local submission marker only with explicit GETs', async () => {
    const request = vi
      .fn<ProviderHttpClient['request']>()
      .mockResolvedValueOnce(response({ files: [], nextPageToken: 'next' }))
      .mockResolvedValueOnce(response({ files: [payload()] }))
    expect((await new GoogleFilesProvider({ request }).find(root, 'fixture-key', 'hoodmagic-video-' + id))?.name).toBe(
      'files/abc-123',
    )
    expect(request.mock.calls.every((call) => call[0].method === 'GET')).toBe(true)
    expect(request.mock.calls[1]?.[0].url.searchParams.get('pageToken')).toBe('next')
  })
  it.each([
    { mimeType: 'image/png' },
    { sizeBytes: '999999999' },
    { state: 'READY' },
    { sha256Hash: 'wrong' },
    { expirationTime: 'invalid' },
    { uri: 'https://evil.example/a' },
    { source: 'REGISTERED' },
  ])('rejects unverifiable remote metadata %#', (patch) =>
    expect(() => decodeGoogleVideoFile(payload(patch))).toThrow(),
  )
  it('accepts only official roots and canonical public YouTube source URLs', () => {
    expect(googleFilesRoot(root + '/v1beta')).toBe(root)
    expect(canonicalYoutubeVideo('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    for (const url of [
      'http://youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&key=secret',
      'https://evil.example/watch?v=dQw4w9WgXcQ',
      'https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
    ])
      expect(() => canonicalYoutubeVideo(url)).toThrow()
    expect(() => googleFilesRoot(root + '?key=secret')).toThrow()
  })
})
