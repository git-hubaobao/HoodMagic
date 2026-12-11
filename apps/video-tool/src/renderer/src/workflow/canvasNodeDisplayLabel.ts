import { canvasNodeDisplayLabel as localizedCanvasNodeDisplayLabel } from '../i18n'

export type { CanvasNodeDisplayLabelInput } from '../i18n'

type CanvasGenerationNodeType = 'audio_generation' | 'image_generation' | 'text_generation' | 'video_generation'

const canonicalLabels: Readonly<Record<CanvasGenerationNodeType, string>> = {
  audio_generation: 'Audio',
  image_generation: 'Image',
  text_generation: 'Text',
  video_generation: 'Video',
}

export const canvasNodeCanonicalLabel = (type: CanvasGenerationNodeType): string => canonicalLabels[type]

/** Keeps default labels as a renderer-only i18n projection. */
export const canvasNodeDisplayLabel = localizedCanvasNodeDisplayLabel
