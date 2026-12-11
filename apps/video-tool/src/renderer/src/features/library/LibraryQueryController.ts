import type { LibraryImportBatch, LibraryListQuery, LibraryPage, LibraryPreview, LibraryRuntimeStatus, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'

export type LibraryQueryState = Readonly<{ query: LibraryListQuery; page?: LibraryPage; loading: boolean; error?: unknown; errorSource?: 'local-directory' | 'cloud-directory'; backgroundError?: unknown; backgroundErrorSource?: 'refresh' | 'connections' | 'imports'; status?: LibraryRuntimeStatus; batches: readonly LibraryImportBatch[]; pending: number; actionError?: unknown }>
export type LibraryPreviewState = Readonly<{ target?: { entryId: string; placementId: string }; preview?: LibraryPreview; loading: boolean; error?: unknown }>

/** Older requests never publish data, errors, or busy flags into a newer view. */
export class LibraryQueryController {
  private state: LibraryQueryState = { query: { scope: { kind: 'local' }, category: 'all', limit: 60, recursive: true }, loading: true, batches: [], pending: 0 }
  private readonly listeners = new Set<() => void>()
  private readonly running = new Map<string, Promise<unknown>>()
  private generation = 0
  private scopeGeneration = 0
  private active = false
  private unsubscribe: (() => void) | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private latestRefresh: Promise<void> | undefined
  constructor(private readonly api: WorkbenchLibraryApi) {}
  readonly snapshot = (): LibraryQueryState => this.state
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  connect(): () => void {
    this.active = true
    this.unsubscribe?.()
    this.unsubscribe = this.api.onWorkbenchLibraryChanged(() => {
      if (!this.active || this.timer) return
      this.timer = setTimeout(() => { this.timer = undefined; void this.refresh(false, 'background') }, 160)
    })
    void this.refresh()
    return () => this.dispose()
  }
  setQuery(query: LibraryListQuery): void {
    this.generation += 1
    this.scopeGeneration += 1
    this.update({ query, loading: true, batches: this.state.batches, pending: this.running.size, ...(this.state.status ? { status: this.state.status } : {}) })
    void this.refresh()
  }
  setPaused(paused: boolean): void {
    this.active = !paused; this.generation += 1; this.scopeGeneration += 1
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.update({ ...this.state, loading: false, error: undefined, actionError: undefined, backgroundError: undefined })
  }
  refresh(append = false, origin: 'manual' | 'background' = 'manual'): Promise<void> {
    if (!this.active) return Promise.resolve()
    // A change notification may arrive while the user is loading the next page.
    // Finish that intent first, then refresh its full visible window.
    if (origin === 'background' && this.state.loading && this.latestRefresh) {
      const scope = this.scopeGeneration
      return this.latestRefresh.then(() => { if (this.active && scope === this.scopeGeneration) return this.refresh(false, 'background') })
    }
    const token = ++this.generation
    const page = this.state.page, query = this.state.query
    const request = append && page?.nextCursor ? { ...query, cursor: page.nextCursor } : query
    this.update({ ...this.state, loading: true, error: undefined })
    const catalogRequest = origin === 'background' && page ? this.readVisibleWindow(query, page.items.length, token) : this.api.listWorkbenchLibrary(request)
    const work = Promise.allSettled([catalogRequest, this.api.getWorkbenchLibraryStatus(), this.api.listWorkbenchImports()]).then(([catalog, runtime, imports]) => {
      if (!this.owns(token)) return
      const error = catalog.status === 'rejected' ? catalog.reason as unknown : undefined
      let nextPage = this.state.page
      if (catalog.status === 'fulfilled') {
        const next = catalog.value
        const items = append && page ? [...page.items, ...next.items.filter((item) => !page.items.some((old) => old.placement.id === item.placement.id))] : next.items
        nextPage = { ...next, items }
      }
      const backgroundError = error && origin === 'background' ? error : runtime.status === 'rejected' ? runtime.reason as unknown : imports.status === 'rejected' ? imports.reason as unknown : undefined
      this.update({ ...this.state, ...(nextPage ? { page: nextPage } : {}), ...(runtime.status === 'fulfilled' ? { status: runtime.value } : {}), batches: imports.status === 'fulfilled' ? imports.value : this.state.batches, loading: false,
        error: origin === 'manual' ? error : undefined, errorSource: query.scope.kind === 'local' ? 'local-directory' : 'cloud-directory',
        backgroundError, backgroundErrorSource: error && origin === 'background' ? 'refresh' : runtime.status === 'rejected' ? 'connections' : 'imports' })
    })
    this.latestRefresh = work
    return work
  }
  private async readVisibleWindow(query: LibraryListQuery, visibleCount: number, token: number): Promise<LibraryPage> {
    // Rebuild only pages already visible. Keep each request within Main's page
    // limit and use fresh cursors so removals do not retain stale rows.
    const pageSize = query.limit ?? 60
    const maximumPages = Math.max(1, Math.ceil(visibleCount / pageSize))
    let next = await this.api.listWorkbenchLibrary(query)
    const items = [...next.items]
    const seen = new Set(items.map(item => item.placement.id))
    for (let index = 1; index < maximumPages && next.nextCursor && this.owns(token); index += 1) {
      next = await this.api.listWorkbenchLibrary({ ...query, cursor: next.nextCursor })
      for (const item of next.items) if (!seen.has(item.placement.id)) { seen.add(item.placement.id); items.push(item) }
    }
    return { ...next, items }
  }
  /** An accepted command remains successful even when its following query fails. */
  run<T>(operationId: string, command: () => Promise<T>): Promise<T> {
    const prior = this.running.get(operationId)
    if (prior) return prior as Promise<T>
    const scope = this.scopeGeneration
    const task = Promise.resolve().then(command).then((result) => { if (this.active && scope === this.scopeGeneration) void this.refresh(false, 'background'); return result }, (error: unknown) => { if (this.active && scope === this.scopeGeneration) this.update({ ...this.state, actionError: error }); throw error }).finally(() => {
      if (this.running.get(operationId) !== task) return
      this.running.delete(operationId)
      if (this.active) this.update({ ...this.state, pending: this.running.size })
    })
    this.running.set(operationId, task)
    if (this.active) this.update({ ...this.state, pending: this.running.size, actionError: undefined })
    return task
  }
  dismissError(): void { this.update({ ...this.state, actionError: undefined, error: undefined, backgroundError: undefined }) }
  /** Read-only catalog requests must not hold navigation hostage. Accepted writes still finish. */
  async commandsSettled(): Promise<void> { await Promise.allSettled([...this.running.values()]) }
  async settled(): Promise<void> { await Promise.allSettled([...this.running.values()]); await this.latestRefresh }
  dispose(): void { this.active = false; this.generation += 1; this.scopeGeneration += 1; this.unsubscribe?.(); this.unsubscribe = undefined; if (this.timer) clearTimeout(this.timer); this.timer = undefined }
  private owns(token: number): boolean { return this.active && token === this.generation }
  private update(state: LibraryQueryState): void { this.state = state; for (const listener of this.listeners) listener() }
}

export class LibraryPreviewController {
  private state: LibraryPreviewState = { loading: false }
  private readonly listeners = new Set<() => void>()
  private generation = 0
  constructor(private readonly api: Pick<WorkbenchLibraryApi, 'previewWorkbenchLibrary'>) {}
  readonly snapshot = (): LibraryPreviewState => this.state
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  async open(entryId: string, placementId: string): Promise<void> {
    const token = ++this.generation
    this.update({ target: { entryId, placementId }, loading: true })
    try {
      const preview = await this.api.previewWorkbenchLibrary(entryId, placementId)
      if (token === this.generation) this.update({ target: { entryId, placementId }, preview, loading: false })
    } catch (error) { if (token === this.generation) this.update({ target: { entryId, placementId }, error, loading: false }) }
  }
  close(): void { this.generation += 1; this.update({ loading: false }) }
  private update(state: LibraryPreviewState): void { this.state = state; for (const listener of this.listeners) listener() }
}
