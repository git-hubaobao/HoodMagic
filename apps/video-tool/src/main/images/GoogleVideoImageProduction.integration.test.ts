import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CreateImageTaskRequest } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMainCoreImageProviderService } from '../bootstrap/MainCoreImageProviderService'
import { GoogleImageVideoInputService } from '../media/GoogleImageVideoInputService'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import { googleGeminiImageCapabilities } from '../media/registry/googleGeminiImageContract'
import { cloneImageTask, toPublicImageTaskRequest } from './imageTaskCoordinatorContracts'

const receiptId = '37f8e64e-0121-43d1-adef-427e912f02ed'
const root = 'https://generativelanguage.googleapis.com'
const directories: string[] = []
let image: Buffer
beforeAll(async () => {
  image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#aabbcc' } })
    .png()
    .toBuffer()
})
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})
async function fixture(model = 'gemini-3.1-flash-image') {
  const directory = await mkdtemp(join(tmpdir(), 'google-video-image-production-'))
  directories.push(directory)
  let binding: MainOnlyResolvedProviderRuntimeBinding = {
    modelConfigId: 'model',
    providerProfileId: 'profile',
    providerConnectionId: 'connection',
    providerDefinitionId: 'google',
    adapterId: 'google.gemini-interactions',
    contractVersion: 1,
    mediaKind: 'image',
    upstreamModel: model,
    endpointSchemaId: 'endpoint.google-gemini.v1',
    endpointConfig: { baseUrl: root },
    credentials: { apiKey: 'synthetic-only' },
    capabilitySchemaId: 'capability.google.gemini-interactions.v1',
    capabilityValues: googleGeminiImageCapabilities(model, 'interactions'),
  }
  const filesRequest = vi.fn(async () => {
    throw new Error('YouTube attachment must not call Files or upload bytes.')
  })
  const resources = new GoogleImageVideoInputService({
    dataDirectory: directory,
    httpClient: { request: filesRequest },
    resolveRuntimeBinding: async () => binding,
  })
  await resources.attach({
    modelConfigId: 'model',
    requestId: receiptId,
    url: 'https://youtu.be/dQw4w9WgXcQ',
    confirmed: true,
  })
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({
      status: 'completed',
      steps: [
        { type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: image.toString('base64') }] },
      ],
    }),
  )
  const resolveVideoInput = vi.fn(resources.resolve.bind(resources))
  const service = createMainCoreImageProviderService({
    dataStore: { read: vi.fn() },
    credentialStore: {} as never,
    resolveRuntimeBinding: async () => binding,
    providerFetch: fetch,
    resolveVideoInput,
  })
  const request: CreateImageTaskRequest = {
    providerProfileId: 'profile',
    modelConfigId: 'model',
    prompt: 'Draw the key scene.',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    parameterSelection: { aspectRatio: '1:1', resolutionTier: '1k' },
    advancedOptions: { videoInputReceipt: receiptId },
    origin: { kind: 'chat', workspaceItemId: 'workspace' },
  }
  return {
    service,
    resources,
    request,
    fetch,
    filesRequest,
    resolveVideoInput,
    rotateKey: () => {
      binding = { ...binding, credentials: { apiKey: 'rotated-only' } }
    },
  }
}

describe('official video-to-image through Main resource, frozen task and native transport', () => {
  it.each(['gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image'])(
    'executes %s with one explicit scoped video on Chat and Canvas without uploading history',
    async (model) => {
      for (const surface of ['chat', 'workflow'] as const) {
        const f = await fixture(model)
        const request: CreateImageTaskRequest = {
          ...f.request,
          origin:
            surface === 'chat'
              ? { kind: 'chat', workspaceItemId: 'workspace' }
              : { kind: 'workflow', workflowId: 'workflow', nodeId: 'node', runId: 'run' },
        }
        const prepared = await f.service.prepare(request, { taskId: surface + '-video-input', resolvedReferences: [] })
        expect(prepared.task.request.generationMode).toBe('video_to_image')
        const restored = cloneImageTask(JSON.parse(JSON.stringify(prepared.task)))
        const resumed = await f.service.prepare(toPublicImageTaskRequest(restored), {
          taskId: restored.id,
          resolvedReferences: [],
        })
        const result = await f.service.execute(resumed)
        expect(f.resolveVideoInput).toHaveBeenCalledWith(
          'model',
          receiptId,
          { providerConnectionId: 'connection', apiKey: 'synthetic-only', baseUrl: root },
          undefined,
        )
        expect(f.filesRequest).not.toHaveBeenCalled()
        expect(f.fetch).toHaveBeenCalledOnce()
        const [url, init] = f.fetch.mock.calls[0]!
        expect(String(url)).toBe(root + '/v1beta/interactions')
        expect(JSON.parse(String(init?.body))).toEqual({
          model,
          input: [
            { type: 'video', uri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', mime_type: 'video/mp4' },
            { type: 'text', text: request.prompt },
          ],
          response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '1:1', image_size: '1K' },
          store: false,
        })
        expect(result.requestSummary).toMatchObject({ mode: 'video_to_image', imageCount: 0, hasMask: false })
        expect(JSON.stringify(restored)).not.toMatch(/synthetic-only|youtube|https:|files\//)
        expect(restored.request.advancedOptions).toEqual({ videoInputReceipt: receiptId })
      }
    },
  )
  it('rejects a deleted receipt before the generation POST and never recreates it', async () => {
    const f = await fixture()
    const prepared = await f.service.prepare(f.request, { taskId: 'deleted-source', resolvedReferences: [] })
    await f.resources.delete('model', receiptId, true)
    await expect(f.service.execute(prepared)).rejects.toThrow()
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.filesRequest).not.toHaveBeenCalled()
    expect((await f.resources.list('model'))[0]?.status).toBe('deleted')
  })
  it('does not rebind a frozen receipt when the account key changes', async () => {
    const f = await fixture()
    const prepared = await f.service.prepare(f.request, { taskId: 'changed-account', resolvedReferences: [] })
    f.rotateKey()
    await expect(f.service.execute(prepared)).rejects.toThrow()
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.filesRequest).not.toHaveBeenCalled()
  })
})
