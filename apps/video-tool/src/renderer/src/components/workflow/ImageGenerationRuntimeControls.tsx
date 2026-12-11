import { GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT } from '@hoodmagic/generation-core'
export type { InterfaceLanguage } from '@hoodmagic/storage'
export type { ImageGenerationNodeViewDto } from '../../../../shared/video'
export {
  generationImageArtifactEditSource,
  legacyImageArtifactEditSource,
  resolveGenerationImageArtifactPreview,
  type WorkflowImageMaskEditSource,
} from '../../workflow/imageGenerationState'
export { resolveImageGenerationMaskSource } from './ImageGenerationMaskSource'

export const isSafePartialImageOutputFailureCount = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value > 0 &&
  value <= GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT
