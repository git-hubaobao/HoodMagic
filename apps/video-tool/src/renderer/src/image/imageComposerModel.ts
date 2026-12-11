import type { CreateImageTaskRequest, ImageProviderProfilePublicDto } from '@hoodmagic/image-core'

import type { StagedReferenceTrayItem } from './imageReferenceModel'

export type GenerationMediaKind = 'image' | 'video' | 'audio'

export type ImageComposerState = Readonly<{
  prompt: string
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: number
  referenceImages: readonly StagedReferenceTrayItem[]
  providerProfiles: readonly ImageProviderProfilePublicDto[]
}>

export type BuildImageRequestResult =
  | { ok: true; request: CreateImageTaskRequest }
  | {
      ok: false
      code:
        | 'prompt_required'
        | 'workspace_required'
        | 'provider_required'
        | 'model_required'
        | 'invalid_count'
        | 'reference_expired'
    }

export const buildCreateImageTaskRequest = (
  state: ImageComposerState,
  workspaceItemId: string,
): BuildImageRequestResult => {
  if (state.prompt.trim().length === 0) {
    return { ok: false, code: 'prompt_required' }
  }
  if (workspaceItemId.trim().length === 0) {
    return { ok: false, code: 'workspace_required' }
  }

  const provider = state.providerProfiles.find(
    (candidate) => candidate.id === state.providerProfileId && candidate.enabled,
  )
  if (state.providerProfileId.trim().length === 0 || provider === undefined) {
    return { ok: false, code: 'provider_required' }
  }

  const model = provider.modelConfigs.find((candidate) => candidate.id === state.modelConfigId && candidate.enabled)
  if (state.modelConfigId.trim().length === 0 || model === undefined) {
    return { ok: false, code: 'model_required' }
  }

  if (state.referenceImages.length === 0) {
    if (!model.capabilities.textToImage) {
      return { ok: false, code: 'model_required' }
    }
  } else if (
    !model.capabilities.referenceImage ||
    model.maxReferenceImages <= 0 ||
    state.referenceImages.length > model.maxReferenceImages
  ) {
    return { ok: false, code: 'model_required' }
  }

  if (
    !model.supportedSizes.includes(state.size) ||
    (model.supportedQualities.length > 0 && !model.supportedQualities.includes(state.quality)) ||
    (model.supportedFormats.length > 0 && !model.supportedFormats.includes(state.outputFormat))
  ) {
    return { ok: false, code: 'model_required' }
  }

  if (!Number.isSafeInteger(state.count) || state.count <= 0 || state.count > model.maxOutputCount) {
    return { ok: false, code: 'invalid_count' }
  }

  const nowMs = Date.now()
  for (const reference of state.referenceImages) {
    const expiresAtMs = Date.parse(reference.expiresAt)
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
      return { ok: false, code: 'reference_expired' }
    }
  }

  const request: CreateImageTaskRequest = {
    providerProfileId: state.providerProfileId,
    modelConfigId: state.modelConfigId,
    prompt: state.prompt,
    size: state.size,
    quality: state.quality,
    outputFormat: state.outputFormat,
    count: state.count,
    origin: { kind: 'chat', workspaceItemId },
  }

  if (state.referenceImages.length === 0) {
    return { ok: true, request }
  }

  return {
    ok: true,
    request: {
      providerProfileId: state.providerProfileId,
      modelConfigId: state.modelConfigId,
      prompt: state.prompt,
      size: state.size,
      quality: state.quality,
      outputFormat: state.outputFormat,
      count: state.count,
      origin: { kind: 'chat', workspaceItemId },
      referenceImages: state.referenceImages.map(({ referenceId }) => ({
        source: 'staged_file' as const,
        referenceId,
      })),
      editMode: 'reference' as const,
    },
  }
}
