import { describe, expect, it } from 'vitest'

import { resolveMainImageSizingCapabilities } from './imageSizingCapabilities'

describe('resolveMainImageSizingCapabilities', () => {
  it('keeps Gemini ratio and tier intent distinct from a GPT exact pixel contract', () => {
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1536x2048', '2048x1536'], defaultSize2k: '1536x2048' }, 'google.gemini-images')).toEqual({
      ok: true, value: { supportedSizes: ['1536x2048', '2048x1536'], defaultSize2k: '1536x2048', sourceSizeContract: 'google-gemini-ratio-tier-v1' },
    })
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1024x1536'] }, 'google.gemini-images')).toMatchObject({ ok: false })
  })
  it('admits arbitrary source sizes only through the reviewed operation contract, not a model name', () => {
    const values = { supportedSizes: ['1024x1024'], sizingRevision: 'gpt-image-product-2026-09-10' }
    expect(resolveMainImageSizingCapabilities(values, 'openai.images')).toEqual({
      ok: true,
      value: { supportedSizes: ['1024x1024'], sourceSizeContract: 'gpt-image-2-arbitrary-v1' },
    })
    expect(resolveMainImageSizingCapabilities(values, 'minimax.images')).toEqual({
      ok: true,
      value: { supportedSizes: ['1024x1024'] },
    })
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1024x1024'], upstreamModel: 'gpt-image-2' })).toEqual(
      { ok: true, value: { supportedSizes: ['1024x1024'] } },
    )
  })
  it('accepts the documented 21:9 MiniMax size even though it reduces to 7:3', () => {
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1344x576'] }, 'minimax.images')).toEqual({
      ok: true,
      value: { supportedSizes: ['1344x576'] },
    })
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1344x584'] }, 'minimax.images')).toEqual({
      ok: false,
      code: 'image_sizing_capability_invalid',
    })
  })
  it('preserves only declared reviewed sizes and matching tier defaults', () => {
    expect(
      resolveMainImageSizingCapabilities({
        supportedSizes: ['1536x2048', '2880x3840'],
        defaultSize2k: '1536x2048',
        defaultSize4k: '2880x3840',
      }),
    ).toEqual({
      ok: true,
      value: {
        supportedSizes: ['1536x2048', '2880x3840'],
        defaultSize2k: '1536x2048',
        defaultSize4k: '2880x3840',
      },
    })
  })

  it.each([
    {},
    { supportedSizes: [] },
    { supportedSizes: ['1536x1008'] },
    { supportedSizes: ['1536x2048', '1536x2048'] },
    { supportedSizes: ['1536x2048'], defaultSize2k: '2048x2048' },
    { supportedSizes: ['1536x2048'], defaultSize2k: '2880x3840' },
  ])('fails closed for an incomplete or invalid model sizing declaration: %o', (values) => {
    expect(resolveMainImageSizingCapabilities(values)).toMatchObject({ ok: false })
  })

  it('accepts only documented MiniMax custom dimensions and aspect ratios declared by the capability', () => {
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1280x720', '1024x1024'] }, 'minimax.images')).toEqual(
      {
        ok: true,
        value: { supportedSizes: ['1280x720', '1024x1024'] },
      },
    )
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1000x900'] }, 'minimax.images')).toMatchObject({
      ok: false,
    })
  })

  it('uses a finite reviewed Ark size catalog and rejects unlisted values', () => {
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1024x1024'] }, 'volcengine.ark-images')).toEqual({
      ok: true,
      value: { supportedSizes: ['1024x1024'] },
    })
    expect(resolveMainImageSizingCapabilities({ supportedSizes: ['1280x720'] }, 'volcengine.ark-images')).toMatchObject(
      {
        ok: false,
      },
    )
  })

  it('projects exact adapter capability limits without treating native adapters as OpenAI edits', async () => {
    const { mainImageAdapterContract } = await import('./imageSizingCapabilities')

    expect(mainImageAdapterContract('minimax.images', 'image-01')).toMatchObject({
      supportsReferenceImage: true,
      supportsMaskedEdit: false,
      supportedQualities: [],
      supportedFormats: [],
      maxOutputCount: 9,
    })
    expect(mainImageAdapterContract('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628')).toMatchObject({
      supportsReferenceImage: true,
      supportsMaskedEdit: false,
      supportedQualities: [],
      supportedFormats: ['png', 'jpeg'],
      maxOutputCount: 1,
    })
    expect(mainImageAdapterContract('openai.images')).toMatchObject({
      maxOutputCount: 10,
      maxReferenceImages: 16,
    })
    expect(mainImageAdapterContract('google.gemini-images', 'gemini-3-pro-image-preview')).toMatchObject({
      supportsReferenceImage: true, supportsMaskedEdit: false, supportedQualities: [], supportedFormats: [],
      maxOutputCount: 1, maxReferenceImages: 14,
    })
  })
})

it('admits xhigh and max only for the four reviewed OpenAI2.5 image identities', async()=>{
 const {mainImageAdapterContract}=await import('./imageSizingCapabilities')
 for(const model of ['gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08']) expect(mainImageAdapterContract('openai.images',model)?.supportedQualities).toContain('max')
 for(const model of ['gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare-other']) expect(mainImageAdapterContract('openai.images',model)?.supportedQualities).not.toContain('xhigh')
 expect(mainImageAdapterContract('moyu.images','gpt-image-2')).toBeUndefined()
})
