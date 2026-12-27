import type { WorkflowNode } from '@hoodmagic/video-core'

export type CanvasNodeSize = Readonly<{ width: number; height: number }>
type GeneratorCanvasNodeGeometry = Readonly<{ width: number; estimatedHeight: number }>

export type CanvasMediaKind = 'image' | 'video' | 'audio'

export type CanvasMediaPreviewGeometry = CanvasNodeSize &
  Readonly<{
    aspectRatio: number
    source: 'artifact' | 'request' | 'default'
  }>

export type CanvasMediaPreviewGeometryInput = Readonly<{
  mediaType: CanvasMediaKind
  artifactMetadata?: unknown
  requestedRatio?: string
}>

const canvasMediaPreviewDefaults: Readonly<Record<CanvasMediaKind, Readonly<{ ratio: number; longEdge: number }>>> = {
  image: { ratio: 1, longEdge: 256 },
  video: { ratio: 16 / 9, longEdge: 256 },
  audio: { ratio: 256 / 132, longEdge: 256 },
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const positiveFiniteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 65536 ? value : undefined

const ratioFromDimensions = (width: unknown, height: unknown): number | undefined => {
  const resolvedWidth = positiveFiniteNumber(width)
  const resolvedHeight = positiveFiniteNumber(height)
  return resolvedWidth && resolvedHeight ? resolvedWidth / resolvedHeight : undefined
}

export const parseCanvasMediaAspectRatio = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const match = /^(\d+(?:\.\d+)?)\s*(?::|\/|x|×)\s*(\d+(?:\.\d+)?)$/iu.exec(value.trim())
  if (!match?.[1] || !match[2]) return undefined
  return ratioFromDimensions(Number(match[1]), Number(match[2]))
}

export const resolveCanvasArtifactAspectRatio = (artifactMetadata: unknown): number | undefined => {
  if (!isRecord(artifactMetadata)) return undefined
  const facts = isRecord(artifactMetadata.videoInputMediaFacts) ? artifactMetadata.videoInputMediaFacts : undefined
  const dimensions =
    ratioFromDimensions(artifactMetadata.displayWidth, artifactMetadata.displayHeight) ??
    ratioFromDimensions(facts?.displayWidth, facts?.displayHeight) ??
    ratioFromDimensions(facts?.width, facts?.height) ??
    ratioFromDimensions(artifactMetadata.width, artifactMetadata.height)
  if (dimensions) return dimensions
  const ratio = artifactMetadata.ratio ?? artifactMetadata.aspectRatio
  return typeof ratio === 'string' ? parseCanvasMediaAspectRatio(ratio) : undefined
}

const dimensionsForRatio = (ratio: number, longEdge: number): CanvasNodeSize => {
  if (ratio >= 1) return { width: longEdge, height: Math.round(longEdge / ratio) }
  return { width: Math.round(longEdge * ratio), height: longEdge }
}

export const resolveCanvasPreviewGeometry = ({
  mediaType,
  artifactMetadata,
  requestedRatio,
}: CanvasMediaPreviewGeometryInput): CanvasMediaPreviewGeometry => {
  const defaults = canvasMediaPreviewDefaults[mediaType]
  const artifactRatio = resolveCanvasArtifactAspectRatio(artifactMetadata)
  const requestRatio = parseCanvasMediaAspectRatio(requestedRatio)
  const aspectRatio = artifactRatio ?? requestRatio ?? defaults.ratio
  const source = artifactRatio ? 'artifact' : requestRatio ? 'request' : 'default'
  // Match video previews: portrait media must not grow beyond the shared long edge.
  const dimensions = dimensionsForRatio(aspectRatio, defaults.longEdge)
  return { ...dimensions, aspectRatio, source }
}

/** Result cards retain their header/footer but use actual media geometry for the preview. */
export const resolveCanvasImageResultGeometry = (
  artifactMetadata?: unknown,
): Readonly<{ preview: CanvasMediaPreviewGeometry; node: CanvasNodeSize }> => {
  const resolved = resolveCanvasPreviewGeometry({ mediaType: 'image', artifactMetadata })
  const width = Math.min(256, 768 * resolved.aspectRatio)
  const preview = { ...resolved, width, height: width / resolved.aspectRatio }
  return { preview, node: { width: preview.width + 2, height: preview.height + 81 } }
}

/** Header stays outside the media surface; every consumer uses this same measured fallback. */
export const resolveCanvasAssetGeometry = (mediaType: CanvasMediaKind, facts?: unknown, placeholder = false) => {
  const resolved = resolveCanvasPreviewGeometry({ mediaType, artifactMetadata: facts })
  const ratio = placeholder ? (mediaType === 'video' ? 16 / 9 : 1) : resolved.aspectRatio
  // Limit the long edge even for panoramas. Tiny originals are not enlarged beyond 256 CSS pixels.
  const width = Math.min(256, 512 * ratio)
  const preview = { width, height: width / ratio }
  return { preview, node: { width: width < 80 ? 128 : width, height: preview.height + 32 + (preview.height < 104 ? 48 : 0) } }
}

// Generator nodes are stable media previews. Configuration belongs to the anchored Composer.
export const GENERATOR_CANVAS_NODE_SIZES = {
  image_generation: { width: 256, estimatedHeight: 256 },
  video_generation: { width: 256, estimatedHeight: 144 },
  text_generation: { width: 360, estimatedHeight: 240 },
  audio_generation: { width: 256, estimatedHeight: 132 },
} as const satisfies Readonly<
  Record<'image_generation' | 'video_generation' | 'text_generation' | 'audio_generation', GeneratorCanvasNodeGeometry>
>

export const generatorCanvasNodeGeometry = (node: WorkflowNode): GeneratorCanvasNodeGeometry | undefined => {
  switch (node.type) {
    case 'image_generation': {
      const geometry = resolveCanvasPreviewGeometry({ mediaType: 'image', requestedRatio: node.data.size })
      return { width: geometry.width, estimatedHeight: geometry.height }
    }
    case 'video_generation': {
      const geometry = resolveCanvasPreviewGeometry({ mediaType: 'video', requestedRatio: node.data.ratio })
      return { width: geometry.width, estimatedHeight: geometry.height }
    }
    case 'audio_generation': {
      const geometry = resolveCanvasPreviewGeometry({ mediaType: 'audio' })
      return { width: geometry.width, estimatedHeight: geometry.height }
    }
    case 'text_generation':
      return GENERATOR_CANVAS_NODE_SIZES.text_generation
    default:
      return undefined
  }
}

export const defaultCanvasNodeSize = (node: WorkflowNode): CanvasNodeSize => {
  const generatorGeometry = generatorCanvasNodeGeometry(node)
  if (generatorGeometry) return { width: generatorGeometry.width, height: generatorGeometry.estimatedHeight }

  switch (node.type) {
    case 'photocraft_source':
      // Reserve room for the thumbnail, updated revision and editor action before the async read.
      return { width: 320, height: 344 }
    case 'local_media_recipe':
      return { width: 256, height: node.data.recipe.kind === 'separate_av' ? 134 : 74 }
    case 'edit_sequence':
      return { width: 256, height: 134 }
    case 'image_asset':
      return resolveCanvasAssetGeometry('image', node.data, node.data.placeholder).node
    case 'image_result':
      return resolveCanvasImageResultGeometry('snapshot' in node.data ? node.data.snapshot : undefined).node
    case 'video_asset':
      return resolveCanvasAssetGeometry('video', node.data, node.data.placeholder).node
    case 'video_result':
      return { width: 300, height: 210 }
    case 'audio_asset':
      return { width: 256, height: 132 }
    case 'audio_result':
      return { width: 300, height: 140 }
    case 'prompt':
      return { width: 340, height: 230 }
    default:
      throw new Error(`Unsupported canvas node geometry: ${node.type}`)
  }
}
