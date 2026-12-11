import type { VideoPrimarySourceIdentity } from './shared/types/videoGenerationPrimitives'

export type VideoAnnotationPoint = Readonly<{ x: number; y: number }>
export type VideoAnnotationObject = Readonly<{
  id: string
  type: 'rectangle' | 'brush' | 'arrow' | 'text'
  points: readonly VideoAnnotationPoint[]
  color: string
  /** Relative to the shorter displayed frame dimension. */
  width: number
  text?: string
  fontSize?: number
}>
export type VideoAnnotationFrame = Readonly<{
  id: string
  sourceRevision: string
  timestamp: number
  requestedTimestamp: number
  width: number
  height: number
  durationSeconds: number
  previewUrl: string
}>
export type VideoAnnotationKeyframe = Readonly<{
  /** Missing only in legacy schemaVersion 1 input; Main projects a stable value. */
  entryId?: string
  description?: string
  frame: VideoAnnotationFrame
  objects: readonly VideoAnnotationObject[]
}>
export type VideoAnnotationDocumentRef = Readonly<{ id: string; version: number; sourceRevision: string }>
export type VideoAnnotationDocument = Readonly<{
  schemaVersion: 1 | 2 | 3
  reference: VideoAnnotationDocumentRef
  source: VideoPrimarySourceIdentity
  keyframes: readonly VideoAnnotationKeyframe[]
  editRange?: Readonly<{ startSeconds: number; endSeconds: number }>
}>
export type VideoAnnotationCaptureRequest = Readonly<{ source: VideoPrimarySourceIdentity; timestamp: number }>
export type VideoAnnotationSaveRequest = Readonly<{
  schemaVersion?: 3
  source: VideoPrimarySourceIdentity
  previous?: VideoAnnotationDocumentRef
  keyframes: readonly Readonly<{
    frameId: string
    entryId?: string
    description?: string
    objects: readonly VideoAnnotationObject[]
  }>[]
  editRange?: Readonly<{ startSeconds: number; endSeconds: number }>
}>

/** Safe local-only projection. Never persist these images as ordinary generation references. */
export type VideoAnnotationMaterialProjection = Readonly<{
  entryId: string
  frameId: string
  timestamp: number
  imageAssetId: string
  previewUrl: string
  description: string
}>
export type VideoAnnotationSaveResult = Readonly<{
  document: VideoAnnotationDocumentRef
  materials: readonly VideoAnnotationMaterialProjection[]
}>

export const VIDEO_ANNOTATION_DESCRIPTION_MAX_LENGTH = 4000
export const VIDEO_ANNOTATION_COMPILED_PROMPT_MAX_LENGTH = 20000
export const isVideoAnnotationEntryId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,100}$/u.test(value)
export const isVideoAnnotationDescription = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= VIDEO_ANNOTATION_DESCRIPTION_MAX_LENGTH &&
  Array.from(value).every((character) => {
    const code = character.charCodeAt(0)
    return code === 9 || code === 10 || code === 13 || (code >= 32 && (code < 127 || code > 159))
  })
export const videoAnnotationEntryId = (frame: VideoAnnotationKeyframe): string =>
  frame.entryId ?? `frame-${frame.frame.id}`
export const videoAnnotationDescription = (frame: Pick<VideoAnnotationKeyframe, 'description'>): string =>
  frame.description ?? ''
export const hasVideoAnnotationUserRequirement = (
  prompt: string,
  frames: readonly Pick<VideoAnnotationKeyframe, 'description'>[],
): boolean => Boolean(prompt.trim() || frames.some((frame) => frame.description?.trim()))
