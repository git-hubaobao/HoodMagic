export type TextLibraryFormat = 'text/plain' | 'text/markdown'

export type TextLibraryItem = Readonly<{
  id: string
  title: string
  format: TextLibraryFormat
  content: string
  contentHash: string
  characterCount: number
  byteCount: number
  excerpt: string
  createdAt: string
  updatedAt: string
}>

export type TextLibraryItemSummary = Omit<TextLibraryItem, 'content'>

const MAX_TITLE_LENGTH = 160
const MAX_CONTENT_LENGTH = 200_000
const MAX_EXCERPT_LENGTH = 480

const defaultFormat: TextLibraryFormat = 'text/markdown'

const safeText = (value: unknown, maximum: number): string | undefined =>
  typeof value === 'string' && value.length <= maximum ? value : undefined

export const sanitizeTextLibraryItems = (value: unknown): TextLibraryItem[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return []
    const record = candidate as Record<string, unknown>
    const id = safeText(record.id, 256)
    const title = safeText(record.title, MAX_TITLE_LENGTH)
    const content = safeText(record.content, MAX_CONTENT_LENGTH)
    if (content === undefined) return []
    const format = record.format === undefined ? defaultFormat : record.format
    const contentHash = safeText(record.contentHash, 128)
    const characterCount = typeof record.characterCount === 'number' ? record.characterCount : content.length
    const byteCount =
      typeof record.byteCount === 'number' ? record.byteCount : new TextEncoder().encode(content).byteLength
    const excerpt = safeText(record.excerpt, MAX_EXCERPT_LENGTH)
    const createdAt = safeText(record.createdAt, 64)
    const updatedAt = safeText(record.updatedAt, 64)
    if (
      !id ||
      !title ||
      (format !== 'text/plain' && format !== 'text/markdown') ||
      content === undefined ||
      !contentHash ||
      !Number.isSafeInteger(characterCount) ||
      characterCount < 1 ||
      !Number.isSafeInteger(byteCount) ||
      byteCount < 1 ||
      excerpt === undefined ||
      !createdAt ||
      !updatedAt ||
      seen.has(id)
    )
      return []
    seen.add(id)
    return [{ id, title, format, content, contentHash, characterCount, byteCount, excerpt, createdAt, updatedAt }]
  })
}

export const listTextLibraryItems = (items: readonly TextLibraryItem[], search = ''): TextLibraryItemSummary[] => {
  const query = search.trim().toLocaleLowerCase()
  return items
    .filter((item) => !query || `${item.title}\n${item.excerpt}`.toLocaleLowerCase().includes(query))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
    .map(({ content: _content, ...summary }) => summary)
}

export const getTextLibraryItem = (items: readonly TextLibraryItem[], id: string): TextLibraryItem | undefined =>
  items.find((item) => item.id === id)
