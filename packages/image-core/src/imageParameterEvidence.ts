/** Durable, allowlisted parameter facts. Never contains prompt, credentials, paths or URLs. */
export type ImageParameterFields = {
  nativeThinkingLevel?: 'minimal' | 'high'
  aspectRatio?: string
  resolutionTier?: string
  mode?: 'generation' | 'reference' | 'edit'
  size?: string
  quality?: string
  outputFormat?: string
  responseFormat?: string
  n?: number
  imageCount?: number
  hasMask?: boolean
  nativeImageConfig?: { aspectRatio?: string; imageSize?: '512px' | '1K' | '2K' | '4K' }
}
export type ImageParameterEvidence = {
  version: 1
  intent: ImageParameterFields
  frozen: ImageParameterFields & { adapterId?: string; contractVersion?: number }
  sent?: ImageParameterFields
  transport?: ImageParameterFields & { encoding?: 'json' | 'multipart'; fieldNames?: string[] }
  response?: {
    httpStatus?: number
    requestId?: string
    returnedCount?: number
    declaredSize?: string
    declaredQuality?: string
    declaredOutputFormat?: string
    imageFields?: ('b64_json' | 'url')[]
  }
  stage: 'prepared' | 'request' | 'response' | 'output' | 'completed'
  outputs: {
    outputIndex: number
    source: 'base64' | 'url' | 'unknown'
    width?: number
    height?: number
    format?: string
    status: 'accepted' | 'rejected' | 'missing' | 'excess'
  }[]
}
const record = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const integer = (v: unknown, max = 16_777_216): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max
const fields = (v: unknown): ImageParameterFields => {
  const x = record(v)
  const native = record(x.nativeImageConfig)
  return {
    ...(['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'].includes(String(x.aspectRatio))
      ? { aspectRatio: String(x.aspectRatio) }
      : {}),
    ...(['512px', '1k', '2k', '4k'].includes(String(x.resolutionTier)) ? { resolutionTier: String(x.resolutionTier) } : {}),
    ...(['generation', 'reference', 'edit'].includes(String(x.mode))
      ? { mode: x.mode as NonNullable<ImageParameterFields['mode']> }
      : {}),
    ...(typeof x.size === 'string' && /^(?:[1-9]\d{0,4}x[1-9]\d{0,4}|auto|not_sent|provider_defined)$/.test(x.size)
      ? { size: x.size }
      : {}),
    ...(['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'not_sent'].includes(String(x.quality))
      ? { quality: String(x.quality) }
      : {}),
    ...(['png', 'jpeg', 'webp', 'not_sent'].includes(String(x.outputFormat))
      ? { outputFormat: String(x.outputFormat) }
      : {}),
    ...(['url', 'b64_json', 'base64', 'inlineData', 'not_sent'].includes(String(x.responseFormat))
      ? { responseFormat: String(x.responseFormat) }
      : {}),
    ...(integer(x.n, 16) ? { n: x.n } : {}),
    ...(integer(x.imageCount, 16) ? { imageCount: x.imageCount } : {}),
    ...(typeof x.hasMask === 'boolean' ? { hasMask: x.hasMask } : {}),
    ...(['minimal','high'].includes(String(x.nativeThinkingLevel)) ? { nativeThinkingLevel: x.nativeThinkingLevel as 'minimal' | 'high' } : {}),
    ...(Object.hasOwn(x, 'nativeImageConfig') &&
      (native.aspectRatio === undefined || ['21:9','16:9','3:2','4:3','1:1','3:4','2:3','9:16','1:4','1:8','4:1','4:5','5:4','8:1'].includes(String(native.aspectRatio))) &&
      (native.imageSize === undefined || ['512px','1K','2K','4K'].includes(String(native.imageSize)))
      ? { nativeImageConfig: { ...(native.aspectRatio ? { aspectRatio: String(native.aspectRatio) } : {}), ...(native.imageSize ? { imageSize: native.imageSize as '512px'|'1K'|'2K'|'4K' } : {}) } }
      : {}),
  }
}
export type ImageParameterSelection = {
  aspectRatio: import('./imageSize').Image2AspectRatio
  resolutionTier: import('./imageSize').ImageResolutionTier
}
export const sanitizeImageParameterSelection = (v: unknown): ImageParameterSelection | undefined => {
  const f = fields(v)
  return f.aspectRatio && f.resolutionTier
    ? {
        aspectRatio: f.aspectRatio as ImageParameterSelection['aspectRatio'],
        resolutionTier: f.resolutionTier as ImageParameterSelection['resolutionTier'],
      }
    : undefined
}
export const sanitizeImageParameterEvidence = (v: unknown): ImageParameterEvidence | undefined => {
  const x = record(v)
  if (x.version !== 1 || !['prepared', 'request', 'response', 'output', 'completed'].includes(String(x.stage)))
    return undefined
  const frozen = record(x.frozen),
    response = record(x.response)
  return {
    version: 1,
    intent: fields(x.intent),
    frozen: {
      ...fields(frozen),
      ...(typeof frozen.adapterId === 'string' &&
      ['openai.images', 'google.gemini-images', 'google.gemini-interactions', 'minimax.images', 'volcengine.ark-images'].includes(frozen.adapterId)
        ? { adapterId: frozen.adapterId }
        : {}),
      ...(frozen.contractVersion === 1 ? { contractVersion: 1 } : {}),
    },
    ...(x.sent ? { sent: fields(x.sent) } : {}),
    ...(x.transport
      ? {
          transport: {
            ...fields(x.transport),
            ...(['json', 'multipart'].includes(String(record(x.transport).encoding))
              ? { encoding: record(x.transport).encoding as 'json' | 'multipart' }
              : {}),
            fieldNames: (Array.isArray(record(x.transport).fieldNames)
              ? (record(x.transport).fieldNames as unknown[])
              : []
            )
              .filter(
                (name): name is string =>
                  typeof name === 'string' &&
                  [
                    'model',
                    'prompt',
                    'size',
                    'quality',
                    'output_format',
                    'response_format',
                    'n',
                    'image',
                    'image[]',
                    'mask',
                    'contents',
                    'generationConfig',
                    'generation_config',
                    'input',
                    'store',
                  ].includes(name),
              )
              .slice(0, 32),
          },
        }
      : {}),
    ...(x.response
      ? {
          response: {
            ...(integer(response.httpStatus, 599) && response.httpStatus >= 100
              ? { httpStatus: response.httpStatus }
              : {}),
            ...(typeof response.requestId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(response.requestId)
              ? { requestId: response.requestId }
              : {}),
            ...(integer(response.returnedCount, 1024) ? { returnedCount: response.returnedCount } : {}),
            ...(fields({ size: response.declaredSize }).size
              ? { declaredSize: fields({ size: response.declaredSize }).size }
              : {}),
            ...(fields({ quality: response.declaredQuality }).quality
              ? { declaredQuality: fields({ quality: response.declaredQuality }).quality }
              : {}),
            ...(fields({ outputFormat: response.declaredOutputFormat }).outputFormat
              ? { declaredOutputFormat: fields({ outputFormat: response.declaredOutputFormat }).outputFormat }
              : {}),
            ...(Array.isArray(response.imageFields)
              ? {
                  imageFields: response.imageFields
                    .filter((field): field is 'b64_json' | 'url' => field === 'b64_json' || field === 'url')
                    .slice(0, 32),
                }
              : {}),
          },
        }
      : {}),
    stage: x.stage as ImageParameterEvidence['stage'],
    outputs: (Array.isArray(x.outputs) ? x.outputs : []).slice(0, 32).flatMap((v) => {
      const o = record(v)
      if (!integer(o.outputIndex, 1023) || !['accepted', 'rejected', 'missing', 'excess'].includes(String(o.status)))
        return []
      return [
        {
          outputIndex: o.outputIndex,
          source: (['base64', 'url'].includes(String(o.source)) ? o.source : 'unknown') as 'base64' | 'url' | 'unknown',
          status: o.status as 'accepted' | 'rejected' | 'missing' | 'excess',
          ...(integer(o.width) && o.width > 0 ? { width: o.width } : {}),
          ...(integer(o.height) && o.height > 0 ? { height: o.height } : {}),
          ...(['png', 'jpeg', 'webp'].includes(String(o.format)) ? { format: String(o.format) } : {}),
        },
      ]
    }),
  }
}
