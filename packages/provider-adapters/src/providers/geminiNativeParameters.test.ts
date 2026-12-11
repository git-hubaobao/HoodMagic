import { describe, expect, it, vi } from 'vitest'
import { buildGeminiImageGenerationRequestBody, buildGeminiInteractionsImageRequestBody, generateGeminiImage, generateGeminiInteractionsImage, type GeminiImageRequest } from './geminiImageProvider'
const base: GeminiImageRequest = { provider:{baseUrl:'https://generativelanguage.googleapis.com',apiKey:'synthetic'},model:'gemini-3.1-flash-image',prompt:'A blue ceramic cup',size:'1536x12288',aspectRatio:'1:8',resolutionTier:'4k' }
describe('native Gemini ratio and thinking serialization', () => {
  it.each(['minimal','high'] as const)('uses generateContent native camelCase for %s', thinkingLevel => {
    const body = buildGeminiImageGenerationRequestBody({...base,thinkingLevel})
    expect(body.generationConfig).toEqual({responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio:'1:8',imageSize:'4K'},thinkingConfig:{thinkingLevel}})
    expect(body).not.toHaveProperty('generation_config')
    expect(JSON.stringify(body)).not.toContain('1536x12288')
  })
  it.each(['minimal','high'] as const)('uses Interactions native snake_case for %s', thinkingLevel => {
    const body = buildGeminiInteractionsImageRequestBody({...base,thinkingLevel})
    expect(body.response_format).toEqual({type:'image',mime_type:'image/png',aspect_ratio:'1:8',image_size:'4K'})
    expect(body.generation_config).toEqual({thinking_level:thinkingLevel})
    expect(body).not.toHaveProperty('generationConfig')
    expect(body).not.toHaveProperty('response_modalities')
  })
  it('preserves default omission and Lite 1K with ten enumerated ratios', () => {
    expect(buildGeminiImageGenerationRequestBody(base).generationConfig).not.toHaveProperty('thinkingConfig')
    expect(buildGeminiInteractionsImageRequestBody(base)).not.toHaveProperty('generation_config')
    expect(buildGeminiInteractionsImageRequestBody({...base,model:'gemini-3.1-flash-lite-image',size:'896x1152',aspectRatio:'4:5',resolutionTier:'1k',thinkingLevel:'high'})).toMatchObject({response_format:{aspect_ratio:'4:5',image_size:'1K'},generation_config:{thinking_level:'high'}})
    expect(() => buildGeminiInteractionsImageRequestBody({...base,model:'gemini-3.1-flash-lite-image',resolutionTier:'1k'})).toThrow()
  })
  it.each(['gemini-3-pro-image-preview','gemini-2.5-flash-image'])('rejects thinking for unsupported exact model %s', model => {
    expect(() => buildGeminiImageGenerationRequestBody({...base,model,size:'1024x1024',aspectRatio:'1:1',resolutionTier:'1k',thinkingLevel:'high'})).toThrow()
  })
  it('rejects invalid effort and relay thought overrides before transport', () => {
    expect(() => buildGeminiImageGenerationRequestBody({...base,thinkingLevel:'medium' as never})).toThrow()
    expect(() => buildGeminiImageGenerationRequestBody({...base,transportProtocol:'third-party-generate-content',thinkingLevel:'high'})).toThrow()
  })
  it.each(['generateContent','interactions'] as const)('reports exact explicit native effort before %s fetch without enforcing returned pixels', async protocol => {
    const summaries: unknown[] = []
    const fetch = vi.fn(async () => protocol === 'interactions'
      ? Response.json({status:'completed',output_image:{mime_type:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWNYtfvMqt1nGCAUADziCMUJIqEUAAAAAElFTkSuQmCC'}})
      : Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWNYtfvMqt1nGCAUADziCMUJIqEUAAAAAElFTkSuQmCC'}}]}}]}))
    const result = await (protocol === 'interactions' ? generateGeminiInteractionsImage : generateGeminiImage)({...base,thinkingLevel:'high'},{fetch,onRequestSummary:summary => summaries.push(summary)})
    expect(summaries[0]).toMatchObject({nativeThinkingLevel:'high',nativeImageConfig:{aspectRatio:'1:8',imageSize:'4K'},transport:{size:'not_sent'}})
    expect(fetch).toHaveBeenCalledOnce()
    expect(result.requestSummary?.nativeThinkingLevel).toBe('high')
  })
})
