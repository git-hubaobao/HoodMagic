/** Local workflow wire ABI. Kept structurally aligned with image-core; no cross-package runtime dependency. */
/** Explicit, persisted image parameters. Main validates model-specific support before submission. */
export type WorkflowImageAdvancedOptions = Readonly<{
  /** Opaque Main-owned native video source; never a URL or provider file ID. */
  videoInputReceipt?: string
  stream?: boolean
  partialImages?: number
  elements?: readonly Readonly<{ receiptId: string; alias: string }>[]
  expansionUp?: number
  expansionDown?: number
  expansionLeft?: number
  expansionRight?: number
  layerDecomposition?: boolean
  layerResolution?: 'auto' | '1K' | '1.5K' | '2K'
  boundingBoxes?: readonly (readonly (readonly [number, number, number, number])[])[]
  colorPalette?: readonly Readonly<{ hex: string; ratio: number }>[]
  artStyle?: 'auto' | '3d cartoon' | 'anime' | 'oil painting' | 'watercolor' | 'sketch' | 'chinese painting' | 'flat illustration'
  sketchWeight?: number
  sketchExtraction?: boolean
  sketchColors?: string
  background?: 'auto' | 'opaque' | 'transparent'
  inputFidelity?: 'high' | 'low'
  moderation?: 'auto' | 'low'
  outputCompression?: number
  seed?: number
  watermark?: boolean
  promptOptimizer?: boolean
  styleType?: '漫画' | '元气' | '中世纪' | '水彩'
  styleWeight?: number
  promptOptimizeMode?: 'standard' | 'fast'
  negativePrompt?: string
  promptExtend?: boolean
  promptExtendMode?: 'direct' | 'agent'
  thinking?: boolean
  /** Native Gemini Flash/Lite effort, distinct from other providers' thinking toggle. */
  thinkingLevel?: 'minimal' | 'high'
  sequential?: boolean
  imageOperation?: 'standard' | 'multi_reference'
  sceneReferenceIndex?: number
  styleReferenceIndex?: number
  imageReference?: 'subject' | 'face'
  imageFidelity?: number
  humanFidelity?: number
  resultType?: 'single' | 'series'
}>
export const sanitizeWorkflowImageAdvancedOptions = (value: unknown): WorkflowImageAdvancedOptions => {
  if (value === undefined) return Object.freeze({})
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Image advanced options must be an object.')
  const record = value as Record<string, unknown>
  const enums: Record<string, readonly string[]> = { thinkingLevel: ['minimal','high'], layerResolution: ['auto','1K','1.5K','2K'], artStyle: ['auto','3d cartoon','anime','oil painting','watercolor','sketch','chinese painting','flat illustration'], background: ['auto','opaque','transparent'], inputFidelity: ['high','low'], moderation: ['auto','low'], styleType: ['漫画','元气','中世纪','水彩'], promptOptimizeMode: ['standard','fast'], promptExtendMode: ['direct','agent'], imageOperation: ['standard','multi_reference'], imageReference: ['subject','face'], resultType: ['single','series'] }
  const booleans = ['stream','layerDecomposition','sketchExtraction','watermark','promptOptimizer','promptExtend','thinking','sequential']
  const numbers = ['partialImages','expansionUp','expansionDown','expansionLeft','expansionRight','sketchWeight','seed','outputCompression','styleWeight','imageFidelity','humanFidelity','sceneReferenceIndex','styleReferenceIndex']
  const validBoxes = (entry: unknown): boolean => Array.isArray(entry) && entry.length >= 1 && entry.length <= 9 && entry.every(boxes => Array.isArray(boxes) && boxes.length <= 2 && boxes.every(box => Array.isArray(box) && box.length === 4 && box.every(x => Number.isSafeInteger(x) && x >= 0 && x <= 8000) && box[0] < box[2] && box[1] < box[3]))
  const validPalette = (entry: unknown): boolean => Array.isArray(entry) && entry.length >= 3 && entry.length <= 10 && entry.every(color => color && typeof color === 'object' && Object.keys(color).length === 2 && /^#[a-fA-F0-9]{6}$/u.test(color.hex) && typeof color.ratio === 'number' && Number.isFinite(color.ratio) && color.ratio > 0 && color.ratio <= 100 && Math.abs(color.ratio * 100 - Math.round(color.ratio * 100)) < 1e-8) && Math.round(entry.reduce((sum, color) => sum + color.ratio * 100, 0)) === 10000
  const validElements = (entry: unknown): boolean => Array.isArray(entry) && entry.length <= 10 && entry.every(item => item && typeof item === 'object' && Object.keys(item).length === 2 && typeof item.receiptId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(item.receiptId) && typeof item.alias === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(item.alias)) && new Set(entry.map(item => item.receiptId)).size === entry.length && new Set(entry.map(item => item.alias)).size === entry.length
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (entry === undefined) continue
    if (key === 'elements' ? !validElements(entry) : key === 'boundingBoxes' ? !validBoxes(entry) : key === 'colorPalette' ? !validPalette(entry) : enums[key] ? typeof entry !== 'string' || !enums[key]!.includes(entry)
      : booleans.includes(key) ? typeof entry !== 'boolean'
      : numbers.includes(key) ? typeof entry !== 'number' || !Number.isFinite(entry)
      : key === 'sketchColors' ? typeof entry !== 'string' || !/^#[a-fA-F0-9]{6}(?:\s*,\s*#[a-fA-F0-9]{6}){0,7}$/u.test(entry)
      : key === 'videoInputReceipt' ? typeof entry !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(entry)
      : key === 'negativePrompt' ? typeof entry !== 'string' || entry.length > 5000
      : true) throw new TypeError('Unsupported image advanced option: ' + key)
    result[key] = key === 'elements' ? Object.freeze((entry as { receiptId: string; alias: string }[]).map(item => Object.freeze({ receiptId: item.receiptId, alias: item.alias }))) : key === 'boundingBoxes' ? Object.freeze((entry as number[][][]).map(boxes => Object.freeze(boxes.map(box => Object.freeze([...box]))))) : key === 'colorPalette' ? Object.freeze((entry as { hex: string; ratio: number }[]).map(color => Object.freeze({ hex: color.hex, ratio: color.ratio }))) : entry
  }
  if (result.partialImages !== undefined && (!Number.isInteger(result.partialImages) || Number(result.partialImages) < 0 || Number(result.partialImages) > 3 || result.stream !== true)) throw new TypeError('Partial images require streaming and an integer from zero to three.')
  if (result.stream === true && result.layerDecomposition === true) throw new TypeError('Layer decomposition cannot stream.')
  if (result.sketchWeight !== undefined && (!Number.isInteger(result.sketchWeight) || Number(result.sketchWeight) < 0 || Number(result.sketchWeight) > 10)) throw new TypeError('Sketch weight must be between 0 and 10.')
  for (const key of ['expansionUp','expansionDown','expansionLeft','expansionRight']) if (result[key] !== undefined && (Number(result[key]) < 0 || Number(result[key]) > 2)) throw new TypeError('Expansion ratios must be between zero and two.')
  if (result.seed !== undefined && !Number.isSafeInteger(result.seed)) throw new TypeError('Image seed must be a safe integer.')
  if (result.outputCompression !== undefined && (!Number.isInteger(result.outputCompression) || Number(result.outputCompression) < 0 || Number(result.outputCompression) > 100)) throw new TypeError('Image compression must be between 0 and 100.')
  if (result.styleWeight !== undefined && (Number(result.styleWeight) <= 0 || Number(result.styleWeight) > 1)) throw new TypeError('Image style weight must be greater than 0 and at most 1.')
  for (const key of ['imageFidelity','humanFidelity']) if (result[key] !== undefined && (Number(result[key]) < 0 || Number(result[key]) > 1)) throw new TypeError('Image fidelity must be between zero and one.')
  for (const key of ['sceneReferenceIndex','styleReferenceIndex']) if (result[key] !== undefined && (!Number.isInteger(result[key]) || Number(result[key]) < 1 || Number(result[key]) > 6)) throw new TypeError('Reference role indexes must be between 1 and 6.')
  return Object.freeze(result) as WorkflowImageAdvancedOptions
}
