import type { StagedReferenceTrayItem } from '../image/imageReferenceModel'

export type AppEffectGenerationGuard = Readonly<{
  start(): Readonly<{
    isCurrent(): boolean
    dispose(): void
  }>
}>

export function createAppEffectGenerationGuard(): AppEffectGenerationGuard {
  let generation = 0

  return {
    start: () => {
      generation += 1
      const currentGeneration = generation
      let disposed = false
      return {
        isCurrent: () => !disposed && generation === currentGeneration,
        dispose: () => {
          disposed = true
        },
      }
    },
  }
}

export async function runWorkspaceItemDeletion<TSession>(
  options: Readonly<{
    itemId: string
    deleteItem(itemId: string): Promise<TSession>
    onConfirmedDeletion?(itemId: string): void
    commitSession(session: TSession): void
    discardChat(itemId: string): Promise<void>
    refreshTasks(): Promise<void>
    onReferenceCleanupError(): void
    onTaskRefreshError(): void
    onDeleted(): void
  }>,
): Promise<void> {
  const nextSession = await options.deleteItem(options.itemId)
  options.onConfirmedDeletion?.(options.itemId)
  options.commitSession(nextSession)
  try {
    await options.discardChat(options.itemId)
  } catch {
    options.onReferenceCleanupError()
  }
  try {
    await options.refreshTasks()
  } catch {
    options.onTaskRefreshError()
  }
  options.onDeleted()
}

export async function stageImageReferenceForCapturedChat(
  options: Readonly<{
    artifactId: string
    chatId: string
    stage(artifactId: string): Promise<StagedReferenceTrayItem>
    deliver(chatId: string, reference: StagedReferenceTrayItem): boolean
    release(referenceIds: readonly string[]): Promise<void>
  }>,
): Promise<void> {
  const staged = await options.stage(options.artifactId)
  if (options.deliver(options.chatId, staged)) return
  await options.release([staged.referenceId])
  throw new Error('Captured Chat reference delivery was rejected.')
}
