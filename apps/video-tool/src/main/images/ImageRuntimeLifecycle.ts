import type { ImageArtifact, ImageTaskEvent } from '@hoodmagic/image-core'
import { IMAGE_IPC_CHANNELS } from '../../shared/video'

type ImageRuntimeWindow = {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, event: ImageTaskEvent): void
  }
}

export const createImageRuntimeLifecycle = (dependencies: {
  subscribeToTaskEvents(callback: (event: ImageTaskEvent) => void): () => void
  getWindows(): readonly ImageRuntimeWindow[]
  disposeCoordinator(): Promise<void>
}): { subscribe(): void; dispose(): Promise<void> } => {
  let unsubscribe: (() => void) | undefined
  let disposePromise: Promise<void> | undefined

  return {
    subscribe: () => {
      if (unsubscribe || disposePromise) return
      unsubscribe = dependencies.subscribeToTaskEvents((event) => {
        for (const window of dependencies.getWindows()) {
          try {
            if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
              window.webContents.send(IMAGE_IPC_CHANNELS.taskEvent, event)
            }
          } catch {
            // A window may be destroyed between the guards and send.
          }
        }
      })
    },
    dispose: async () => {
      disposePromise ??= (async () => {
        const removeSubscription = unsubscribe
        unsubscribe = undefined
        removeSubscription?.()
        await dependencies.disposeCoordinator()
      })()
      await disposePromise
    },
  }
}

export const recoverImageRuntime = async (dependencies: {
  readDataStrict(): Promise<{ imageArtifacts: readonly ImageArtifact[] }>
  recoverArtifacts(artifacts: readonly ImageArtifact[]): Promise<unknown>
  recoverStaging(): Promise<void>
  recoverTasks(): Promise<void>
  registerProtocol(): void
  registerIpc(): void
  dispose(): Promise<void>
}): Promise<void> => {
  try {
    const data = await dependencies.readDataStrict()
    await dependencies.recoverArtifacts(data.imageArtifacts)
    await dependencies.recoverStaging()
    await dependencies.recoverTasks()
    dependencies.registerProtocol()
    dependencies.registerIpc()
  } catch (error) {
    await dependencies.dispose()
    throw error
  }
}
