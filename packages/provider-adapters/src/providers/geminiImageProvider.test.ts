import { describe, expect, it, vi } from 'vitest'
import {
  buildGeminiImageGenerationRequestBody,
  type GeminiImageRequest,
  generateGeminiImage,
  generateGeminiInteractionsImage,
  buildGeminiInteractionsImageRequestBody,
  getGeminiImageGenerationUrl,
} from './geminiImageProvider'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII='
const request: GeminiImageRequest = {
  provider: { baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'fixture-secret' },
  model: 'gemini-3-pro-image-preview',
  prompt: 'A teapot on a table.',
  size: '1536x2048',
  aspectRatio: '3:4',
  resolutionTier: '2k',
  n: 1,
}
const response = () =>
  Response.json({
    candidates: [{ content: { parts: [{ text: 'A teapot.' }, { inlineData: { mimeType: 'image/png', data: png } }] } }],
  })

describe('Gemini native image contract', () => {
  it.each([
    ['3:4', '2k', '2K'],
    ['4:3', '4k', '4K'],
    ['4:5', '2k', '2K'],
    ['5:4', '2k', '2K'],
  ] as const)(
    'sends %s / %s native controls without pixel or OpenAI fields',
    async (aspectRatio, resolutionTier, tier) => {
      const fetch = vi.fn(async (input, init) => {
        expect(String(input)).toBe(
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:generateContent',
        )
        expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('fixture-secret')
        expect(new Headers(init?.headers).has('authorization')).toBe(false)
        expect(init?.redirect).toBe('error')
        expect(JSON.parse(String(init?.body))).toEqual({
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio, imageSize: tier } },
        })
        return response()
      })
      const result = await generateGeminiImage({ ...request, aspectRatio, resolutionTier }, { fetch })
      expect(result.images[0]?.b64Json).toBe(png)
      expect(result.requestSummary).toMatchObject({
        size: '1536x2048',
        transport: { size: 'not_sent' },
        nativeImageConfig: { aspectRatio, imageSize: tier },
        returnedImageCount: 1,
      })
      expect(fetch).toHaveBeenCalledTimes(1)
    },
  )

  it('uses inlineData references unchanged without image names or mask fields', () => {
    const body = buildGeminiImageGenerationRequestBody({
      ...request,
      images: [{ name: 'private.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }],
    })
    expect(body.contents[0]?.parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: png } })
    expect(JSON.stringify(body)).not.toContain('private.png')
  })

  it.each([
    { n: 2 },
    { quality: 'low' },
    { outputFormat: 'png' },
    { mask: {} },
    { model: 'gemini-2.5-flash-image' },
    { aspectRatio: 'auto' },
    { aspectRatio: '1:4' },
    { aspectRatio: '8:1' },
  ])('rejects unsupported input before submitting: %o', async (patch) => {
    const fetch = vi.fn()
    await expect(generateGeminiImage({ ...request, ...patch } as GeminiImageRequest, { fetch })).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([400, 429, 500, 302])('does not retry or redirect status %s', async (status) => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { message: 'private upstream details' } },
        { status, headers: { location: 'https://other.example' } },
      ),
    )
    await expect(generateGeminiImage(request, { fetch })).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('preserves unknown submission semantics without retry', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('network unknown')
    })
    await expect(generateGeminiImage(request, { fetch })).rejects.toMatchObject({ code: 'image2_transport_error' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    { candidates: [] },
    { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'bad!' } }] } }] },
    { candidates: [{ content: { parts: [{ text: 'blocked' }] } }] },
  ])('rejects missing/invalid image responses', async (body) => {
    await expect(generateGeminiImage(request, { fetch: async () => Response.json(body) })).rejects.toThrow()
  })

  it('does not publish intermediate thought images', async () => {
    const result = await generateGeminiImage(request, {
      fetch: async () =>
        Response.json({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, inlineData: { mimeType: 'image/png', data: png } },
                  { inlineData: { mimeType: 'image/png', data: png } },
                ],
              },
            },
          ],
        }),
    })
    expect(result.images).toHaveLength(1)
  })

  it('retains safe native request evidence on malformed outputs without provider text', async () => {
    await expect(
      generateGeminiImage(request, { fetch: async () => Response.json({ private: 'fixture-secret', candidates: [] }) }),
    ).rejects.toMatchObject({
      code: 'gemini_image_output_count_invalid',
      requestSummary: { httpStatus: 200, nativeImageConfig: { aspectRatio: '3:4', imageSize: '2K' } },
    })
  })

  it('normalizes the documented version root and rejects misleading endpoints', () => {
    expect(getGeminiImageGenerationUrl('https://gateway.example/v1beta/', 'gemini-3-pro-image-preview')).toBe(
      'https://gateway.example/v1beta/models/gemini-3-pro-image-preview:generateContent',
    )
    for (const base of ['http://gateway.example', 'https://gateway.example/v1', 'https://gateway.example/?key=secret'])
      expect(() => getGeminiImageGenerationUrl(base, request.model)).toThrow()
  })
})


describe('separate Interactions image protocol',()=>{
  it.each([
    ['generateContent','gemini-2.5-flash-image',3],
    ['generateContent','gemini-3-pro-image-preview',14],
    ['generateContent','gemini-3.1-flash-image',14],
    ['interactions','gemini-3-pro-image-preview',14],
    ['interactions','gemini-3.1-flash-image',14],
    ['interactions','gemini-3.1-flash-lite-image',14],
  ] as const)('%s %s preserves all %s native references and rejects overflow before HTTP',async(protocol,model,limit)=>{
    const images=Array.from({length:limit},(_,index)=>({name:`image-${index}.png`,mimeType:'image/png',buffer:Buffer.from(`distinct-image-${index}`)}))
    const input={...request,model,resolutionTier:'1k' as const,images}
    const build=protocol==='interactions'?buildGeminiInteractionsImageRequestBody:buildGeminiImageGenerationRequestBody
    const body=build(input)
    const encoded='input' in body?body.input.slice(1).map(part=>'data' in part?part.data:undefined):body.contents[0]!.parts.slice(1).map(part=>'inlineData' in part?part.inlineData.data:undefined)
    expect(encoded).toEqual(images.map(image=>image.buffer.toString('base64')))
    const fetch=vi.fn()
    const generate=protocol==='interactions'?generateGeminiInteractionsImage:generateGeminiImage
    await expect(generate({...input,images:[...images,images[0]!]},{fetch})).rejects.toMatchObject({code:'gemini_image_reference_limit'})
    expect(fetch).not.toHaveBeenCalled()
  })
  it('preserves ordered inline reference bytes and snake case semantic fields',()=>{
    const body=buildGeminiInteractionsImageRequestBody({...request,model:'gemini-3.1-flash-lite-image',resolutionTier:'1k',images:[{name:'source.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')}]})
    expect(body.input).toEqual([{type:'text',text:request.prompt},{type:'image',data:png,mime_type:'image/png'}])
    expect(body.response_format).toEqual({type:'image',mime_type:'image/png',aspect_ratio:'3:4',image_size:'1K'})
    expect(body).not.toHaveProperty('generation_config')
    expect(body).not.toHaveProperty('response_modalities')
    expect(body.store).toBe(false)
  })
  it.each([400,429,500])('does not fallback or resubmit Interactions HTTP %s',async status=>{
    const fetch=vi.fn(async(_input: unknown)=>Response.json({error:{message:'fixture'}},{status}))
    await expect(generateGeminiInteractionsImage({...request,model:'gemini-3.1-flash-lite-image',resolutionTier:'1k'},{fetch})).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(String(fetch.mock.calls[0]?.[0])).not.toContain(':generateContent')
  })
  it('refuses unknown acceptance and incomplete images without automatic polling or resubmission',async()=>{
    const fetch=vi.fn(async()=>Response.json({id:'opaque',status:'in_progress'}))
    await expect(generateGeminiInteractionsImage({...request,model:'gemini-3.1-flash-lite-image',resolutionTier:'1k'},{fetch})).rejects.toMatchObject({code:'gemini_interaction_not_completed'})
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('never maps Lite to generateContent or 2.5 to Interactions',async()=>{
    const fetch=vi.fn()
    await expect(generateGeminiImage({...request,model:'gemini-3.1-flash-lite-image',resolutionTier:'1k'},{fetch})).rejects.toThrow()
    await expect(generateGeminiInteractionsImage({...request,model:'gemini-2.5-flash-image',resolutionTier:'1k'},{fetch})).rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('current native Interactions image output',()=>{
  it.each(['output_image','steps'])('decodes documented %s without content protocol fallback',async(shape)=>{
    const fetch=vi.fn(async(_input:unknown,init?:RequestInit)=>{
      expect(JSON.parse(String(init?.body))).toMatchObject({model:'gemini-3-pro-image',response_format:{type:'image',mime_type:'image/png',aspect_ratio:'3:4',image_size:'2K'},store:false})
      return Response.json({status:'completed',...(shape==='output_image'?{output_image:{data:png,mime_type:'image/png'}}:{steps:[{type:'model_output',content:[{type:'text',text:'result'},{type:'image',data:png,mime_type:'image/png'}]}]})})
    })
    expect((await generateGeminiInteractionsImage({...request,model:'gemini-3-pro-image'},{fetch})).images[0]?.b64Json).toBe(png)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

it('rejects non-1K Lite image tiers before HTTP according to the current native guide',async()=>{const fetch=vi.fn();for(const resolutionTier of ['512px','2k','4k'] as const)await expect(generateGeminiInteractionsImage({...request,model:'gemini-3.1-flash-lite-image',resolutionTier},{fetch})).rejects.toMatchObject({code:'gemini_image_intent_invalid'});expect(fetch).not.toHaveBeenCalled()})

describe('explicit official native video-to-image',()=>{
 it.each(['gemini-3.1-flash-image','gemini-3.1-flash-lite-image'])('compiles %s with one verified video and never OpenAI fields',async model=>{
  const video={uri:'https://generativelanguage.googleapis.com/v1beta/files/owned-file',mimeType:'video/mp4' as const}
  const fetch=vi.fn(async(_input,init)=>{expect(JSON.parse(String(init?.body))).toEqual({model,input:[{type:'video',uri:video.uri,mime_type:'video/mp4'},{type:'text',text:request.prompt}],response_format:{type:'image',mime_type:'image/png',aspect_ratio:'3:4',image_size:'1K'},store:false});return Response.json({status:'completed',output_image:{mime_type:'image/png',data:png}})})
  const result=await generateGeminiInteractionsImage({...request,model,resolutionTier:'1k',verifiedVideoInput:video},{fetch})
  expect(result.requestSummary?.mode).toBe('video_to_image');expect(fetch).toHaveBeenCalledTimes(1)
 })
 it('rejects video on generateContent, unreviewed URLs, relay roots and mixed image references before HTTP',async()=>{
  const base={...request,model:'gemini-3.1-flash-image',resolutionTier:'1k' as const,verifiedVideoInput:{uri:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',mimeType:'video/mp4' as const}}
  expect(()=>buildGeminiImageGenerationRequestBody(base)).toThrow()
  for(const patch of [{provider:{...request.provider,baseUrl:'https://relay.example'}},{verifiedVideoInput:{...base.verifiedVideoInput,uri:'https://example.com/video.mp4'}},{images:[{name:'x.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')}]}]){
   const fetch=vi.fn();await expect(generateGeminiInteractionsImage({...base,...patch},{fetch})).rejects.toThrow();expect(fetch).not.toHaveBeenCalled()
  }
 })
})
