import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderHttpClient, WorkflowTextVideoAttachment } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoogleImageVideoInputService, googleImageVideoBinding } from './GoogleImageVideoInputService'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from './mediaConfigurationV5Contracts'

const root = 'https://generativelanguage.googleapis.com',
  id = '37f8e64e-0121-43d1-adef-427e912f02ed'
const binding: Binding = {
  modelConfigId: 'model',
  providerProfileId: 'profile',
  providerConnectionId: 'connection',
  providerDefinitionId: 'google',
  adapterId: 'google.gemini-interactions',
  contractVersion: 1,
  mediaKind: 'image',
  upstreamModel: 'gemini-3.1-flash-image',
  endpointSchemaId: 'endpoint.google-gemini.v1',
  endpointConfig: { baseUrl: root + '/v1beta' },
  credentials: { apiKey: 'fixture-key' },
  capabilitySchemaId: 'capability.google.gemini-interactions.v1',
  capabilityValues: {},
}
const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'google-video-input-'))
  directories.push(directory)
  const bytes = Buffer.from('isolated-video-bytes'),
    hash = createHash('sha256').update(bytes).digest('hex')
  const source: WorkflowTextVideoAttachment = {
    kind: 'video',
    inputId: hash,
    contentHash: hash,
    contentIdentity: 'sha256:' + hash,
    name: 'video.mp4',
    mimeType: 'video/mp4',
    sizeBytes: bytes.length,
    durationSeconds: 2,
    width: 320,
    height: 240,
    processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 2, maxFrames: 8 },
  }
  let current = binding,
    now = Date.now(),
    state = 'ACTIVE'
  const payload = () => ({
    name: 'files/abc',
    uri: root + '/v1beta/files/abc',
    displayName: 'hoodmagic-video-' + id,
    mimeType: 'video/mp4',
    sizeBytes: String(bytes.length),
    sha256Hash: Buffer.from(hash, 'hex').toString('base64'),
    state,
    expirationTime: new Date(now + 48 * 3600000).toISOString(),
    source: 'UPLOADED',
  })
  const request = vi.fn<ProviderHttpClient['request']>(async (request) => ({
    status: 200,
    headers:
      request.headers?.['X-Goog-Upload-Command'] === 'start'
        ? { 'x-goog-upload-url': root + '/upload/v1beta/files?upload_id=opaque' }
        : {},
    elapsedMs: 1,
    body: Buffer.from(JSON.stringify(request.method === 'POST' ? { file: payload() } : payload())),
  }))
  const put = vi.fn(async () => source),
    read = vi.fn(async () => new Uint8Array(bytes))
  const create = () =>
    new GoogleImageVideoInputService({
      dataDirectory: directory,
      httpClient: { request },
      resolveRuntimeBinding: async () => current,
      mediaStore: { put, read },
      now: () => now,
    })
  const service = create(),
    input = {
      modelConfigId: 'model',
      requestId: id,
      bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
      name: 'video.mp4',
      mimeType: 'video/mp4',
      confirmed: true as const,
    }
  const expected = { providerConnectionId: 'connection', apiKey: 'fixture-key', baseUrl: root }
  return {
    service,
    create,
    input,
    request,
    put,
    read,
    directory,
    payload,
    expected,
    setBinding: (next: Binding) => {
      current = next
    },
    setState: (next: string) => {
      state = next
    },
    advance: () => {
      now += 49 * 3600000
    },
  }
}
describe('scoped native video input receipts', () => {
  it('attaches canonical YouTube locally and exposes only an opaque receipt', async () => {
    const f = await fixture(),
      row = await f.service.attach({
        modelConfigId: 'model',
        requestId: id,
        url: 'https://youtu.be/dQw4w9WgXcQ',
        confirmed: true,
      })
    expect(row).toMatchObject({ receiptId: id, kind: 'youtube', status: 'ready' })
    expect(JSON.stringify(row)).not.toContain('https:')
    expect(f.request).not.toHaveBeenCalled()
    expect(await f.service.resolve('model', id, f.expected)).toEqual({
      uri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      mimeType: 'video/mp4',
    })
    expect(f.request).not.toHaveBeenCalled()
  })
  it('uploads verified owned bytes once, queries ACTIVE before generation and survives restart', async () => {
    const f = await fixture(),
      row = await f.service.upload(7, f.input)
    expect(row.status).toBe('ready')
    expect(f.request).toHaveBeenCalledTimes(2)
    expect((await f.create().resolve('model', id, f.expected)).uri).toBe(root + '/v1beta/files/abc')
    expect(f.request.mock.calls.at(-1)?.[0].method).toBe('GET')
    await f.service.upload(7, f.input)
    expect(f.request).toHaveBeenCalledTimes(3)
    const persisted = await readFile(join(f.directory, 'google-image-video-inputs.json'), 'utf8')
    expect(persisted).not.toContain('fixture-key')
    expect(JSON.stringify(await f.service.list('model'))).not.toMatch(/https:|files\/abc|contentHash/)
  })
  it('persists unknown before POST and never automatically resubmits after response loss or restart', async () => {
    const f = await fixture()
    f.request.mockImplementation(async () => {
      expect(await readFile(join(f.directory, 'google-image-video-inputs.json'), 'utf8')).toContain(
        'submission_unknown',
      )
      throw Error('lost')
    })
    expect((await f.service.upload(7, f.input)).status).toBe('submission_unknown')
    expect((await f.create().upload(7, f.input)).status).toBe('submission_unknown')
    expect(f.request).toHaveBeenCalledTimes(1)
    f.request.mockResolvedValue({
      status: 200,
      headers: {},
      elapsedMs: 1,
      body: Buffer.from(JSON.stringify({ files: [f.payload()] })),
    })
    expect((await f.service.query('model', id)).status).toBe('ready')
    expect(f.request.mock.calls.at(-1)?.[0].method).toBe('GET')
  })
  it('requires explicit confirmation and rejects account, service, endpoint and frozen-key mismatches', async () => {
    const f = await fixture()
    await expect(f.service.upload(7, { ...f.input, confirmed: false as true })).rejects.toThrow('consent')
    expect(f.request).not.toHaveBeenCalled()
    await f.service.attach({
      modelConfigId: 'model',
      requestId: id,
      url: 'https://youtu.be/dQw4w9WgXcQ',
      confirmed: true,
    })
    await expect(f.service.resolve('model', id, { ...f.expected, apiKey: 'changed' })).rejects.toThrow(
      'account changed',
    )
    f.setBinding({ ...binding, credentials: { apiKey: 'rotated' } })
    expect(await f.service.list('model')).toEqual([])
    await expect(f.service.resolve('model', id, { ...f.expected, apiKey: 'rotated' })).rejects.toThrow(
      'another account',
    )
    for (const patch of [
      { providerDefinitionId: 'moyu' },
      { adapterId: 'google.gemini-images' },
      { upstreamModel: 'gemini-2.5-flash-image' },
      { endpointConfig: { baseUrl: 'https://evil.example' } },
    ])
      expect(() => googleImageVideoBinding({ ...binding, ...patch })).toThrow()
  })
  it('reopens durable file receipts only in the original account and service without implicit requests', async () => {
    const f = await fixture()
    await f.service.upload(7, f.input)
    expect(f.request).toHaveBeenCalledTimes(2)
    for (const patch of [
      { credentials: { apiKey: 'test-google-file-account-two' } },
      { providerConnectionId: 'connection-two' },
      {
        transport: {
          endpoint: root + '/v1beta',
          headers: { 'x-goog-user-project': 'test-project-two' },
          endpointResolverId: 'test-google-endpoint',
          authenticationStrategyId: 'test-google-key',
        },
      },
    ]) {
      f.setBinding({ ...binding, ...patch })
      const reopened = f.create()
      expect(await reopened.list('model')).toEqual([])
      await expect(reopened.query('model', id)).rejects.toThrow('another account')
      await expect(reopened.delete('model', id, true)).rejects.toThrow('another account')
      await expect(reopened.resolve('model', id, f.expected)).rejects.toThrow()
      expect(f.request).toHaveBeenCalledTimes(2)
    }
    for (const patch of [
      { providerDefinitionId: 'third-party-compatible' },
      { adapterId: 'moyu.gemini' },
      { mediaKind: 'text' as const },
      { endpointConfig: { baseUrl: 'https://www.moyu.info' } },
      { endpointConfig: { baseUrl: 'https://unknown.example.invalid' } },
    ]) {
      f.setBinding({ ...binding, ...patch })
      const reopened = f.create()
      await expect(reopened.list('model')).rejects.toThrow()
      await expect(reopened.query('model', id)).rejects.toThrow()
      await expect(reopened.resolve('model', id, f.expected)).rejects.toThrow()
      expect(f.request).toHaveBeenCalledTimes(2)
    }
    f.setBinding({
      ...binding,
      // @ts-expect-error Deliberately simulate a future unsupported runtime contract at the boundary.
      contractVersion: 2,
    })
    await expect(f.create().query('model', id)).rejects.toThrow()
    await expect(f.create().resolve('model', id, f.expected)).rejects.toThrow()
    expect(f.request).toHaveBeenCalledTimes(2)
    f.setBinding({ ...binding, modelConfigId: 'another-reviewed-model', upstreamModel: 'gemini-3.1-flash-lite-image' })
    const restored = f.create()
    expect(await restored.list('another-reviewed-model')).toMatchObject([{ receiptId: id, status: 'ready' }])
    expect(f.request).toHaveBeenCalledTimes(2)
    expect((await restored.resolve('another-reviewed-model', id, f.expected)).uri).toBe(root + '/v1beta/files/abc')
    expect(f.request.mock.calls.map(([call]) => call.method)).toEqual(['POST', 'POST', 'GET'])
    const persisted = await readFile(join(f.directory, 'google-image-video-inputs.json'), 'utf8')
    expect(persisted).not.toContain('fixture-key')
    expect(persisted).not.toContain('test-google-file-account-two')
  })
  it('does not generate from processing, expired or identity-changed files', async () => {
    const f = await fixture()
    f.setState('PROCESSING')
    await f.service.upload(7, f.input)
    await expect(f.service.resolve('model', id, f.expected)).rejects.toThrow('not ready')
    f.setState('ACTIVE')
    await f.service.query('model', id)
    f.request.mockResolvedValue({
      status: 200,
      headers: {},
      elapsedMs: 1,
      body: Buffer.from(JSON.stringify({ ...f.payload(), sha256Hash: Buffer.alloc(32, 1).toString('base64') })),
    })
    await expect(f.service.resolve('model', id, f.expected)).rejects.toThrow('bytes')
    f.advance()
    await expect(f.service.resolve('model', id, f.expected)).rejects.toThrow('expired')
  })
  it('cancels queued or locally processing uploads before any POST, including window destruction', async () => {
    const f = await fixture()
    let finish: (() => void) | undefined
    f.put.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              kind: 'video',
              inputId: 'a'.repeat(64),
              contentHash: 'a'.repeat(64),
              contentIdentity: 'sha256:' + 'a'.repeat(64),
              name: 'video.mp4',
              mimeType: 'video/mp4',
              sizeBytes: 20,
              durationSeconds: 2,
              width: 320,
              height: 240,
              processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 2, maxFrames: 8 },
            })
        }),
    )
    const pending = f.service.upload(7, f.input)
    await vi.waitFor(() => expect(finish).toBeDefined())
    f.service.cancel(8, id)
    f.service.releaseOwner(7)
    finish!()
    await expect(pending).rejects.toThrow('cancelled')
    expect(f.request).not.toHaveBeenCalled()
  })
  it('retains ambiguous deletion without repeating DELETE and does not delete a local original', async () => {
    const f = await fixture()
    await f.service.upload(7, f.input)
    f.request.mockRejectedValue(new Error('delete lost'))
    await expect(f.service.delete('model', id, true)).rejects.toThrow()
    expect((await f.service.list('model'))[0]?.status).toBe('deletion_unknown')
    await expect(f.create().delete('model', id, true)).rejects.toThrow('unknown')
    expect(f.request.mock.calls.filter((call) => call[0].method === 'DELETE')).toHaveLength(1)
    expect(f.put).toHaveBeenCalledTimes(1)
  })
  it('fails closed on a tampered persisted remote identity', async () => {
    const f = await fixture()
    await f.service.upload(7, f.input)
    const path = join(f.directory, 'google-image-video-inputs.json'),
      data = JSON.parse(await readFile(path, 'utf8'))
    data.rows[0].file.uri = 'https://evil.example/video'
    await writeFile(path, JSON.stringify(data))
    await expect(f.create().list('model')).rejects.toThrow('URI')
  })
})
