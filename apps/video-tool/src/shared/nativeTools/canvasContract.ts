import { IMAGE_NATIVE_ASPECT_RATIOS, type Image2AspectRatio, type ImageResolutionTier } from '@hoodmagic/image-core'
import type { WorkflowPosition } from '@hoodmagic/video-core'

export type NativeCanvasCreateNode = Readonly<{
  /** Request-local key; Main's command ledger assigns the persistent ID. */
  key: string
  position: WorkflowPosition
}> & (
  | Readonly<{ kind: 'image'; aspectRatio?: Image2AspectRatio; resolutionTier?: ImageResolutionTier; prompt?: string; modelConfigId?: string; imageIntent?: 'text_to_image' | 'reference_image' }>
  | Readonly<{ kind: 'text'; prompt?: string; documentText?: string; modelConfigId?: string }>
  | Readonly<{ kind: 'video'; prompt?: string; modelConfigId?: string; generationMode?: 'reference' | 'edit'; duration?: number }>
  | Readonly<{ kind: 'audio'; prompt?: string; modelConfigId?: string }>
  | Readonly<{ kind: 'prompt'; text: string }>
  | Readonly<{ kind: 'image_slot' | 'video_slot' | 'audio_slot'; name?: string }>
)

type Schema = Readonly<Record<string, unknown>>
const identity: Schema = { type: 'string', minLength: 1, maxLength: 128 }
const text: Schema = { type: 'string', maxLength: 100_000 }
const position: Schema = { type: 'object', properties: { x: { type: 'number', minimum: -1_000_000, maximum: 1_000_000 }, y: { type: 'number', minimum: -1_000_000, maximum: 1_000_000 } }, required: ['x', 'y'], additionalProperties: false }
const node = (kind: string, properties: Record<string, Schema>, required: string[] = []): Schema => ({
  type: 'object', properties: { key: identity, position, kind: { enum: [kind] }, ...properties }, required: ['key', 'kind', 'position', ...required], additionalProperties: false,
})
export const nativeCanvasCreateNodesSchema: Schema = {
  type: 'array', minItems: 1, maxItems: 100,
  items: { anyOf: [
    node('image', { prompt: text, modelConfigId: identity,
      aspectRatio: { enum: ['smart', ...IMAGE_NATIVE_ASPECT_RATIOS], description: 'Set the actual output shape here, e.g. 1:1 for a square avatar. A prompt does not control pixels.' },
      resolutionTier: { enum: ['512px', '1k', '2k', '4k'], description: 'Optional explicit output tier. Omit to use the configured tier when available.' },
      imageIntent: { enum: ['text_to_image', 'reference_image'], description: 'Both use ordinary image generation. Bind actual reference images with referenceImages edges. Mask editing is a separate native operation requiring a frozen source and managed mask.' } }),
    node('text', { prompt: text, documentText: { ...text, description: 'The actual editable body. Use this, not prompt, to write text for the user or connect it to a downstream prompt port.' }, modelConfigId: identity }),
    node('video', { prompt: text, modelConfigId: identity, generationMode: { enum: ['reference', 'edit'] }, duration: { type: 'integer', minimum: 1, maximum: 120 } }),
    node('audio', { prompt: text, modelConfigId: identity }),
    node('prompt', { text }, ['text']),
    ...['image_slot', 'video_slot', 'audio_slot'].map(kind => node(kind, { name: { type: 'string', maxLength: 120 } })),
  ] },
  description: 'Create editable native objects with Main-reviewed model defaults and permanent identity assignments. Empty media slots are drafts; they grant no access to originals and cannot generate until a real input is bound. Never use mask editing for ordinary reference-image generation.',
}
