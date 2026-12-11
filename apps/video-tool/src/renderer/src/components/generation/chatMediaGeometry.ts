export const CHAT_CONTENT_MAX_WIDTH = 996
export const CHAT_MEDIA_MAX_WIDTH = 480
export const CHAT_MEDIA_MAX_HEIGHT = 320
export const CHAT_MEDIA_SQUARE_EDGE = 288
export const CHAT_GALLERY_HEIGHT = 280
export const CHAT_GALLERY_MIN_HEIGHT = 200
export const CHAT_GALLERY_GAP = 8

export type ChatMediaDimensions = Readonly<{ width?: number | undefined; height?: number | undefined }>
export type ChatMediaGeometryInput = Readonly<{
  dimensions?: ChatMediaDimensions | undefined
  decodedDimensions?: ChatMediaDimensions | undefined
  requestedRatio?: string | undefined
  defaultRatio?: string | undefined
  availableWidth?: number | undefined
}>
export type ChatMediaGeometry = Readonly<{
  width: number
  height: number
  aspectRatio: string
  hasActualDimensions: boolean
}>

const positive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0

export const hasChatMediaDimensions = (
  dimensions: ChatMediaDimensions | undefined,
): dimensions is Readonly<{ width: number; height: number }> =>
  positive(dimensions?.width) && positive(dimensions?.height)

const parseRatio = (ratio: string | undefined): { width: number; height: number } | undefined => {
  const match = ratio?.trim().match(/^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/iu)
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  return positive(width) && positive(height) ? { width, height } : undefined
}

/** Request ratios describe loading placeholders only, never decoded output facts. */
export function resolveChatMediaDimensions(input: ChatMediaGeometryInput) {
  if (hasChatMediaDimensions(input.dimensions)) return { ...input.dimensions, hasActualDimensions: true }
  if (hasChatMediaDimensions(input.decodedDimensions)) {
    return { ...input.decodedDimensions, hasActualDimensions: true }
  }
  return {
    ...(parseRatio(input.requestedRatio) ?? parseRatio(input.defaultRatio) ?? { width: 1, height: 1 }),
    hasActualDimensions: false,
  }
}

const availableWidth = (input: ChatMediaGeometryInput): number =>
  positive(input.availableWidth) ? input.availableWidth : CHAT_CONTENT_MAX_WIDTH

function fit(input: ChatMediaGeometryInput, maxHeight: number, squareEdge?: number): ChatMediaGeometry {
  const dimensions = resolveChatMediaDimensions(input)
  const square = Math.abs(dimensions.width / dimensions.height - 1) < 0.00001
  const widthLimit = Math.min(
    availableWidth(input),
    CHAT_MEDIA_MAX_WIDTH,
    square && squareEdge !== undefined ? squareEdge : CHAT_MEDIA_MAX_WIDTH,
  )
  const heightLimit = Math.min(maxHeight, square && squareEdge !== undefined ? squareEdge : maxHeight)
  const scale = Math.min(
    widthLimit / dimensions.width,
    heightLimit / dimensions.height,
    dimensions.hasActualDimensions ? 1 : Number.POSITIVE_INFINITY,
  )
  return {
    width: dimensions.width * scale,
    height: dimensions.height * scale,
    aspectRatio: `${dimensions.width} / ${dimensions.height}`,
    hasActualDimensions: dimensions.hasActualDimensions,
  }
}

/** A media box and its visible content share this exact size; small originals are not enlarged. */
export const getChatMediaGeometry = (input: ChatMediaGeometryInput): ChatMediaGeometry =>
  fit(input, CHAT_MEDIA_MAX_HEIGHT, CHAT_MEDIA_SQUARE_EDGE)

export type ChatMediaGalleryGeometry = Readonly<{
  items: readonly ChatMediaGeometry[]
  rowHeight: number
  overflows: boolean
}>

/** Keep every result in one row. Fit only while the row remains readable (at least 200px). */
export function getChatMediaGalleryGeometry(
  inputs: readonly ChatMediaGeometryInput[],
  containerWidth = CHAT_CONTENT_MAX_WIDTH,
): ChatMediaGalleryGeometry {
  const width = positive(containerWidth) ? containerWidth : CHAT_CONTENT_MAX_WIDTH
  if (!inputs.length) return { items: [], rowHeight: 0, overflows: false }
  if (inputs.length === 1) {
    const item = getChatMediaGeometry({ ...inputs[0], availableWidth: width })
    return { items: [item], rowHeight: item.height, overflows: false }
  }
  const atHeight = (height: number) => inputs.map((input) => fit({ ...input, availableWidth: width }, height))
  const totalWidth = (items: readonly ChatMediaGeometry[]) =>
    items.reduce((sum, item) => sum + item.width, CHAT_GALLERY_GAP * (items.length - 1))
  let rowHeight = CHAT_GALLERY_HEIGHT
  if (totalWidth(atHeight(rowHeight)) > width && totalWidth(atHeight(CHAT_GALLERY_MIN_HEIGHT)) <= width) {
    let low = CHAT_GALLERY_MIN_HEIGHT
    let high = CHAT_GALLERY_HEIGHT
    for (let index = 0; index < 24; index += 1) {
      const middle = (low + high) / 2
      if (totalWidth(atHeight(middle)) <= width) low = middle
      else high = middle
    }
    rowHeight = low
  }
  const items = atHeight(rowHeight)
  return { items, rowHeight, overflows: totalWidth(items) > width + 0.5 }
}
