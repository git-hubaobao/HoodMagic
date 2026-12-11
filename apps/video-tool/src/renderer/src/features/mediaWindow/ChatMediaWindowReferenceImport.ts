import type { AssetItem } from '@hoodmagic/video-core'
import type { ChatMediaWindowApi, ChatMediaWindowSession } from '../../../../shared/ipc/chatMediaWindow'

const binding = (session: ChatMediaWindowSession) =>
  JSON.stringify([session.sessionId, session.workspaceItemId, session.source])

export function mergeChatMediaReferenceAssets(
  current: readonly AssetItem[],
  imported: readonly AssetItem[],
): readonly AssetItem[] {
  const items = new Map(current.map((item) => [item.id, item]))
  for (const item of imported) items.set(item.id, item)
  return [...items.values()]
}

/**
 * Main still authorizes the picker, source and returned DTOs. This local guard
 * only prevents a retired UI operation from changing a newer editor instance.
 */
export function createChatMediaWindowReferenceImporter(
  importAssets: ChatMediaWindowApi['importLocalAssets'],
  currentSession: () => ChatMediaWindowSession | undefined,
  mergeAssets: (items: readonly AssetItem[]) => void,
): ChatMediaWindowApi['importLocalAssets'] {
  return async (request) => {
    const captured = currentSession()
    if (!captured || captured.kind !== 'video' || captured.mode !== 'edit')
      throw new Error('The video editing session is unavailable.')
    const identity = binding(captured)
    const result = await importAssets(request)
    const current = currentSession()
    if (!current || current.kind !== 'video' || current.mode !== 'edit' || binding(current) !== identity)
      return { cancelled: true, items: [] }
    if (!result.cancelled && result.items.length) mergeAssets(result.items)
    return result
  }
}
