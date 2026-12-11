import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Contracts'
import { imageCapabilityFingerprint } from './MainCoreRuntimeSupport'
import { createMainCoreImageProviderService } from './MainCoreImageProviderService'

describe('Image 2.5 frozen third-party connection encoding', () => {
  it.each([
    ['gpt-image-2.5-flare', 'chat'],
    ['gpt-image-2.5-sunburst', 'chat'],
    ['gpt-image-2.5-flare', 'workflow'],
    ['gpt-image-2.5-sunburst', 'workflow'],
  ] as const)('uses the exact multipart reference contract for %s / %s with one submission', async (model, surface) => {
    const parent = resolve(process.cwd(), '../../tmp/image25-third-party')
    await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'case-'))
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#287abc' } })
      .png()
      .toBuffer()
    const file = join(directory, 'original.png')
    await writeFile(file, bytes)
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      modelConfigId: 'image-config',
      providerProfileId: 'profile',
      providerConnectionId: 'image-connection',
      providerDefinitionId: 'third-party-compatible',
      mediaKind: 'image',
      adapterId: 'openai.images',
      contractVersion: 1,
      upstreamModel: model,
      credentialBindingId: 'fixture-credential',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://image-fixture.invalid/v1' },
      credentials: { apiKey: 'fixture-only-key' },
      capabilitySchemaId: 'capability.openai.images.v1',
      capabilityValues: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: true,
        imageEditEncoding: 'multipart',
        supportedSizes: ['2048x1536'],
        supportedQualities: ['auto', 'high'],
        supportedFormats: ['png'],
        maxOutputCount: 1,
      },
    }
    const fetch = vi.fn(async (url, init) => {
      expect(String(url)).toBe('https://image-fixture.invalid/v1/images/edits')
      expect(init?.body).toBeInstanceOf(FormData)
      const form = init?.body as FormData
      expect(form.get('model')).toBe(model)
      expect(form.get('size')).toBe('2048x1536')
      expect(form.get('quality')).toBe('high')
      expect(form.get('prompt')).toContain('strict 4:3 ratio')
      expect(form.get('prompt')).toContain('Requested resolution tier: 2K.')
      expect(form.get('prompt')).toContain('Target canvas dimensions: 2048x1536 pixels.')
      expect(form.get('prompt')).toContain('Image quality: high.')
      expect(String(form.get('prompt')).match(/Visual generation constraints:/gu)).toHaveLength(1)
      const image = form.get('image') ?? form.get('image[]')
      expect(image).toBeInstanceOf(Blob)
      expect(Buffer.from(await (image as Blob).arrayBuffer())).toEqual(bytes)
      expect(new Headers(init?.headers).has('Content-Type')).toBe(false)
      return Response.json({ data: [{ b64_json: bytes.toString('base64') }] })
    })
    const service = createMainCoreImageProviderService({
      dataStore: { read: vi.fn() },
      credentialStore: {} as never,
      resolveRuntimeBinding: async () => binding,
      providerFetch: fetch,
    })
    try {
      const prepared = await service.prepare(
        {
          providerProfileId: 'profile',
          modelConfigId: 'image-config',
          runtimeBinding: {
            modelConfigId: 'image-config',
            providerProfileId: 'profile',
            providerConnectionId: 'image-connection',
            adapterId: 'openai.images',
            contractVersion: 1,
            upstreamModel: model,
            capabilityFingerprint: imageCapabilityFingerprint(binding.capabilitySchemaId, binding.capabilityValues),
          },
          prompt: 'Use the original picture.',
          size: '2048x1536',
          parameterSelection: { aspectRatio: '4:3', resolutionTier: '2k' },
          quality: 'high',
          outputFormat: 'png',
          count: 1,
          referenceImages: [{ source: 'staged_file', referenceId: 'original-reference' }],
          origin:
            surface === 'chat'
              ? { kind: 'chat', workspaceItemId: 'chat' }
              : { kind: 'workflow', workflowId: 'workflow', nodeId: 'image', runId: 'run' },
        },
        {
          taskId: 'image25-reference',
          resolvedReferences: [
            {
              source: 'staged_file',
              referenceId: 'original-reference',
              name: 'original.png',
              mimeType: 'image/png',
              size: bytes.length,
              width: 16,
              height: 16,
              bytes,
              filePath: file,
            },
          ],
        },
      )
      expect(prepared.execution.imageEditEncoding).toBe('multipart')
      const originalTask = JSON.stringify(prepared.task)
      expect(prepared.task.request.prompt).toBe('Use the original picture.')
      await service.execute(prepared)
      expect(fetch).toHaveBeenCalledOnce()
      expect(JSON.stringify(prepared.task)).toBe(originalTask)
      expect(prepared.resolvedRequest.prompt).toBe('Use the original picture.')
      expect(JSON.stringify(prepared.task)).not.toContain('fixture-only-key')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
