import type { ChatTimelineEntry, ChatTimelinePage, ChatTimelineQuery } from '../../../shared/workbench/chatAudio'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
const key = (entry: ChatTimelineEntry) => `${entry.createdAt}|${entry.kind}|${entry.id}`
const invalid = () => new WorkbenchInputError('invalid_chat_audio_request', 'The Chat history cursor is invalid.')
/** One stable keyset boundary across all media. Updates never change message order. */
export class ChatTimelineService {
  static page(entries: readonly ChatTimelineEntry[], query: ChatTimelineQuery): ChatTimelinePage {
    const limit = query.limit ?? 40
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw invalid()
    let before: string | undefined, boundary: string | undefined
    if (query.cursor) {
      try {
        if (query.cursor.length > 4096) throw invalid()
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'))
        if (decoded.owner !== query.workspaceItemId || typeof decoded.before !== 'string' || typeof decoded.boundary !== 'string') throw invalid()
        before = decoded.before; boundary = decoded.boundary
      } catch { throw invalid() }
    }
    const sorted = [...new Map(entries.map(entry => [`${entry.kind}:${entry.id}`, entry])).values()].sort((a,b) => key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0)
    boundary ??= sorted[0] ? key(sorted[0]) : ''
    const eligible = sorted.filter(entry => key(entry) <= boundary! && (!before || key(entry) < before))
    const items = eligible.slice(0, limit), hasMore = eligible.length > items.length
    return { workspaceItemId: query.workspaceItemId, items, total: sorted.length, hasMore, ...(hasMore ? { nextCursor: Buffer.from(JSON.stringify({ owner: query.workspaceItemId, before: key(items[items.length - 1]!), boundary })).toString('base64url') } : {}) }
  }
}
