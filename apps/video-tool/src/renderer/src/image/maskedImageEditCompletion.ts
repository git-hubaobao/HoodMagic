import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoToolApi } from '../../../shared/video'

/** Subscribe before creating so a fast local completion cannot overtake the IPC reply. */
export async function submitMaskedImageEditAndWait(
  options: Readonly<{
    api: Pick<VideoToolApi, 'onImageTaskEvent' | 'listImageTasks'>
    create(): Promise<ImageTask>
    onCreated(task: ImageTask): void
    failureMessage(task: ImageTask): string
  }>,
): Promise<void> {
  const pending = new Map<string, ImageTask>()
  let targetId: string | undefined
  let complete: (task: ImageTask) => void = () => undefined
  const terminal = new Promise<ImageTask>((resolve) => {
    complete = resolve
  })
  const observe = (task: ImageTask): void => {
    if (task.status === 'queued' || task.status === 'running') return
    if (!targetId) pending.set(task.id, task)
    else if (task.id === targetId) complete(task)
  }
  const unsubscribe = options.api.onImageTaskEvent((event) => observe(event.task))
  try {
    const task = await options.create()
    targetId = task.id
    options.onCreated(task)
    observe(pending.get(task.id) ?? task)
    pending.clear()
    // A restart/reconnect snapshot also covers a completion notification missed by the renderer.
    const snapshot = await options.api.listImageTasks().catch(() => [])
    const current = snapshot.find((candidate) => candidate.id === task.id)
    if (current) observe(current)
    const result = await terminal
    if (result.status !== 'succeeded') throw new Error(options.failureMessage(result))
  } finally {
    unsubscribe()
  }
}
