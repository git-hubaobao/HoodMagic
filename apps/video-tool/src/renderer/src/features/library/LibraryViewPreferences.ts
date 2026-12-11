import { sanitizeLibraryViewPreferences, type LibraryViewPreferences, type LibraryViewTab } from '@hoodmagic/storage'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryListQuery, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'

export type LibraryPreferenceApi = Partial<Pick<VideoToolApi, 'getSettings' | 'patchUserPreferences'>>
export function libraryPreferenceQueriesEqual(left: LibraryListQuery, right: LibraryListQuery): boolean {
  const normalize = (query: LibraryListQuery) => [query.scope.kind, query.scope.kind === 'cloud' ? query.scope.connectionId : '', query.collection ?? '', query.category ?? 'all', query.search ?? '', Object.hasOwn(query, 'folderId') ? query.folderId : '__all__', query.trash === true, query.limit ?? 60, query.recursive ?? true]
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right))
}
export function libraryPreferenceQuery(preferences: LibraryViewPreferences, tab: LibraryViewTab, connectionId?: string): LibraryListQuery {
  const filter = preferences.filters[tab]
  return { scope: tab === 'cloud' && (connectionId || filter?.connectionId) ? { kind: 'cloud', connectionId: connectionId || filter!.connectionId! } : { kind: 'local' }, category: filter?.category ?? 'all', search: filter?.search ?? '', limit: 60, recursive: true, ...(filter?.folderId !== undefined ? { folderId: filter.folderId } : {}), ...(filter?.trash ? { trash: true } : {}), ...(tab === 'portrait' ? { collection: 'portrait' } : {}) }
}
/** Validate a saved folder against the readable scope root before issuing a query that Main would reject. */
export async function resolveLibraryPreferenceQuery(query: LibraryListQuery, api: Pick<WorkbenchLibraryApi, 'listWorkbenchLibrary'>): Promise<LibraryListQuery> {
  if (!query.folderId) return query
  const root = await api.listWorkbenchLibrary({ scope: query.scope, category: 'all', limit: 1 })
  if (root.folders.some(folder => folder.id === query.folderId)) return query
  const { folderId: _missing, ...visibleRoot } = query
  return visibleRoot
}

/** Main settings own persistence. Late loads never replace newer local intent. */
export class LibraryViewPreferenceController {
  value: LibraryViewPreferences = { version: 1, activeTab: 'local', filters: {} }
  private loaded = false
  private edited = false
  private dirty = false
  private readonly editedTabs = new Set<LibraryViewTab>()
  private sending: Promise<void> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private sequence = 0
  private readonly clientId = crypto.randomUUID()
  constructor(private readonly api: LibraryPreferenceApi, private readonly failed: (error: unknown | undefined) => void) {}
  get hasUserIntent(): boolean { return this.edited }
  async load(): Promise<LibraryViewPreferences> {
    try {
      const saved = this.api.getSettings ? sanitizeLibraryViewPreferences((await this.api.getSettings()).libraryViewPreferences) : undefined
      if (saved) this.value = { ...saved, activeTab: this.edited ? this.value.activeTab : saved.activeTab, filters: { ...saved.filters, ...Object.fromEntries([...this.editedTabs].map(tab => [tab, this.value.filters[tab]])) } }
      this.loaded = true; this.failed(undefined); if (this.dirty) this.schedule()
    } catch (error) { this.loaded = false; throw error }
    return this.value
  }
  remember(tab: LibraryViewTab, query?: LibraryListQuery): void {
    this.edited = true; this.dirty = true
    const filters = { ...this.value.filters }
    if (query && ((tab === 'cloud') === (query.scope.kind === 'cloud'))) {
      this.editedTabs.add(tab)
      filters[tab] = { category: query.category ?? 'all', search: query.search ?? '', ...(query.folderId !== undefined ? { folderId: query.folderId } : {}), ...(query.trash ? { trash: true } : {}), ...(query.scope.kind === 'cloud' ? { connectionId: query.scope.connectionId } : {}) }
    }
    this.value = { version: 1, activeTab: tab, filters }
    if (this.loaded) this.schedule()
  }
  private schedule(): void { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = undefined; void this.flush() }, 180) }
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    if (this.sending) return this.sending
    if (!this.loaded || !this.dirty || !this.api.patchUserPreferences) return Promise.resolve()
    this.sending = (async () => {
      while (this.dirty) {
        this.dirty = false
        const sequence = ++this.sequence
        try {
          await this.api.patchUserPreferences!({ operationId: `${this.clientId}:${sequence}`, clientId: this.clientId, sequence, patch: { libraryViewPreferences: this.value } })
          this.failed(undefined)
        } catch (error) { this.dirty = true; this.failed(error); break }
      }
    })().finally(() => { this.sending = undefined })
    return this.sending
  }
}
