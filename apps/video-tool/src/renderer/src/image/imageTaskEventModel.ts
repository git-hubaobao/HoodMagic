import type { ImageArtifactPublicDto, ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'

export type ImageTaskEventModelDependencies = {
  upsertTask(task: ImageTask): void | Promise<void>
  listImageArtifacts(request: { taskId: string }): Promise<ImageArtifactPublicDto[]>
  replaceTaskArtifacts(taskId: string, artifacts: readonly ImageArtifactPublicDto[]): void | Promise<void>
}

const terminalEventTypes = new Set<ImageTaskEvent['type']>(['succeeded', 'failed', 'cancelled'])

export async function reconcileImageTaskEvent(
  event: ImageTaskEvent,
  dependencies: ImageTaskEventModelDependencies,
): Promise<void> {
  if (event.type === 'preview') return // Ephemeral previews never enter durable task/artifact reconciliation.
  await dependencies.upsertTask(event.task)
  if (!terminalEventTypes.has(event.type)) return

  try {
    const artifacts = await dependencies.listImageArtifacts({ taskId: event.task.id })
    await dependencies.replaceTaskArtifacts(event.task.id, artifacts)
  } catch {
    // Artifact refresh is best-effort after the authoritative task update.
  }
}
