import { Buffer } from 'node:buffer'
import { fetchImage2, normalizeImages, readJsonResponse, toAdapterError } from '../image2/response'
import { Image2AdapterError, type Image2GenerateRequest, type Image2GenerateResult, type Image2RequestOptions, type Image2EditImage } from '../image2/types'
import { asRecord, assertProviderImageBaseUrl, assertProviderImageRequest, createProviderImageRequestSummary } from './imageGenerationContract'

export const BAILIAN_IMAGE_MODELS = ['qwen-image-3.0-pro', 'qwen-image-3.0', 'qwen-image-2.1-pro', 'qwen-image-2.1-turbo', 'wan2.7-image-pro', 'wan2.7-image'] as const
export type BailianImageRequest = Image2GenerateRequest & {
  images?: readonly Image2EditImage[]
  seed?: number
  watermark?: boolean
  negativePrompt?: string
  promptExtend?: boolean
  promptExtendMode?: 'direct' | 'agent'
  thinking?: boolean
  sequential?: boolean
  colorPalette?: readonly Readonly<{ hex: string; ratio: number }>[]
  boundingBoxes?: readonly (readonly (readonly number[])[])[]
}
const fail = (code: string, message: string): never => { throw new Image2AdapterError({ code, message }) }
export const getBailianImageGenerationUrl = (baseUrl: string): string => {
  const url = assertProviderImageBaseUrl(baseUrl, 'bailian_image_base_url_invalid', 'Bailian requires an official HTTPS service root.')
  const official = ['dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com','dashscope-us.aliyuncs.com'].includes(url.hostname) || /^[a-z0-9-]+\.(cn-beijing|ap-southeast-1|us-east-1|eu-central-1|ap-northeast-1)\.maas\.aliyuncs\.com$/u.test(url.hostname)
  if (!official || url.port || !['','/api/v1','/compatible-mode/v1'].includes(url.pathname.replace(/\/$/u,''))) fail('bailian_image_base_url_invalid', 'Use the matching regional Bailian service root.')
  url.pathname = '/api/v1/services/aigc/multimodal-generation/generation'
  return url.toString()
}
export const buildBailianImageGenerationRequestBody = (request: BailianImageRequest) => {
  const { model, prompt, size } = assertProviderImageRequest((({ images: _images, ...rest }) => rest)(request), 'bailian')
  if (!(BAILIAN_IMAGE_MODELS as readonly string[]).includes(model)) fail('bailian_image_model_unsupported', 'This exact Bailian image model is not reviewed.')
  const wan = model.startsWith('wan2.7')
  const images = request.images ?? []
  const maxReferences = wan ? 9 : model.startsWith('qwen-image-2.1') ? 10 : 3
  if (images.length > maxReferences) fail('bailian_image_reference_limit', 'Too many reference images for this exact model.')
  const maxPixels = model === 'wan2.7-image-pro' && !images.length && !request.sequential ? 4096 ** 2 : 2048 ** 2
  if (size.width * size.height < (wan ? 768 : 512) ** 2 || size.width * size.height > maxPixels || size.width / size.height < 1/8 || size.width / size.height > 8) fail('bailian_image_size_invalid', 'Bailian output dimensions exceed the operation limit.')
  if (request.quality !== undefined || (request.outputFormat !== undefined && request.outputFormat !== 'png') || request.responseFormat !== undefined) fail('bailian_image_parameter_unsupported', 'Bailian returns PNG URLs and does not accept these delivery or quality parameters.')
  const n = request.n ?? 1
  if (!Number.isInteger(n) || n < 1 || n > (wan ? request.sequential ? 12 : 4 : 6)) fail('bailian_image_count_invalid', 'Bailian output count is invalid.')
  if (wan && (request.promptExtend !== undefined || request.promptExtendMode !== undefined)) fail('bailian_image_parameter_unsupported', 'Prompt extension parameters require Qwen Image.')
  if (request.promptExtendMode !== undefined && (!['direct','agent'].includes(request.promptExtendMode) || (images.length > 0 && request.promptExtendMode === 'agent'))) fail('bailian_image_parameter_unsupported', 'Agent prompt extension only supports text-to-image.')
  if (request.thinking !== undefined && ((wan && (images.length > 0 || request.sequential)) || (!wan && request.promptExtend === false))) fail('bailian_image_parameter_unsupported', 'Thinking is unavailable for this operation.')
  if (request.sequential && !wan) fail('bailian_image_parameter_unsupported', 'Sequential generation requires Wan 2.7.')
  if (request.negativePrompt !== undefined && !model.startsWith('qwen-image-3.0')) fail('bailian_image_parameter_unsupported', 'Negative prompts require Qwen Image 3.0.')
  if (request.seed !== undefined && (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 2147483647)) fail('bailian_image_seed_invalid', 'Seed must be between 0 and 2147483647.')
  if (prompt.length > (wan ? 5000 : 18000)) fail('bailian_image_prompt_invalid', 'The prompt exceeds the model limit.')
  const content: ({ image: string } | { text: string })[] = images.map(image => {
    const bytes = Buffer.from(image.buffer instanceof Uint8Array ? image.buffer : new Uint8Array(image.buffer))
    if (!['image/png','image/jpeg','image/webp'].includes(image.mimeType) || !bytes.length || bytes.length > (wan ? 20 : 10) * 1024 * 1024) fail('bailian_image_reference_invalid', 'Reference image exceeds the documented format or size limit.')
    return { image: `data:${image.mimeType};base64,${bytes.toString('base64')}` }
  })
  content.push({ text: prompt })
  if (request.boundingBoxes && (!wan || request.boundingBoxes.length !== images.length || request.boundingBoxes.some(boxes => boxes.length > 2 || boxes.some(box => box.length !== 4 || box.some(x => !Number.isSafeInteger(x) || x < 0) || box[0]! >= box[2]! || box[1]! >= box[3]!)))) fail('bailian_image_boxes_invalid', 'Wan bounding boxes must match the input images and contain valid pixel coordinates.')
  const palette = request.colorPalette
  if (palette && (!wan || request.sequential || palette.length < 3 || palette.length > 10 || palette.some(color => !/^#[a-fA-F0-9]{6}$/u.test(color.hex) || !Number.isFinite(color.ratio) || color.ratio <= 0 || color.ratio > 100 || Math.abs(color.ratio * 100 - Math.round(color.ratio * 100)) > 1e-8) || Math.round(palette.reduce((sum, color) => sum + color.ratio * 100, 0)) !== 10000)) fail('bailian_image_palette_invalid', 'Wan color palettes require three to ten HEX colors totaling exactly 100 percent, outside sequential mode.')
  return {
    model, input: { messages: [{ role: 'user', content }] },
    parameters: {
      size: request.size.replace('x','*'), n,
      ...(request.seed !== undefined ? { seed: request.seed } : {}),
      ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
      ...(request.negativePrompt !== undefined ? { negative_prompt: request.negativePrompt } : {}),
      ...(request.promptExtend !== undefined ? { prompt_extend: request.promptExtend } : {}),
      ...(request.promptExtendMode !== undefined ? { prompt_extend_mode: request.promptExtendMode } : {}),
      ...(request.thinking !== undefined ? { [wan ? 'thinking_mode' : 'enable_thinking']: request.thinking } : {}),
      ...(wan ? { enable_sequential: request.sequential ?? false } : {}),
      ...(request.boundingBoxes ? { bbox_list: request.boundingBoxes } : {}),
      ...(palette ? { color_palette: palette.map(color => ({ hex: color.hex, ratio: color.ratio.toFixed(2) + '%' })) } : {}),
    },
  }
}
export const generateBailianImage = async (request: BailianImageRequest, options: Image2RequestOptions = {}): Promise<Image2GenerateResult> => {
  const endpoint = getBailianImageGenerationUrl(request.provider.baseUrl)
  const body = buildBailianImageGenerationRequestBody(request)
  const requestSummary = { ...createProviderImageRequestSummary(request, endpoint), imageCount: request.images?.length ?? 0 }
  const response = await fetchImage2(endpoint, {
    method: 'POST', redirect: 'error',
    headers: { Authorization: `Bearer ${request.provider.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, requestSummary, { ...options, fetch: (input, init) => (options.fetch ?? globalThis.fetch)(input, { ...init, redirect: 'error' }) })
  const payload = asRecord(readJsonResponse(response, requestSummary))
  if (response.status < 200 || response.status >= 300 || payload.code) throw toAdapterError(response, payload, requestSummary, request.provider.apiKey, endpoint)
  const output = asRecord(payload.output)
  const choices = Array.isArray(output.choices) ? output.choices : []
  const urls = choices.flatMap(choice => {
    const content = asRecord(asRecord(choice).message).content
    return Array.isArray(content) ? content.flatMap(item => typeof asRecord(item).image === 'string' ? [{ url: asRecord(item).image }] : []) : []
  })
  if (!urls.length) fail('bailian_image_empty_result', 'Bailian returned no image outputs.')
  return { images: normalizeImages({ data: urls }), request: { model: request.model, size: request.size, n: request.n ?? 1, outputFormat: 'png' }, requestSummary }
}
