import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { generateImageEditWithImage2, generateImageWithImage2 } from './client'
import { normalizeImages } from './response'

const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q=='
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        }),
    ),
  )
})
async function receiver() {
  const received: {
    method: string | undefined
    path: string | undefined
    headers: Record<string, unknown>
    fields: Record<string, unknown>
    files: Record<string, number>
  }[] = []
  const server = createServer(async (request, response) => {
    // Each fixture owns a short-lived port; never pool its sockets across fixture lifetimes.
    response.setHeader('Connection', 'close')
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks)
    const fields: Record<string, unknown> = {}
    const files: Record<string, number> = {}
    const contentType = request.headers['content-type'] ?? ''
    if (contentType.startsWith('multipart/form-data')) {
      // Independent RFC multipart parser at the actual receiving socket; no FormData/resolver reuse.
      const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType)
      if (!boundary) throw new Error('Missing HTTP multipart boundary')
      for (const part of body
        .toString('latin1')
        .split(`--${boundary[1] ?? boundary[2]}`)
        .slice(1, -1)) {
        const split = part.indexOf('\r\n\r\n')
        const header = part.slice(0, split)
        const name = /name="([^"]+)"/.exec(header)?.[1]
        if (!name) throw new Error('Missing part name')
        if (/filename="/.test(header)) files[name] = (files[name] ?? 0) + 1
        else fields[name] = part.slice(split + 4, -2)
      }
    } else Object.assign(fields, JSON.parse(body.toString('utf8')))
    received.push({ method: request.method, path: request.url, headers: request.headers, fields, files })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(
      JSON.stringify({
        data: [{ b64_json: jpeg, url: 'https://preview.invalid/thumb.jpg' }],
        size: '1254x1254',
        quality: 'high',
        output_format: 'png',
      }),
    )
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No receiver address')
  return { provider: { baseUrl: `http://127.0.0.1:${address.port}/v1/`, apiKey: 'synthetic-test-only' }, received }
}
function source() {
  const buffer = new Uint8Array(24)
  buffer.set([0x89, 0x50, 0x4e, 0x47])
  const view = new DataView(buffer.buffer)
  view.setUint32(16, 1344)
  view.setUint32(20, 2016)
  return { name: 'synthetic.png', mimeType: 'image/png', buffer }
}
describe('image protocol received over a real local HTTP socket', () => {
  it.each(['1536x2048', '2048x1536', '1344x2016', '2160x2160', '2048x1152'])(
    'receives explicit JSON %s independent of quality auto',
    async (size) => {
      const { provider, received } = await receiver()
      const result = await generateImageWithImage2({
        provider,
        model: 'gpt-image-2',
        prompt: 'synthetic',
        size,
        quality: 'auto',
        outputFormat: 'png',
        n: 2,
      })
      expect(received[0]).toMatchObject({
        method: 'POST',
        path: '/v1/images/generations',
        files: {},
        fields: { model: 'gpt-image-2', prompt: 'synthetic', size, quality: 'auto', output_format: 'png', n: 2 },
      })
      expect(Object.keys(received[0]?.fields ?? {}).sort()).toEqual([
        'model',
        'n',
        'output_format',
        'prompt',
        'quality',
        'size',
      ])
      expect(result.requestSummary?.transport).toMatchObject({ encoding: 'json', size, quality: 'auto', n: 2 })
      expect(result.requestSummary).toMatchObject({
        responseDeclaredSize: '1254x1254',
        responseDeclaredQuality: 'high',
        responseDeclaredOutputFormat: 'png',
        responseImageFields: ['b64_json'],
      })
      expect(result.images[0]?.b64Json).toBe(jpeg)
      expect(result.images[0]?.url).toBeUndefined()
    },
  )
  it.each([
    { count: 1, mask: false },
    { count: 2, mask: false },
    { count: 2, mask: true },
    { count: 1, mask: true },
  ])('receives actual multipart $count sources, mask=$mask', async ({ count, mask }) => {
    const { provider, received } = await receiver()
    await generateImageEditWithImage2({
      provider,
      model: 'gpt-image-2',
      prompt: 'synthetic',
      images: Array.from({ length: count }, source),
      ...(mask ? { mask: source() } : {}),
      size: '1344x2016',
      quality: 'high',
      outputFormat: 'webp',
      n: 2,
    })
    expect(received[0]).toMatchObject({
      method: 'POST',
      path: '/v1/images/edits',
      fields: {
        model: 'gpt-image-2',
        prompt: 'synthetic',
        size: '1344x2016',
        quality: 'high',
        output_format: 'webp',
        n: '2',
      },
      files: { [count > 1 ? 'image[]' : 'image']: count, ...(mask ? { mask: 1 } : {}) },
    })
    expect(Object.keys(received[0]?.files ?? {}).sort()).toEqual(
      [count > 1 ? 'image[]' : 'image', ...(mask ? ['mask'] : [])].sort(),
    )
    expect(Object.keys(received[0]?.fields ?? {}).sort()).toEqual([
      'model',
      'n',
      'output_format',
      'prompt',
      'quality',
      'size',
    ])
  })
  it('rejects preview-like response fields and does not replace corrupt final data with a preview URL', () => {
    for (const field of ['image', 'content', 'base64', 'b64Json'])
      expect(() => normalizeImages({ data: [{ [field]: jpeg }] })).toThrow()
    expect(() =>
      normalizeImages({ data: [{ b64_json: 'broken', url: 'https://preview.invalid/thumb.jpg' }] }),
    ).toThrow()
  })
  it('rejects complete operation base URLs without sending a request', async () => {
    await expect(
      generateImageWithImage2({
        provider: { baseUrl: 'https://example.invalid/v1/images/generations', apiKey: 'fake' },
        model: 'gpt-image-2',
        prompt: 'synthetic',
        size: '1344x2016',
      }),
    ).rejects.toMatchObject({ code: 'invalid_image2_base_url' })
  })
})
