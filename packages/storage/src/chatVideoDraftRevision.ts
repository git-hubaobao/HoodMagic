/** Main-authored revision/receipts beside user intent. They must survive restart;
 * silently dropping malformed receipts could repeat an already accepted action. */
export type ChatVideoDraftReceipt = Readonly<{ operationId: string; fingerprint: string; revision: number }>
export const MAX_CHAT_VIDEO_DRAFT_RECEIPTS = 1024
export function chatVideoDraftRevision(value: unknown): number {
  if (value === undefined) return 0
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new TypeError('Invalid persisted Chat video draft revision.')
  return Number(value)
}
export function nextChatVideoDraftRevision(value: unknown): number {
  const previous = chatVideoDraftRevision(value)
  if (previous >= Number.MAX_SAFE_INTEGER) throw new RangeError('The Chat video draft revision cannot be incremented safely.')
  return previous + 1
}
export function parseChatVideoDraftReceipts(value: unknown): readonly ChatVideoDraftReceipt[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_CHAT_VIDEO_DRAFT_RECEIPTS) throw new TypeError('Invalid persisted Chat video draft operation receipts.')
  const seen = new Set<string>()
  return value.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new TypeError('Invalid persisted Chat video draft operation receipt.')
    const record = item as Record<string, unknown>
    if (Object.keys(record).some((key) => !['operationId', 'fingerprint', 'revision'].includes(key)) || typeof record.operationId !== 'string' || !record.operationId.trim() || record.operationId.length > 240 || /[\u0000-\u001f\u007f]/u.test(record.operationId) || typeof record.fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(record.fingerprint) || seen.has(record.operationId) || record.revision === undefined) throw new TypeError('Invalid or duplicated persisted Chat video draft operation receipt.')
    seen.add(record.operationId)
    return { operationId: record.operationId, fingerprint: record.fingerprint, revision: chatVideoDraftRevision(record.revision) }
  })
}
