import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { VideoTask } from '@hoodmagic/video-core'

import {
  findImageTaskForGenerationRun,
  mergeGenerationTimeline,
  replaceImageArtifactsForTask,
} from './generationTimeline'

export type GenerationHistoryRow =
  | Readonly<{
      kind: 'video'
      id: string
      createdAt: string
      task: VideoTask
    }>
  | Readonly<{
      kind: 'image'
      id: string
      createdAt: string
      task: ImageTask
      artifacts: readonly ImageArtifactPublicDto[]
    }>
  | Readonly<{
      kind: 'audio_v2'
      id: string
      createdAt: string
      run: GenerationRun
      artifacts: readonly GenerationArtifact[]
    }>
  | Readonly<{
      kind: 'video_v2'
      id: string
      createdAt: string
      run: GenerationRun
      artifacts: readonly GenerationArtifact[]
    }>
  | Readonly<{
      kind: 'image_v2'
      id: string
      createdAt: string
      run: GenerationRun
      artifacts: readonly GenerationArtifact[]
      imageTask?: ImageTask
      imageTaskArtifacts: readonly ImageArtifactPublicDto[]
    }>

export const buildGenerationHistoryRows = (
  videoTasks: readonly VideoTask[],
  imageTasks: readonly ImageTask[],
  imageArtifacts: readonly ImageArtifactPublicDto[],
  generationRuns: readonly GenerationRun[] = [],
  generationArtifacts: readonly GenerationArtifact[] = [],
): GenerationHistoryRow[] =>
  mergeGenerationTimeline(videoTasks, imageTasks, generationRuns).map((entry) => {
    if (entry.kind === 'video') return entry
    if (entry.kind === 'video_v2' || entry.kind === 'audio_v2') {
      return {
        ...entry,
        artifacts: generationArtifacts
          .filter((artifact) => artifact.runId === entry.run.id && artifact.mediaKind === entry.run.mediaKind)
          .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id)),
      }
    }
    if (entry.kind === 'image_v2') {
      const imageTask = findImageTaskForGenerationRun(imageTasks, entry.run)
      return {
        ...entry,
        artifacts: generationArtifacts
          .filter((artifact) => artifact.runId === entry.run.id && artifact.mediaKind === 'image')
          .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id)),
        ...(imageTask ? { imageTask } : {}),
        imageTaskArtifacts: imageTask ? replaceImageArtifactsForTask([], imageTask.id, imageArtifacts) : [],
      }
    }

    return {
      ...entry,
      artifacts: replaceImageArtifactsForTask(
        [],
        entry.task.id,
        imageArtifacts.filter((artifact) => artifact.taskId === entry.task.id),
      ),
    }
  })
