import type { Image2AspectRatio, ImageResolutionTier } from './imageSize'

export type GeminiImageProtocol = 'generateContent' | 'interactions'
export type GeminiImageThinkingLevel = 'minimal' | 'high'

// These pixels describe native aspect-ratio/tier intent, not an exact output-size promise.
const standardRatios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const
const flashRatios = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const
const standard = ['1024x1024','832x1248','1248x832','864x1184','1184x864','896x1152','1152x896','768x1344','1344x768','1536x672']
const pro = ['1024x1024','848x1264','1264x848','896x1200','1200x896','928x1152','1152x928','768x1376','1376x768','1584x672']
const flash = ['1024x1024','512x2048','384x3072','848x1264','1264x848','896x1200','2048x512','1200x896','928x1152','1152x928','3072x384','768x1376','1376x768','1584x672']
// The official 512px 21:9 row says 792x168, inconsistent with its ratio and other tiers.
// Preserve the existing 792x336 intent token; never enforce it against returned image pixels.
const half = ['512x512','256x1024','192x1536','424x632','632x424','448x600','1024x256','600x448','464x576','576x464','1536x192','384x688','688x384','792x336']
export const GEMINI_GENERATE_CONTENT_MODELS = ['gemini-3-pro-image-preview','gemini-3.1-flash-image','gemini-2.5-flash-image'] as const
export const GEMINI_INTERACTIONS_MODELS = ['gemini-3-pro-image','gemini-3-pro-image-preview','gemini-3.1-flash-image','gemini-3.1-flash-lite-image'] as const
export const geminiImageModelContract = (model: string, protocol: GeminiImageProtocol) => {
  if (!(protocol === 'generateContent' ? GEMINI_GENERATE_CONTENT_MODELS : GEMINI_INTERACTIONS_MODELS).includes(model as never)) return undefined
  const isFlash = model === 'gemini-3.1-flash-image'
  const isLite = model === 'gemini-3.1-flash-lite-image'
  const tiers: readonly ImageResolutionTier[] = model === 'gemini-2.5-flash-image' || isLite ? ['1k'] : isFlash ? ['512px','1k','2k','4k'] : ['1k','2k','4k']
  // Lite's model page claims fourteen but only enumerates ten ratios. Do not guess the extra four.
  const ratios = isFlash ? flashRatios : standardRatios
  const thinkingLevels: readonly GeminiImageThinkingLevel[] = isFlash || isLite ? ['minimal','high'] : []
  const sizesByRatio: Partial<Record<ImageResolutionTier, Partial<Record<Image2AspectRatio,string>>>> = {}
  const sizesByTier: Partial<Record<ImageResolutionTier, readonly string[]>> = {}
  for (const tier of tiers) {
    const base = tier === '512px' ? half : isFlash ? flash : model === 'gemini-2.5-flash-image' || isLite ? standard : pro
    const multiplier = tier === '2k' ? 2 : tier === '4k' ? 4 : 1
    const sizes = base.map(size => size.split('x').map(value => Number(value) * multiplier).join('x'))
    sizesByRatio[tier] = Object.freeze({ ...Object.fromEntries(ratios.map((ratio,index) => [ratio,sizes[index]])), smart: sizes[0]! })
    sizesByTier[tier] = Object.freeze(sizes)
  }
  return Object.freeze({ model, protocol, ratios, thinkingLevels, tiers, sizesByRatio: Object.freeze(sizesByRatio), sizesByTier: Object.freeze(sizesByTier), supportedSizes: Object.freeze([...new Set(Object.values(sizesByTier).flat())]), sendsImageSize: model !== 'gemini-2.5-flash-image', maxReferenceImages: model === 'gemini-2.5-flash-image' ? 3 : 14 })
}
export const geminiNativeImageSize = (tier: ImageResolutionTier): '512px'|'1K'|'2K'|'4K' => tier === '512px' ? tier : tier === '1k' ? '1K' : tier === '2k' ? '2K' : '4K'
