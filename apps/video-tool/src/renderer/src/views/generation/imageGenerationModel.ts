import type { CreateImageTaskRequest, ImageTask } from '@hoodmagic/image-core'
import { chatImageParameterDefaults } from '../../../../shared/nativeTools/chatImageParameters'
import type { RuntimeImageProfile } from '../../app/AppImageState'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'

export type ImageComposerTaskDraft = Readonly<{
  prompt: string
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: number
  referencesMustBeStagedAgain: boolean
}>

export const imageComposerDraftFromTask = (task: ImageTask): ImageComposerTaskDraft => ({
  prompt: task.request.prompt,
  providerProfileId: task.request.providerProfileId,
  modelConfigId: task.request.modelConfigId,
  size: task.request.size,
  quality: task.request.quality,
  outputFormat: task.request.outputFormat,
  count: task.request.count,
  referencesMustBeStagedAgain:
    (task.request.referenceImageCount ?? task.request.referenceImages?.length ?? 0) > 0 ||
    task.request.editMode === 'reference',
})

export const FIXED_IMAGE_QUALITIES: readonly CreateImageTaskRequest['quality'][] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']

export const FIXED_IMAGE_FORMATS: readonly CreateImageTaskRequest['outputFormat'][] = ['png', 'jpeg', 'webp']

export const FIXED_IMAGE_COUNTS: readonly number[] = [1, 2, 3, 4]

export const imageParameterLabelsByLanguage = {
  zh: {
    aspectRatio: '选择比例',
    resolution: '选择分辨率',
    smart: '智能',
    '2k': '高清 2K',
    '4k': '超清 4K',
  },
  en: {
    aspectRatio: 'Aspect ratio',
    resolution: 'Resolution',
    smart: 'Smart',
    '2k': 'High 2K',
    '4k': 'Ultra 4K',
  },
} as const

export type ImageDraftDefaults = Readonly<{
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: number
}>

export type ImageDraftInput = Readonly<Partial<ImageDraftDefaults>>

export const getInitialImageDraft = (
  profiles: readonly RuntimeImageProfile[],
  defaultModelConfigId?: string,
): ImageDraftDefaults => {
  const configuredDefaultId = defaultModelConfigId ?? ''
  const owner = profiles.find(
    (profile) => profile.enabled && profile.models.some((model) => model.id === configuredDefaultId),
  )
  const model = owner?.models.find((candidate) => candidate.id === configuredDefaultId)

  const defaults = chatImageParameterDefaults(model)
  return {
    ...defaults,
    providerProfileId: owner?.id ?? '',
    modelConfigId: model?.id ?? '',
    size: defaults.size ?? '',
  }
}

export const resolveImageDraftForProfiles = (
  current: ImageDraftInput,
  profiles: readonly RuntimeImageProfile[],
  defaultModelConfigId?: string,
  catalogLoaded = false,
  preserveInvalidSelection = false,
): ImageDraftDefaults => {
  // An empty snapshot is the startup/loading state. Keep the draft untouched
  // until the main process has returned catalog metadata.
  if (profiles.length === 0 && !catalogLoaded) {
    return {
      providerProfileId: current.providerProfileId ?? '',
      modelConfigId: current.modelConfigId ?? '',
      size: current.size ?? '',
      quality: current.quality ?? 'auto',
      outputFormat: current.outputFormat ?? 'png',
      count: current.count ?? 1,
    }
  }

  const enabledProfiles = profiles.filter((profile) => profile.enabled)
  const currentOwner = enabledProfiles.find((profile) =>
    profile.models.some((model) => model.id === current.modelConfigId),
  )
  const currentModel = currentOwner?.models.find((model) => model.id === current.modelConfigId)
  const configuredDefaultId = defaultModelConfigId ?? ''
  const defaultOwner = enabledProfiles.find((profile) =>
    profile.models.some((model) => model.id === configuredDefaultId),
  )
  const defaultModel = defaultOwner?.models.find((model) => model.id === configuredDefaultId)
  // Never silently switch to the first provider/model. A cleared or disabled
  // global default must leave the selector unconfigured until the user fixes it.
  const preserveCurrent =
    preserveInvalidSelection &&
    current.modelConfigId !== undefined &&
    current.modelConfigId.trim().length > 0 &&
    currentModel === undefined
  const provider = currentOwner ?? (preserveCurrent ? undefined : defaultOwner)
  const model = currentModel ?? (preserveCurrent ? undefined : defaultModel)
  if (!provider || !model) {
    if (preserveInvalidSelection && current.modelConfigId?.trim()) {
      return {
        providerProfileId: current.providerProfileId ?? '',
        modelConfigId: current.modelConfigId,
        size: current.size ?? '',
        quality: current.quality ?? 'auto',
        outputFormat: current.outputFormat ?? 'png',
        count: current.count ?? 1,
      }
    }
    return {
      providerProfileId: '',
      modelConfigId: '',
      size: current.size ?? '',
      quality: current.quality ?? 'auto',
      outputFormat: current.outputFormat ?? 'png',
      count: current.count ?? 1,
    }
  }

  const currentSize = current.size ?? ''
  const currentQuality = current.quality ?? 'auto'
  const currentFormat = current.outputFormat ?? 'png'
  const currentCount = current.count ?? 1

  return {
    providerProfileId: provider.id,
    modelConfigId: model?.id ?? '',
    size: !model.supportedSizes.includes(currentSize)
      ? (model.defaultSize2k ?? model.supportedSizes[0] ?? '')
      : currentSize || model.defaultSize2k || model.supportedSizes[0] || '',
    quality: !model.supportedQualities.includes(currentQuality)
      ? (model.supportedQualities[0] ?? 'auto')
      : currentQuality,
    outputFormat: !model.supportedFormats.includes(currentFormat)
      ? (model.supportedFormats[0] ?? 'png')
      : currentFormat,
    count: Number.isSafeInteger(currentCount) && currentCount > 0 ? Math.min(currentCount, model.maxOutputCount) : 1,
  }
}

export const shouldDeferPendingImageReferenceAcceptance = (
  pendingReferences: readonly StagedReferenceTrayItem[],
  profiles: readonly RuntimeImageProfile[],
  catalogLoaded = false,
): boolean => pendingReferences.length > 0 && profiles.length === 0 && !catalogLoaded
