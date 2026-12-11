export type LocalMediaDimensions = Readonly<{ width: number; height: number }>
export type LocalMediaRecipe =
  | ({ kind: 'render_sequence'; frameRate: { numerator: number; denominator: number } } & LocalMediaDimensions)
  | { kind: 'extract_frame'; frame: { mode: 'first' | 'last' } | { mode: 'at'; atMs: number } }
  | { kind: 'separate_av'; audioStreamIndex?: number }
  | ({ kind: 'crop_resize'; crop?: LocalMediaDimensions & { x: number; y: number } } & LocalMediaDimensions)

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const integer = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
const exact = (value: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const dimensions = ({ width, height }: Record<string, unknown>): LocalMediaDimensions | undefined =>
  integer(width, 1, 8192) && integer(height, 1, 8192) ? { width, height } : undefined

/** Native recipe settings are versioned with the graph and contain no file locators. */
export function sanitizeLocalMediaRecipe(value: unknown): LocalMediaRecipe | undefined {
  if (!record(value)) return undefined
  if (value.kind === 'separate_av') {
    if (exact(value, 'kind')) return { kind: value.kind }
    if (exact(value, 'kind', 'audioStreamIndex') && integer(value.audioStreamIndex, 0))
      return { kind: value.kind, audioStreamIndex: value.audioStreamIndex }
    return undefined
  }
  if (value.kind === 'extract_frame' && exact(value, 'kind', 'frame') && record(value.frame)) {
    const { mode, atMs } = value.frame
    if ((mode === 'first' || mode === 'last') && exact(value.frame, 'mode')) return { kind: value.kind, frame: { mode } }
    if (mode === 'at' && exact(value.frame, 'mode', 'atMs') && integer(atMs, 0)) return { kind: value.kind, frame: { mode, atMs } }
    return undefined
  }
  const size = dimensions(value)
  if (!size) return undefined
  if (value.kind === 'crop_resize') {
    if (exact(value, 'kind', 'width', 'height')) return { kind: value.kind, ...size }
    const crop = value.crop
    if (!exact(value, 'kind', 'width', 'height', 'crop') || !record(crop) || !exact(crop, 'width', 'height', 'x', 'y')) return undefined
    const area = dimensions(crop)
    if (area && integer(crop.x, 0) && integer(crop.y, 0)) return { kind: value.kind, ...size, crop: { x: crop.x, y: crop.y, ...area } }
  }
  if (value.kind === 'render_sequence' && exact(value, 'kind', 'width', 'height', 'frameRate') && record(value.frameRate) && exact(value.frameRate, 'numerator', 'denominator')) {
    const { numerator, denominator } = value.frameRate
    if (size.width % 2 === 0 && size.height % 2 === 0 && integer(numerator, 1, 100000) && integer(denominator, 1, 100000) &&
        numerator / denominator >= 1 && numerator / denominator <= 120) return { kind: value.kind, ...size, frameRate: { numerator, denominator } }
  }
  return undefined
}
