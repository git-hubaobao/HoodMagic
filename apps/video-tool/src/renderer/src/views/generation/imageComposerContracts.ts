import type { CreateImageTaskRequest, ImageTask } from '@hoodmagic/image-core'

import type { RuntimeImageProfile } from '../../app/AppImageState'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'

export type RuntimeImageSubmissionState = Readonly<{
  advancedOptions?: CreateImageTaskRequest['advancedOptions']
  prompt: string
  providerProfileId: string
  modelConfigId: string
  size: string
  parameterSelection?: CreateImageTaskRequest['parameterSelection']
  quality: CreateImageTaskRequest['quality']
  outputFormat: CreateImageTaskRequest['outputFormat']
  count: number
  referenceImages: readonly StagedReferenceTrayItem[]
  providerProfiles: readonly RuntimeImageProfile[]
}>

export type RuntimeImageValidationCode =
  | 'prompt_required'
  | 'workspace_required'
  | 'provider_required'
  | 'model_required'
  | 'invalid_count'
  | 'reference_expired'

export type ImageSubmissionResult =
  | Readonly<{ ok: false; code: RuntimeImageValidationCode }>
  | Readonly<{ ok: true; task: ImageTask }>

export type PendingReferenceAcceptance =
  | Readonly<{ status: 'empty' | 'deferred' }>
  | Readonly<{
      status: 'accepted' | 'rejected'
      referenceIds: readonly string[]
    }>
