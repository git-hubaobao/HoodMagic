import { Buffer } from 'node:buffer'
import { Image2AdapterError, type Image2EditImage, type Image2GenerateRequest, type Image2RequestOptions } from '../image2/types'
import { executeKlingImageTask } from './klingImageProvider'
import { asRecord } from './imageGenerationContract'
/** Internal service keys, NOT model names. These endpoints do not accept model_name. */
export const KLING_IMAGE_SERVICE_KEYS = ['image-expand', 'subject-completion'] as const
export type KlingImageServiceRequest = Image2GenerateRequest & {
  images: readonly Image2EditImage[]
  expansionUp?: number; expansionDown?: number; expansionLeft?: number; expansionRight?: number
  watermark?: boolean
}
const invalid = (message: string): never => { throw new Image2AdapterError({ code: 'kling_image_service_parameter_invalid', message }) }
export const buildKlingImageServiceRequest = (request: KlingImageServiceRequest) => {
  if (!(KLING_IMAGE_SERVICE_KEYS as readonly string[]).includes(request.model)) invalid('Unknown image service identity.')
  if (request.images.length !== 1) invalid('This service requires exactly one reference image.')
  const image = request.images[0]!
  const bytes = Buffer.from(image.buffer instanceof Uint8Array ? image.buffer : new Uint8Array(image.buffer))
  if (!['image/png','image/jpeg'].includes(image.mimeType) || !bytes.length || bytes.length > 10 * 1024 * 1024) invalid('A PNG/JPEG reference under 10 MB is required.')
  if (request.quality !== undefined || request.outputFormat !== undefined || request.responseFormat !== undefined) invalid('Output format, quality and dimensions are defined by the service.')
  const encoded = bytes.toString('base64')
  if (request.model === 'subject-completion') {
    if (request.prompt.trim() || (request.n ?? 1) !== 1 || request.watermark !== undefined || [request.expansionUp, request.expansionDown, request.expansionLeft, request.expansionRight].some(value => value !== undefined)) invalid('Subject completion accepts only a frontal image, not prompt/count/expansion controls.')
    return { operation: 'kling-subject-completion', path: '/v1/general/ai-multi-shot', body: { element_frontal_image: encoded },
      decodeImages: (images: unknown[]) => {
        if (images.length > 3) invalid('Unexpected subject completion result groups.')
        const outputs = images.flatMap((entry, group) => {
          const record = asRecord(entry)
          if (record.index !== group) invalid('Subject completion group identity is invalid.')
          return ['url_1','url_2','url_3'].map((key, view) => {
            if (typeof record[key] !== 'string' || !/^https:\/\//u.test(record[key] as string)) invalid('Subject completion result is incomplete.')
            return { outputIndex: group * 3 + view, url: record[key] as string }
          })
        })
        if (!outputs.length) invalid('Subject completion returned no views.')
        return outputs
      },
    }
  }
  const ratios = [request.expansionUp ?? 0, request.expansionDown ?? 0, request.expansionLeft ?? 0, request.expansionRight ?? 0]
  if (ratios.some(value => !Number.isFinite(value) || value < 0 || value > 2) || ratios.every(value => value === 0) || (1 + ratios[0]! + ratios[1]!) * (1 + ratios[2]! + ratios[3]!) > 3 + 1e-9) invalid('Expansion ratios must be 0..2 and the resulting area no more than three times the original.')
  const n = request.n ?? 1
  if (!Number.isSafeInteger(n) || n < 1 || n > 9 || request.prompt.length > 2500) invalid('Expansion accepts 1..9 outputs and a prompt up to 2500 characters.')
  return { operation: 'kling-image-expand', path: '/v1/images/editing/expand', body: { image: encoded, up_expansion_ratio: ratios[0], down_expansion_ratio: ratios[1], left_expansion_ratio: ratios[2], right_expansion_ratio: ratios[3], prompt: request.prompt, n, ...(request.watermark !== undefined ? { watermark_info: { enabled: request.watermark } } : {}) } }
}
export const generateKlingImageService = (request: KlingImageServiceRequest, options: Image2RequestOptions = {}) =>
  executeKlingImageTask(request, buildKlingImageServiceRequest(request), options)
