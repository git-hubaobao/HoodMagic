import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { VideoTask } from '@hoodmagic/video-core'

export type ChatGenerationTimelineEntry = LegacyGenerationTimelineEntry | Readonly<{ kind: 'audio'; id: string; createdAt: string; item: import('../../../shared/workbench/chatAudio').ChatAudioMessageView }>

export type LegacyGenerationTimelineEntry =
  | Readonly<{ kind: 'video'; id: string; createdAt: string; task: VideoTask }>
  | Readonly<{ kind: 'image'; id: string; createdAt: string; task: ImageTask }>

export type GenerationTimelineEntry =
  | LegacyGenerationTimelineEntry
  | Readonly<{ kind: 'audio_v2'; id: string; createdAt: string; run: GenerationRun }>
  | Readonly<{ kind: 'video_v2'; id: string; createdAt: string; run: GenerationRun }>
  | Readonly<{ kind: 'image_v2'; id: string; createdAt: string; run: GenerationRun }>

const compareCodePoints = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

const compareArtifacts = (left: ImageArtifactPublicDto, right: ImageArtifactPublicDto): number =>
  left.outputIndex - right.outputIndex || compareCodePoints(left.id, right.id)

const orderedUniqueArtifacts = (artifacts: readonly ImageArtifactPublicDto[]): ImageArtifactPublicDto[] => {
  const seen = new Set<string>()
  const result: ImageArtifactPublicDto[] = []

  for (const artifact of [...artifacts].sort(compareArtifacts)) {
    if (seen.has(artifact.id)) continue
    seen.add(artifact.id)
    result.push(artifact)
  }

  return result
}

export const filterImageTasksForChat = (tasks: readonly ImageTask[], workspaceItemId: string): ImageTask[] => {
  if (workspaceItemId.trim().length === 0) return []

  return tasks.filter(
    (task) =>
      task.request.origin.kind === 'chat' &&
      task.request.origin.workspaceItemId === workspaceItemId &&
      task.request.origin.workspaceItemId.trim().length > 0,
  )
}

export const upsertImageTask = (tasks: readonly ImageTask[], task: ImageTask): ImageTask[] => {
  let replaced = false
  const result: ImageTask[] = []

  for (const candidate of tasks) {
    if (candidate.id !== task.id) {
      result.push(candidate)
      continue
    }
    if (replaced) continue
    result.push(task)
    replaced = true
  }

  return replaced ? result : [...tasks, task]
}

export const replaceImageArtifactsForTask = (
  artifacts: readonly ImageArtifactPublicDto[],
  taskId: string,
  replacements: readonly ImageArtifactPublicDto[],
): ImageArtifactPublicDto[] => [
  ...artifacts.filter((artifact) => artifact.taskId !== taskId),
  ...orderedUniqueArtifacts(replacements.filter((artifact) => artifact.taskId === taskId)),
]

export const findImageTaskForGenerationRun = (
  imageTasks: readonly ImageTask[],
  run: GenerationRun,
): ImageTask | undefined => {
  if (run.mediaKind !== 'image' || !run.providerBinding?.providerTaskId) return undefined

  return imageTasks.find((task) => {
    const origin = task.request.origin
    return (
      task.id === run.providerBinding?.providerTaskId &&
      origin.kind === 'workflow' &&
      origin.workflowId === run.workflowId &&
      origin.nodeId === run.nodeId &&
      origin.runId === run.id
    )
  })
}

const parsedTimestamp = (createdAt: string): number | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(createdAt)) {
    return undefined
  }
  const timestamp = Date.parse(createdAt)
  if (!Number.isFinite(timestamp)) return undefined
  return new Date(timestamp).toISOString() === createdAt ? timestamp : undefined
}

const compareTimelineEntries = (left: GenerationTimelineEntry, right: GenerationTimelineEntry): number => {
  const leftTime = parsedTimestamp(left.createdAt)
  const rightTime = parsedTimestamp(right.createdAt)

  if (leftTime !== undefined && rightTime === undefined) return -1
  if (leftTime === undefined && rightTime !== undefined) return 1
  if (leftTime !== undefined && rightTime !== undefined && leftTime !== rightTime) {
    return rightTime - leftTime
  }

  return compareCodePoints(left.id, right.id) || compareCodePoints(left.kind, right.kind)
}

export function mergeGenerationTimeline(
  videoTasks: readonly VideoTask[],
  imageTasks: readonly ImageTask[],
): LegacyGenerationTimelineEntry[]
export function mergeGenerationTimeline(
  videoTasks: readonly VideoTask[],
  imageTasks: readonly ImageTask[],
  generationRuns: readonly GenerationRun[],
): GenerationTimelineEntry[]
export function mergeGenerationTimeline(
  videoTasks: readonly VideoTask[],
  imageTasks: readonly ImageTask[],
  generationRuns: readonly GenerationRun[] = [],
): GenerationTimelineEntry[] {
  const supersededVideoTaskIds = new Set(
    generationRuns.flatMap((run) => [run.legacySource?.legacyRunId, run.providerBinding?.providerTaskId]),
  )
  const supersededImageTaskIds = new Set(
    generationRuns.flatMap((run) => {
      const task = findImageTaskForGenerationRun(imageTasks, run)
      return task ? [task.id] : []
    }),
  )
  return [
    ...videoTasks
      .filter((task) => !supersededVideoTaskIds.has(task.id) && !supersededVideoTaskIds.has(task.providerTaskId))
      .map(
        (task): GenerationTimelineEntry => ({
          kind: 'video',
          id: task.id,
          createdAt: task.createdAt,
          task,
        }),
      ),
    ...generationRuns
      .filter((run) => run.mediaKind === 'video' || run.mediaKind === 'image' || run.mediaKind === 'audio')
      .map(
        (run): GenerationTimelineEntry => ({
          kind: run.mediaKind === 'audio' ? 'audio_v2' : run.mediaKind === 'image' ? 'image_v2' : 'video_v2',
          id: run.id,
          createdAt: run.acceptedAt,
          run,
        }),
      ),
    ...imageTasks
      .filter((task) => !supersededImageTaskIds.has(task.id))
      .map(
        (task): GenerationTimelineEntry => ({
          kind: 'image',
          id: task.id,
          createdAt: task.createdAt,
          task,
        }),
      ),
  ].sort(compareTimelineEntries)
}
