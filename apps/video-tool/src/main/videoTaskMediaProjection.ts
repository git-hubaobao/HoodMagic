import { randomUUID } from 'node:crypto'
import type { VideoTask } from '@hoodmagic/video-core'

import { withControlledMediaRecoveryUrl } from './media/ControlledMediaResourceUrl'
import { type MediaArtifactLocation, toControlledMediaArtifactUrl } from './media/registerMediaArtifactProtocol'
import { mimeTypeForVideoResultPath } from './videos/videoResultStore'

export const LOCAL_SAVE_ERROR = Object.freeze({
  code: 'video_result_save_failed',
  message: 'Video result could not be saved locally. Retry while the provider result is still available.',
})

export const repairVideoTaskMediaUrls = (task: VideoTask): VideoTask => {
  const { localFileUrl: _localFileUrl, raw: _raw, videoBase64: _videoBase64, videoMimeType: _videoMimeType, ...taskWithoutLocalFileUrl } = task
  const { videoUrl, lastFrameUrl } = task
  const localFileUrl = task.localFilePath ? toControlledMediaArtifactUrl(task.id) : undefined

  return {
    ...taskWithoutLocalFileUrl,
    ...(videoUrl ? { videoUrl } : {}),
    ...(lastFrameUrl ? { lastFrameUrl } : {}),
    ...(localFileUrl ? { localFileUrl } : {}),
  }
}

// Main-private resource revisions are stable across ordinary list/event reads.
// A newly persisted/recovered local result must not reuse Chromium's failed
// resource cache. The persisted task and its business identity stay canonical.
const rendererPreviewRevisions = new Map<string, { filePath: string; updatedAt: string; recoveryId?: string }>()

export const toRendererVideoTask = (task: VideoTask): VideoTask => {
  const { localFilePath: _localFilePath, acceptedRecipe: _acceptedRecipe, ...rendererTask } = repairVideoTaskMediaUrls(task)
  if (task.origin?.kind !== 'workflow' && task.localFilePath && rendererTask.localFileUrl) {
    const previous = rendererPreviewRevisions.get(task.id)
    const changed = previous && (previous.filePath !== task.localFilePath || previous.updatedAt !== task.updatedAt)
    const revision = {
      filePath: task.localFilePath,
      updatedAt: task.updatedAt,
      ...(changed ? { recoveryId: randomUUID() } : previous?.recoveryId ? { recoveryId: previous.recoveryId } : {}),
    }
    rendererPreviewRevisions.set(task.id, revision)
    if (revision.recoveryId)
      rendererTask.localFileUrl = withControlledMediaRecoveryUrl(rendererTask.localFileUrl, revision.recoveryId)
  }
  if (rendererTask.request) {
    const {officialAssetReferences: _officialProof, ...publicRequest} = rendererTask.request
    rendererTask.request = publicRequest
  }
  return rendererTask
}

export const resolvePersistedVideoArtifact = (
  tasks: readonly VideoTask[],
  artifactId: string,
): MediaArtifactLocation | undefined => {
  try {
    toControlledMediaArtifactUrl(artifactId)
  } catch {
    return undefined
  }
  const task = tasks.find((candidate) => candidate.id === artifactId)
  if (!task?.localFilePath) return undefined
  const mimeType = mimeTypeForVideoResultPath(task.localFilePath)
  return mimeType ? { filePath: task.localFilePath, mimeType } : undefined
}

export const markVideoLocalSavePending = (task: VideoTask): VideoTask => {
  const {
    localFilePath: _localFilePath,
    localFileUrl: _localFileUrl,
    outputDurationSeconds: _outputDurationSeconds,
    localSaveError: _localSaveError,
    ...taskWithoutLocalResult
  } = task
  return {
    ...taskWithoutLocalResult,
    localSaveStatus: 'pending',
    updatedAt: new Date().toISOString(),
  }
}

export const markVideoLocalSaveSucceeded = (
  task: VideoTask,
  filePath: string,
  fileUrl: string,
  outputDurationSeconds?: number,
): VideoTask => {
  const { localSaveError: _localSaveError, ...taskWithoutLocalSaveError } = task
  return {
    ...taskWithoutLocalSaveError,
    localFilePath: filePath,
    localFileUrl: fileUrl,
    localSaveStatus: 'saved',
    ...(outputDurationSeconds !== undefined ? { outputDurationSeconds } : {}),
    updatedAt: new Date().toISOString(),
  }
}

export const markVideoLocalSaveFailed = (task: VideoTask): VideoTask => {
  const {
    localFilePath: _localFilePath,
    localFileUrl: _localFileUrl,
    outputDurationSeconds: _outputDurationSeconds,
    ...taskWithoutLocalResult
  } = task
  return {
    ...taskWithoutLocalResult,
    localSaveStatus: 'failed',
    localSaveError: { ...LOCAL_SAVE_ERROR },
    updatedAt: new Date().toISOString(),
  }
}
