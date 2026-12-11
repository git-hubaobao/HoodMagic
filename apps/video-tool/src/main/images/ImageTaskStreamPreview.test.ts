import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createImageTaskStreamPreview } from './ImageTaskStreamPreview'
import { createBoundedProviderFetch } from './imageProviderService.transport'
import { sanitizeImageAdvancedOptions, imageAdvancedOptionKeys } from '@hoodmagic/image-core'
describe('Main streaming preview boundary', () => {
 it('fully decodes a bounded image and exposes only a small PNG thumbnail', async () => {
  const bytes = await sharp({ create: { width: 2048, height: 1024, channels: 4, background: '#42abcc' } }).png().toBuffer()
  const result = await createImageTaskStreamPreview({ b64Json: bytes.toString('base64'), outputIndex: 2, kind: 'completed_output' }, 1)
  expect(result).toMatchObject({width:512,height:256,outputIndex:2,sequence:1})
  expect(result.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  expect(Object.keys(result).sort()).toEqual(['dataUrl','height','kind','outputIndex','sequence','width'])
 })
 it('rejects URLs, corrupt bytes, excessive sequence and forged indices without network access', async () => {
  for (const candidate of [{url:'https://example.test/image.png',outputIndex:0,kind:'partial' as const}, {b64Json:'eA==',outputIndex:0,kind:'partial' as const}, {b64Json:'eA==',outputIndex:15,kind:'partial' as const}]) await expect(createImageTaskStreamPreview(candidate,1)).rejects.toThrow()
  await expect(createImageTaskStreamPreview({b64Json:'eA==',outputIndex:0,kind:'partial'},33)).rejects.toThrow()
 })
 it('does not buffer the entire SSE response before returning the first event', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const raw = new Response(new ReadableStream<Uint8Array>({start(value){controller=value}}),{headers:{'content-type':'text/event-stream'}})
  const fetch = vi.fn(async()=>raw)
  const bounded = await createBoundedProviderFetch(fetch,12,true)('https://api.openai.com/v1/images/generations')
  const reader=bounded.body!.getReader()
  controller.enqueue(new TextEncoder().encode('first'))
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('first')
  controller.enqueue(new TextEncoder().encode('more'))
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('more')
  controller.enqueue(new Uint8Array(4))
  await expect(reader.read()).rejects.toMatchObject({code:'image_provider_response_too_large'})
 })
 it('cancels the upstream body when downstream parsing stops', async () => {
  const cancel=vi.fn()
  const raw=new Response(new ReadableStream({cancel}),{headers:{'content-type':'text/event-stream'}})
  const bounded=await createBoundedProviderFetch(async()=>raw,100,true)('https://api.openai.com')
  await bounded.body!.cancel()
  expect(cancel).toHaveBeenCalledOnce()
 })
 it('requires exact reviewed stream options and compatible partial counts', () => {
  expect(imageAdvancedOptionKeys('openai.images','gpt-image-2',false)).toContain('partialImages')
  expect(imageAdvancedOptionKeys('volcengine.ark-images','doubao-seedream-4-5-251128',true)).toContain('stream')
  expect(imageAdvancedOptionKeys('volcengine.ark-images','doubao-seedream-5-0-pro-260628',true)).not.toContain('stream')
  expect(imageAdvancedOptionKeys('moyu.images','gpt-image-2',false)).not.toContain('stream')
  expect(sanitizeImageAdvancedOptions({stream:true,partialImages:3})).toEqual({stream:true,partialImages:3})
  for(const value of [{partialImages:1},{stream:false,partialImages:0},{stream:true,partialImages:4},{stream:true,partialImages:1.5},{stream:true,layerDecomposition:true}]) expect(()=>sanitizeImageAdvancedOptions(value)).toThrow()
 })
})
