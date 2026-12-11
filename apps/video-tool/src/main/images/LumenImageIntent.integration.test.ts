import { createServer, type Server } from 'node:http'
import {
  createImageTask,
  type ImageTask,
  type ResolvedImageProviderRequest,
  sanitizeImageParameterEvidence,
} from '@hoodmagic/image-core'
import {
  generateImageEditWithImage2,
  generateImageWithImage2,
  type Image2Fetch,
  type Image2RequestSummary,
} from '@hoodmagic/provider-adapters'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { compileImageGenerationIntent } from './imageGenerationIntent'
import { freezeImageOutputContractForPersistence, validateImageOutputContract } from './imageOutputContract'
import { prepareImageParameterEvidence, withImageRequestEvidence } from './imageParameterEvidence'
import { executePreparedImageRequest } from './imageProviderService.transport'
import type { ImageProviderGateway, PreparedImageProviderRequest } from './imageProviderService.types'

const gateway: ImageProviderGateway = {
  generate: generateImageWithImage2,
  edit: generateImageEditWithImage2,
}
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
})

type Wire = { path: string; body: Record<string, unknown>; fields: string[] }
async function receiver() {
  const received: Wire[] = []
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
    .png()
    .toBuffer()
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const bytes = Buffer.concat(chunks)
    const contentType = request.headers['content-type'] ?? ''
    let body: Record<string, unknown>
    if (contentType.startsWith('multipart/form-data')) {
      const form = await new Response(bytes, { headers: { 'content-type': contentType } }).formData()
      body = Object.fromEntries(form)
    } else body = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
    received.push({ path: request.url ?? '', body, fields: Object.keys(body).sort() })
    // Each short-lived receiver owns its socket. Do not leave a pooled keep-alive
    // connection available when afterEach closes the server and Windows reuses its port.
    response.writeHead(200, { 'content-type': 'application/json', connection: 'close' })
    response.end(
      JSON.stringify(
        request.url?.includes(':generateContent')
          ? {
              candidates: [
                {
                  content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] },
                  finishReason: 'STOP',
                },
              ],
            }
          : { data: [{ b64_json: png.toString('base64') }] },
      ),
    )
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing local receiver')
  // This injected test transport preserves the final production path/body and uses only a local socket.
  const fetch: Image2Fetch = (input, init) => {
    const url = new URL(String(input))
    return globalThis.fetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init)
  }
  return { received, fetch, png }
}

function resolved(overrides: Partial<ResolvedImageProviderRequest> = {}): ResolvedImageProviderRequest {
  return {
    providerProfileId: 'synthetic-profile',
    modelConfigId: 'synthetic-model',
    prompt: 'A blue ceramic cup on a neutral table.',
    size: '1536x2048',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-fixture' },
    upstreamModel: 'gpt-image-2',
    configurationFingerprint: 'synthetic-frozen-binding',
    parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
    ...overrides,
  }
}
function prepared(
  request: ResolvedImageProviderRequest,
  adapterId: PreparedImageProviderRequest['execution']['adapterId'],
): PreparedImageProviderRequest {
  return {
    task: {} as ImageTask,
    resolvedRequest: request,
    execution: {
      adapterId,
      baseUrl: 'https://fixture.invalid/v1',
      credentialId: 'synthetic-credential',
      timeoutMs: 5000,
      sendOutputFormat: true,
      sendResponseFormat: false,
    },
  }
}
const origins: ResolvedImageProviderRequest['origin'][] = [
  { kind: 'chat', workspaceItemId: 'chat-fixture' },
  { kind: 'workflow', workflowId: 'canvas-fixture', nodeId: 'node-fixture', runId: 'run-fixture' },
]

describe('Main image intent reaches an independent local HTTP receiver', () => {
  it('keeps Gemini ratio/tier output contracts distinct from OpenAI fixed-pixel expectations', () => {
    const request = resolved({
      upstreamModel: 'gemini-3-pro-image-preview',
      runtimeBinding: {
        providerProfileId: 'synthetic-profile',
        modelConfigId: 'synthetic-model',
        providerConnectionId: 'synthetic-connection',
        adapterId: 'google.gemini-images',
        contractVersion: 1,
        upstreamModel: 'gemini-3-pro-image-preview',
        capabilityFingerprint: 'a'.repeat(64),
      },
    })
    const native = freezeImageOutputContractForPersistence(createImageTask(request, { taskId: 'native-task' }))
    expect(native).toEqual({ kind: 'native_ratio_tier', mode: 'generation', aspectRatio: '3:4', resolutionTier: '2k' })
    expect(native).not.toHaveProperty('expected')
    expect(validateImageOutputContract(native, { width: 1792, height: 2400 })).toBeUndefined()
    if (!request.runtimeBinding) throw new Error('Missing synthetic binding')
    const fixed = freezeImageOutputContractForPersistence({
      request: createImageTask(
        { ...request, runtimeBinding: { ...request.runtimeBinding, adapterId: 'openai.images' } },
        { taskId: 'fixed-task' },
      ).request,
    })
    expect(fixed).toMatchObject({ kind: 'fixed', expected: { width: 1536, height: 2048 } })
    expect(validateImageOutputContract(fixed, { width: 1792, height: 2400 })).toMatchObject({
      actual: { width: 1792, height: 2400 },
    })
  })

  it('retains allowlisted native wire facts without prompt, key or original-pixel claims', () => {
    const request = resolved()
    const input = prepared(request, 'google.gemini-images')
    input.task = createImageTask(request, { taskId: 'evidence-task' })
    const evidence = withImageRequestEvidence(prepareImageParameterEvidence(input), {
      model: 'gemini-3-pro-image-preview',
      quality: 'not_sent',
      outputFormat: 'not_sent',
      responseFormat: 'not_sent',
      size: '1536x2048',
      nativeImageConfig: { aspectRatio: '3:4', imageSize: '2K' },
      transport: {
        encoding: 'json',
        size: 'not_sent',
        quality: 'not_sent',
        outputFormat: 'not_sent',
        responseFormat: 'not_sent',
        imageCount: 0,
        hasMask: false,
        fieldNames: ['contents', 'generationConfig'],
      },
    })
    expect(evidence.frozen.size).toBe('1536x2048')
    expect(evidence.sent?.size).toBe('not_sent')
    expect(evidence.sent?.nativeImageConfig).toEqual({ aspectRatio: '3:4', imageSize: '2K' })
    expect(evidence.transport?.nativeImageConfig).toEqual({ aspectRatio: '3:4', imageSize: '2K' })
    const sanitized = sanitizeImageParameterEvidence({
      ...evidence,
      prompt: request.prompt,
      key: 'synthetic-only',
      transport: { ...evidence.transport, prompt: 'private supplement', headers: { authorization: 'synthetic-only' } },
    })
    expect(JSON.stringify(sanitized)).not.toMatch(/private supplement|synthetic-only|ceramic cup|authorization/)
    expect(
      sanitizeImageParameterEvidence({
        ...evidence,
        sent: { nativeImageConfig: { aspectRatio: 'private prompt', imageSize: '8K' } },
      })?.sent,
    ).not.toHaveProperty('nativeImageConfig')
  })

  it('keeps smart OpenAI prompts original and infers only exact Gemini fallback tiers', () => {
    const smart = resolved({ parameterSelection: { aspectRatio: 'smart', resolutionTier: '2k' } })
    expect(compileImageGenerationIntent(smart, 'openai.images').prompt).toBe(smart.prompt)
    expect(compileImageGenerationIntent(smart, 'google.gemini-images')).toMatchObject({
      prompt: smart.prompt,
      resolutionTier: '2k',
    })
    const legacy = resolved()
    delete legacy.parameterSelection
    expect(compileImageGenerationIntent(legacy, 'google.gemini-images')).toMatchObject({
      aspectRatio: '3:4',
      resolutionTier: '2k',
    })
    expect(
      compileImageGenerationIntent({ ...legacy, size: '768x1024' }, 'google.gemini-images').resolutionTier,
    ).toBeUndefined()
  })
  it.each([
    ['1536x2048', '3:4', '2k'],
    ['2048x1536', '4:3', '2k'],
    ['2160x2160', '1:1', '4k'],
  ] as const)(
    'keeps both origins and original prompts unchanged while sending OpenAI %s',
    async (size, aspectRatio, resolutionTier) => {
      const local = await receiver()
      for (const origin of origins) {
        const request = resolved({ origin, size, parameterSelection: { aspectRatio, resolutionTier } })
        const before = structuredClone(request)
        Object.freeze(request.parameterSelection)
        Object.freeze(request)
        await executePreparedImageRequest(
          gateway,
          prepared(request, 'openai.images'),
          'synthetic-only',
          {},
          local.fetch,
        )
        expect(request).toEqual(before)
        const wire = local.received.at(-1)
        if (!wire) throw new Error('Missing expected HTTP request')
        expect(wire.path).toBe('/v1/images/generations')
        expect(wire.body.size).toBe(size)
        expect(wire.body.prompt).toEqual(expect.stringContaining(request.prompt))
        expect(wire.body.prompt).toBe(request.prompt)
        expect(wire.body.prompt).not.toContain('Compose the image on a')
        expect(wire.body).not.toHaveProperty('generationConfig')
        expect(wire.body).not.toHaveProperty('aspectRatio')
      }
      expect(local.received).toHaveLength(2)
      expect(local.received[0]?.body).toEqual(local.received[1]?.body)
    },
  )

  it('keeps an original-size masked edit prompt and omitted size unchanged', async () => {
    const local = await receiver()
    const reference = {
      source: 'staged_file' as const,
      referenceId: 'synthetic-ref',
      name: 'reference.png',
      mimeType: 'image/png',
      size: local.png.length,
      bytes: new Uint8Array(local.png),
    }
    const request = resolved({
      referenceImages: [reference],
      mask: { ...reference, referenceId: 'synthetic-mask' },
      editMode: 'masked_edit',
    })
    const before = structuredClone(request)
    await executePreparedImageRequest(gateway, prepared(request, 'openai.images'), 'synthetic-only', {}, local.fetch)
    expect(request).toEqual(before)
    expect(local.received).toHaveLength(1)
    expect(local.received[0]?.path).toBe('/v1/images/edits')
    expect(local.received[0]?.body.prompt).toBe(request.prompt)
    expect(local.received[0]?.body).not.toHaveProperty('size')
  })

  it('keeps custom non-GPT model prompts free of GPT image instructions', async () => {
    const local = await receiver()
    const request = resolved({ upstreamModel: 'custom-image-model' })
    await executePreparedImageRequest(gateway, prepared(request, 'openai.images'), 'synthetic-only', {}, local.fetch)
    expect(local.received[0]?.body.prompt).toBe(request.prompt)
  })

  it('uses native Gemini fields and original prompts/references for both origins without leaking OpenAI fields', async () => {
    const local = await receiver()
    for (const origin of origins) {
      const request = resolved({
        origin,
        upstreamModel: 'gemini-3-pro-image-preview',
        referenceImages: [
          {
            source: 'staged_file',
            referenceId: 'gemini-ref',
            name: 'reference.png',
            mimeType: 'image/png',
            size: local.png.length,
            bytes: new Uint8Array(local.png),
          },
        ],
      })
      const before = structuredClone(request)
      const summaries: Image2RequestSummary[] = []
      const input = prepared(request, 'google.gemini-images')
      input.execution.baseUrl = 'https://fixture.invalid/v1beta'
      await executePreparedImageRequest(
        gateway,
        input,
        'synthetic-only',
        { onRequestSummary: (summary) => summaries.push(summary) },
        local.fetch,
      )
      expect(request).toEqual(before)
      const wire = local.received.at(-1)
      if (!wire) throw new Error('Missing expected HTTP request')
      expect(wire.path).toBe('/v1beta/models/gemini-3-pro-image-preview:generateContent')
      expect(wire.body).toEqual({
        contents: [
          {
            role: 'user',
            parts: [
              { text: request.prompt },
              { inlineData: { mimeType: 'image/png', data: local.png.toString('base64') } },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { aspectRatio: '3:4', imageSize: '2K' },
        },
      })
      expect(summaries[0]).toMatchObject({
        size: '1536x2048',
        nativeImageConfig: { aspectRatio: '3:4', imageSize: '2K' },
        transport: { size: 'not_sent' },
      })
      expect(JSON.stringify(summaries)).not.toContain(request.prompt)
      expect(JSON.stringify(summaries)).not.toContain('synthetic-only')
    }
    expect(local.received).toHaveLength(2)
    expect(local.received[0]?.body).toEqual(local.received[1]?.body)
  })

  it.each(['mask', 'batch'] as const)('rejects Gemini %s before opening a network request', async (mode) => {
    const local = await receiver()
    const request = resolved({
      upstreamModel: 'gemini-3-pro-image-preview',
      ...(mode === 'batch'
        ? { count: 2 }
        : {
            mask: {
              source: 'staged_file' as const,
              referenceId: 'mask',
              name: 'mask.png',
              mimeType: 'image/png',
              size: local.png.length,
              bytes: new Uint8Array(local.png),
            },
            editMode: 'masked_edit' as const,
          }),
    })
    await expect(
      executePreparedImageRequest(
        gateway,
        prepared(request, 'google.gemini-images'),
        'synthetic-only',
        {},
        local.fetch,
      ),
    ).rejects.toBeInstanceOf(Error)
    expect(local.received).toHaveLength(0)
  })
})
