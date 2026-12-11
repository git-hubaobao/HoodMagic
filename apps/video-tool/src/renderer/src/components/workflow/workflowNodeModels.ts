import type { ImageSizeSelectionOption } from '@hoodmagic/image-core'
import type { WorkflowImageGenerationNode, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'

export type WorkflowImageModelOption = Readonly<{
  sourceDefinedOutput?: boolean
  promptRequirement?: 'optional' | 'none'
  advancedOptions?: import('@hoodmagic/image-core').ImageAdvancedOptionAvailability
  id: string
  label: string
  menuLabel?: string
  providerProfileId: string
  supportedSizes: readonly string[]
  sizeSelections?: readonly ImageSizeSelectionOption[]
  defaultSize2k?: string
  defaultSize4k?: string
  supportedQualities: readonly WorkflowImageGenerationNode['data']['quality'][]
  supportedFormats?: readonly WorkflowImageGenerationNode['data']['outputFormat'][]
  supportsReferenceImages?: boolean
  maxReferenceImages?: number
  maxOutputCount: number
}>

export type WorkflowTextModelOption = Readonly<{
  id: string
  label: string
  menuLabel?: string
  model: string
  providerId: string
  /** Explicitly true only when the catalog permits image content parts. */
  supportsImageInput?: boolean
  inputPolicy?: import('@hoodmagic/video-core').WorkflowTextInputPolicy
}>

export type WorkflowVideoModelOption = Readonly<{
  supportsDraft?: boolean
  supportsProviderResources?: boolean
  supportsContextInterpretation?: boolean
  supportsEditSession?: boolean
  preferredInputLibrary?: 'local' | 'public_url'
  parameterPolicies?: Readonly<Partial<Record<import('@hoodmagic/video-core').VideoGenerationMode, import('../../../../shared/providerConfigurationV5Contracts').VideoOperationParameterPolicy>>>
  annotationEditing?: boolean
  operations?: import('../generation/videoOperationModel').VideoOperationProjection['operations']
  outputFormats?: readonly ('mp4' | 'mov')[]
  inputRules?: import('@hoodmagic/video-core').VideoModelInputRules
  id: string
  label: string
  menuLabel?: string
  model: string
  /** Undefined for V5 models; present only when rendering a legacy node. */
  provider?: WorkflowVideoGenerationNode['data']['provider']
  supportedResolutions: readonly WorkflowVideoGenerationNode['data']['resolution'][]
  supportedRatios: readonly WorkflowVideoGenerationNode['data']['ratio'][]
  durationMin: number
  durationMax: number
  allowSmartDuration: boolean
  supportsAudio: boolean
  supportsWebSearch: boolean
  supportsLastFrame?: boolean
  supportsSeed?: boolean
  supportsWatermark?: boolean
  supportsOmniReference: boolean
  supportsFirstFrame: boolean
  supportsFirstLastFrame: boolean
}>

export type WorkflowVideoGenerationMode = NonNullable<WorkflowVideoGenerationNode['data']['generationMode']>

export const isVideoGenerationModeSupported = (
  mode: WorkflowVideoGenerationMode,
  model: Pick<WorkflowVideoModelOption, 'supportsFirstFrame' | 'supportsFirstLastFrame' | 'supportsOmniReference'> & Partial<Pick<WorkflowVideoModelOption,'operations'>>,
): boolean =>
  (model.operations?.[mode] !== undefined ? model.operations[mode] === 'ready' :
  mode === 'text_only' ||
  (mode === 'first_frame' && model.supportsFirstFrame) ||
  (mode === 'first_last_frame' && model.supportsFirstLastFrame) ||
  (mode === 'reference' && model.supportsOmniReference))

export const normalizeVideoGenerationModeForModel = (
  mode: WorkflowVideoGenerationMode,
  model: Pick<WorkflowVideoModelOption, 'supportsFirstFrame' | 'supportsFirstLastFrame' | 'supportsOmniReference'> & Partial<Pick<WorkflowVideoModelOption,'operations'>>,
): WorkflowVideoGenerationMode => (isVideoGenerationModeSupported(mode, model) ? mode : 'text_only')

export const inferVideoGenerationMode = (
  explicitMode: WorkflowVideoGenerationNode['data']['generationMode'],
  hasMediaReference: boolean,
): WorkflowVideoGenerationMode => explicitMode ?? (hasMediaReference ? 'reference' : 'text_only')

export const videoGenerationModePatchForSelection = (
  mode: WorkflowVideoGenerationMode,
  model: Pick<WorkflowVideoModelOption, 'supportsFirstFrame' | 'supportsFirstLastFrame' | 'supportsOmniReference'> & Partial<Pick<WorkflowVideoModelOption, 'inputRules' | 'operations'>>,
): Readonly<Pick<WorkflowVideoGenerationNode['data'], 'generationMode'> & Partial<Pick<WorkflowVideoGenerationNode['data'], 'ratio'>>> | undefined =>
  isVideoGenerationModeSupported(mode, model) ? { generationMode: mode, ...(model.inputRules?.frameRatioAdaptive && ['first_frame', 'first_last_frame'].includes(mode) ? { ratio: 'adaptive' as const } : mode === 'text_only' && model.inputRules?.textRatioAdaptive === false ? { ratio: '16:9' as const } : {}) } : undefined
