export type LibraryViewTab = 'local' | 'cloud' | 'portrait'
export type LibraryViewFilter = { category: 'all' | 'text' | 'image' | 'video' | 'audio' | 'other'; search: string; folderId?: string | null; trash?: boolean; connectionId?: string }
export type LibraryViewPreferences = { version: 1; activeTab: LibraryViewTab; filters: Partial<Record<LibraryViewTab, LibraryViewFilter>> }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const tabs: readonly string[] = ['local', 'cloud', 'portrait']
const pointer = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/u.test(value)

/** UI filters only. No pagination tokens, credentials, paths, URLs or model bindings. */
export function parseLibraryViewPreferences(value: unknown): LibraryViewPreferences {
  if (!record(value) || Object.keys(value).some(key => !['version', 'activeTab', 'filters'].includes(key)) || value.version !== 1 || !tabs.includes(String(value.activeTab)) || !record(value.filters) || Object.keys(value.filters).some(key => !tabs.includes(key))) throw new TypeError('Invalid library view preferences.')
  const filters: LibraryViewPreferences['filters'] = {}
  for (const tab of tabs as LibraryViewTab[]) {
    const row = value.filters[tab]
    if (row === undefined) continue
    if (!record(row) || Object.keys(row).some(key => !['category', 'search', 'folderId', 'trash', 'connectionId'].includes(key)) || !['all', 'text', 'image', 'video', 'audio', 'other'].includes(String(row.category)) || typeof row.search !== 'string' || row.search.length > 500 || /[\u0000-\u001f\u007f]/u.test(row.search) || (row.folderId !== undefined && row.folderId !== null && !pointer(row.folderId)) || (row.trash !== undefined && typeof row.trash !== 'boolean') || (row.connectionId !== undefined && (tab !== 'cloud' || !pointer(row.connectionId)))) throw new TypeError('Invalid library view filter.')
    filters[tab] = { category: row.category as LibraryViewFilter['category'], search: row.search, ...(row.folderId !== undefined ? { folderId: row.folderId as string | null } : {}), ...(row.trash !== undefined ? { trash: row.trash as boolean } : {}), ...(typeof row.connectionId === 'string' ? { connectionId: row.connectionId } : {}) }
  }
  return { version: 1, activeTab: value.activeTab as LibraryViewTab, filters }
}
export function sanitizeLibraryViewPreferences(value: unknown): LibraryViewPreferences | undefined {
  try { return value === undefined ? undefined : parseLibraryViewPreferences(value) } catch { return undefined }
}
