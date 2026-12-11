import type { CreateImageTaskRequest, ImageTask, ImageTaskError } from '@hoodmagic/image-core'
import { sanitizeImageTask } from '@hoodmagic/storage'
import type { MediaProviderAdmission } from '../media/mediaProviderAdmission'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { ImageArtifactStore } from './imageArtifactStore'
import type { ImageProviderService } from './imageProviderService'
import {
  ImageProviderServiceError,
  safeImageProviderCode,
  safeImageProviderFailureMessage,
} from './imageProviderService.errors'
import type { ImageReferenceStagingService } from './imageReferenceStagingService'
import type { ImageTaskEventBus } from './imageTaskEventBus'

type ImageTaskCoordinatorDependencies = {
  dataStore: Pick<VideoToolDataStore, 'read' | 'transact'>
  stagingService: Pick<ImageReferenceStagingService, 'acquire' | 'releaseTask'>
  providerService: Pick<ImageProviderService, 'prepare' | 'execute'>
  artifactStore: Pick<ImageArtifactStore, 'persist'>
  eventBus: Pick<ImageTaskEventBus, 'emit'>
  createTaskId?: () => string
  providerAdmission?: MediaProviderAdmission
}

export type { ImageTaskCoordinatorDependencies }

export type CoordinatorErrorCode =
  | 'image_task_coordinator_disposed'
  | 'image_task_not_found'
  | 'image_task_active'
  | 'image_task_configuration_changed'
  | 'image_task_prepare_failed'
  | 'image_task_persist_failed'
  | 'image_task_id_collision'
  | 'image_task_storage_failed'
  | 'image_no_successful_outputs'
  | 'interrupted_ambiguous'
  | 'image_task_internal_error'

export const coordinatorMessages: Record<CoordinatorErrorCode, string> = {
  image_task_coordinator_disposed: 'Image task coordinator is disposed.',
  image_task_not_found: 'Image task was not found.',
  image_task_active: 'Active image tasks cannot be deleted.',
  image_task_configuration_changed: 'Image task configuration changed before execution.',
  image_task_prepare_failed: 'Image task preparation failed.',
  image_task_persist_failed: 'Image task could not be persisted.',
  image_task_id_collision: 'Image task identity already exists.',
  image_task_storage_failed: 'Image task storage operation failed.',
  image_no_successful_outputs: 'The image provider returned no output that could be persisted.',
  interrupted_ambiguous: 'Image generation was interrupted; upstream acceptance and charging are unknown.',
  image_task_internal_error: 'Image task failed unexpectedly.',
}

export class ImageTaskCoordinatorError extends Error {
  constructor(readonly code: CoordinatorErrorCode) {
    super(coordinatorMessages[code])
    this.name = 'ImageTaskCoordinatorError'
  }
}

export type ImageTaskQueueJob = {
  taskId: string
  profileId: string
  controller: AbortController
  cancelled: boolean
  started: boolean
}

export const cloneImageTask = (task: ImageTask): ImageTask => {
  const safe = sanitizeImageTask(task)
  if (!safe) throw new ImageTaskCoordinatorError('image_task_internal_error')
  return safe
}

export const toPublicImageTaskRequest = (task: ImageTask): CreateImageTaskRequest => ({
  ...(task.request.advancedOptions ? { advancedOptions: { ...task.request.advancedOptions } } : {}),
  ...(task.request.runtimeBinding ? { runtimeBinding: { ...task.request.runtimeBinding } } : {}),
  ...(task.request.parameterSelection ? { parameterSelection: { ...task.request.parameterSelection } } : {}),
  providerProfileId: task.request.providerProfileId,
  modelConfigId: task.request.modelConfigId,
  prompt: task.request.prompt,
  size: task.request.size,
  quality: task.request.quality,
  outputFormat: task.request.outputFormat,
  count: task.request.count,
  origin:
    task.request.origin.kind === 'chat'
      ? { kind: 'chat', workspaceItemId: task.request.origin.workspaceItemId }
      : {
          kind: 'workflow',
          workflowId: task.request.origin.workflowId,
          nodeId: task.request.origin.nodeId,
          runId: task.request.origin.runId,
        },
  ...(task.request.editMode !== undefined ? { editMode: task.request.editMode } : {}),
  ...(task.request.editSizeOverride !== undefined ? { editSizeOverride: task.request.editSizeOverride } : {}),
  ...(task.request.referenceImages !== undefined
    ? {
        referenceImages: task.request.referenceImages.map((reference) => ({
          source: 'staged_file' as const,
          referenceId: reference.referenceId,
        })),
      }
    : {}),
  ...(task.request.mask !== undefined
    ? {
        mask: {
          source: 'staged_file' as const,
          referenceId: task.request.mask.referenceId,
        },
      }
    : {}),
})

const safeCode = (value: unknown, fallback: string): string => {
  if (
    value &&
    typeof value === 'object' &&
    'code' in value &&
    typeof value.code === 'string' &&
    /^[a-z0-9_]{1,128}$/.test(value.code)
  ) {
    return value.code
  }
  return fallback
}

const safeProviderCode = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !/^[a-z0-9_]{1,128}$/.test(value)) return undefined
  return value
}

const safeProviderStatus = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 599 ? value : undefined

export const providerFailure = (value: unknown): ImageTaskError => {
  if (!(value instanceof ImageProviderServiceError)) {
    return {
      code: 'image_provider_request_failed',
      message: 'Image provider request failed; upstream acceptance and charging may be unknown.',
    }
  }

  const code = safeProviderCode(value.code) ?? 'image_provider_request_failed'
  const status = safeProviderStatus(value.status)
  const upstreamType = safeImageProviderCode(value.upstreamType)
  const upstreamCode = safeImageProviderCode(value.upstreamCode)
  return {
    code,
    message: safeImageProviderFailureMessage(code, status, upstreamCode),
    ...(status !== undefined ? { status } : {}),
    ...(upstreamType !== undefined ? { upstreamType } : {}),
    ...(upstreamCode !== undefined ? { upstreamCode } : {}),
  }
}

export const providerSubmissionOutcomeUnknown = (value: unknown): boolean =>
  value instanceof ImageProviderServiceError &&
  (value.code === 'image2_request_timeout' ||
    value.code === 'image2_transport_error' ||
    value.code === 'image2_request_aborted')

export const isConfigurationPreparationError = (value: unknown): boolean => {
  const code = safeCode(value, '')
  return (
    code === 'image_provider_not_found' ||
    code === 'image_provider_disabled' ||
    code === 'image_model_not_found' ||
    code === 'image_model_disabled' ||
    code.endsWith('_unsupported') ||
    code.endsWith('_invalid')
  )
}
