import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { ImageArtifactStore } from '../images/imageArtifactStore'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Contracts'
import { createMinimalImageProviderProbe, MINIMAL_IMAGE_PROBE_PROMPT } from './MinimalImageProviderProbe'

const binding: MainOnlyResolvedProviderRuntimeBinding = {
  modelConfigId: 'model-fixture',
  providerProfileId: 'profile-fixture',
  providerConnectionId: 'connection-fixture',
  adapterId: 'openai.images',
  contractVersion: 1,
  mediaKind: 'image',
  upstreamModel: 'gpt-image-2',
  endpointSchemaId: 'endpoint.openai.v1',
  endpointConfig: { baseUrl: 'https://fixture.example/v1' },
  credentials: { apiKey: 'fixture-key' },
  capabilitySchemaId: 'fixture',
  capabilityValues: {},
  transport: {
    endpoint: 'https://fixture.example/v1',
    headers: { Authorization: 'Bearer fixture-key' },
    endpointResolverId: 'fixture',
    authenticationStrategyId: 'fixture',
  },
}
const setup = (fetch: typeof globalThis.fetch) => {
  const persist = vi.fn(async (_taskId: string, _index: number, _image: { b64Json?: string }) => ({
    id: 'artifact-fixture',
  }))
  const reserveAttempt = vi.fn(async () => {})
  const recordEvidence = vi.fn(async () => {})
  const run = createMinimalImageProviderProbe({
    resolveRuntimeBinding: async () => binding,
    transportPolicy: { fetch },
    artifactStore: { persist } as unknown as Pick<ImageArtifactStore, 'persist'>,
    reserveAttempt,
    recordEvidence,
  })
  return { run, persist, reserveAttempt, recordEvidence }
}

describe('independent Main image probe (offline fixtures only)', () => {
  it.each([
    [1536, 2048, true],
    [1254, 1254, false],
  ])('decodes and saves untouched %sx%s bytes', async (width, height, exactSize) => {
    const bytes = await sharp({ create: { width, height, channels: 3, background: 'white' } })
      .png()
      .toBuffer()
    const fetch = vi.fn<typeof globalThis.fetch>(async (target, init) => {
      expect(String(target)).toBe('https://fixture.example/v1/images/generations')
      expect(JSON.parse(String(init?.body))).toEqual({
        model: 'gpt-image-2',
        prompt: MINIMAL_IMAGE_PROBE_PROMPT,
        size: '1536x2048',
        n: 1,
      })
      expect(init?.redirect).toBe('error')
      return Response.json(
        { size: `${width}x${height}`, quality: 'auto', data: [{ b64_json: bytes.toString('base64') }] },
        { headers: { 'x-request-id': 'request-fixture' } },
      )
    })
    const tool = setup(fetch)
    const result = await tool.run('model-fixture', '1536x2048')
    expect(result).toMatchObject({
      status: 'decoded',
      actualWidth: width,
      actualHeight: height,
      exactSize,
      artifactId: 'artifact-fixture',
    })
    expect(tool.persist.mock.calls[0]?.[2]).toEqual({ b64Json: bytes.toString('base64') })
    expect(JSON.stringify(result)).not.toMatch(/fixture-key|fixture\.example|b64_json|Authorization/u)
    expect(tool.reserveAttempt.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[0] ?? 0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry unknown submission or leak transport error details', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new Error('https://private.example secret')
    })
    const tool = setup(fetch)
    const result = await tool.run('model-fixture', '1024x1536')
    expect(result.status).toBe('submission_unknown')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(tool.persist).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toMatch(/private|secret/u)
  })

  it('sends the supplied third-party documented portrait size without extra fields', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_target, init) => {
      expect(JSON.parse(String(init?.body))).toEqual({
        model: 'gpt-image-2',
        prompt: MINIMAL_IMAGE_PROBE_PROMPT,
        size: '1024x1792',
        n: 1,
      })
      return Response.json({}, { status: 400 })
    })
    const result = await setup(fetch).run('model-fixture', '1024x1792')
    expect(result.status).toBe('http_error')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    Response.json({ data: [{ b64_json: 'YmFk' }] }),
    Response.json({ error: { message: 'secret' } }, { status: 429 }),
  ])('does not retry or save bad/provider-error responses', async (response) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => response)
    const tool = setup(fetch)
    const result = await tool.run('model-fixture', '1536x2048')
    expect(['http_error', 'invalid_response']).toContain(result.status)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(tool.persist).not.toHaveBeenCalled()
  })

  it('respects a rejected shared attempt budget without submitting', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const tool = setup(fetch)
    tool.reserveAttempt.mockRejectedValueOnce(new Error('budget_exhausted'))
    await expect(tool.run('model-fixture', '1536x2048')).rejects.toThrow('budget_exhausted')
    expect(fetch).not.toHaveBeenCalled()
  })
})
