import type { StagedReferenceTrayItem } from '../image/imageReferenceModel'

export type CapturedChatReferenceHandoff = Readonly<{
  deliver(chatId: string, reference: StagedReferenceTrayItem): boolean
  pendingFor(chatId: string): readonly StagedReferenceTrayItem[]
  consume(chatId: string, referenceIds: readonly string[]): void
  reject(chatId: string, referenceIds: readonly string[]): Promise<void>
  discardChat(chatId: string): Promise<void>
  dispose(): Promise<void>
}>

export function createCapturedChatReferenceHandoff(
  options: Readonly<{
    chatExists(chatId: string): boolean
    release(referenceIds: readonly string[]): Promise<void>
    onChange(): void
  }>,
): CapturedChatReferenceHandoff {
  const pendingByChat = new Map<string, Map<string, StagedReferenceTrayItem>>()
  const ownersByReferenceId = new Map<string, string>()
  let disposed = false
  let disposePromise: Promise<void> | undefined

  const removeOwned = (chatId: string, referenceIds: readonly string[]): string[] => {
    const pending = pendingByChat.get(chatId)
    if (!pending) return []
    const removed: string[] = []
    const seen = new Set<string>()
    for (const referenceId of referenceIds) {
      if (seen.has(referenceId) || !pending.has(referenceId)) continue
      seen.add(referenceId)
      pending.delete(referenceId)
      ownersByReferenceId.delete(referenceId)
      removed.push(referenceId)
    }
    if (pending.size === 0) pendingByChat.delete(chatId)
    if (removed.length > 0) options.onChange()
    return removed
  }

  const deliver = (chatId: string, reference: StagedReferenceTrayItem): boolean => {
    if (
      disposed ||
      chatId.trim().length === 0 ||
      reference.referenceId.trim().length === 0 ||
      !options.chatExists(chatId)
    ) {
      return false
    }
    const owner = ownersByReferenceId.get(reference.referenceId)
    if (owner !== undefined) return owner === chatId

    let pending = pendingByChat.get(chatId)
    if (!pending) {
      pending = new Map()
      pendingByChat.set(chatId, pending)
    }
    pending.set(reference.referenceId, reference)
    ownersByReferenceId.set(reference.referenceId, chatId)
    options.onChange()
    return true
  }

  const pendingFor = (chatId: string): readonly StagedReferenceTrayItem[] =>
    disposed ? [] : [...(pendingByChat.get(chatId)?.values() ?? [])]

  const consume = (chatId: string, referenceIds: readonly string[]): void => {
    if (disposed) return
    removeOwned(chatId, referenceIds)
  }

  const reject = async (chatId: string, referenceIds: readonly string[]): Promise<void> => {
    if (disposed) return
    const removed = removeOwned(chatId, referenceIds)
    if (removed.length > 0) await options.release(removed)
  }

  const discardChat = async (chatId: string): Promise<void> => {
    if (disposed) return
    const removed = removeOwned(chatId, [...(pendingByChat.get(chatId)?.keys() ?? [])])
    if (removed.length > 0) await options.release(removed)
  }

  const dispose = (): Promise<void> => {
    if (disposePromise) return disposePromise
    disposed = true
    const referenceIds = [...ownersByReferenceId.keys()]
    pendingByChat.clear()
    ownersByReferenceId.clear()
    if (referenceIds.length > 0) options.onChange()
    disposePromise =
      referenceIds.length > 0 ? Promise.resolve().then(() => options.release(referenceIds)) : Promise.resolve()
    return disposePromise
  }

  return {
    deliver,
    pendingFor,
    consume,
    reject,
    discardChat,
    dispose,
  }
}
