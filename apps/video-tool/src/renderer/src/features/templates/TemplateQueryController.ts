import type { WorkbenchTemplateDetail, WorkbenchTemplateOperation, WorkbenchTemplatePage, WorkbenchTemplateQuery, WorkbenchTemplatesApi } from '../../../../shared/workbench/templates'

export type TemplateQueryState = Readonly<{ query: WorkbenchTemplateQuery; page?: WorkbenchTemplatePage; loading: boolean; error?: unknown; operations: readonly WorkbenchTemplateOperation[]; pending: number; actionError?: unknown; purgeRefreshFailed?: boolean }>
export type TemplateDetailState = Readonly<{ target?: { id: string; version?: number }; detail?: WorkbenchTemplateDetail; loading: boolean; error?: unknown }>

/** Query lifetimes guard successes, failures and busy state; a late reply cannot replace another folder. */
export class TemplateQueryController {
  private state: TemplateQueryState
  private readonly listeners = new Set<() => void>()
  private readonly actions = new Map<string, Promise<unknown>>()
  private readonly confirmedPurges = new Set<string>()
  private purgeNeedsRefresh = false
  private active = false
  private generation = 0
  private unsubscribe: (() => void) | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private latestRefresh: Promise<void> | undefined
  private readonly rememberedPages = new Map<string, { query: string; page: WorkbenchTemplatePage }>()
  constructor(private readonly api: Pick<WorkbenchTemplatesApi, 'queryWorkbenchTemplates' | 'listWorkbenchTemplateOperations' | 'onWorkbenchTemplatesChanged'>, kind: 'prompt' | 'canvas' = 'prompt') { this.state = { query: { kind, recursive: true, limit: 60 }, loading: true, operations: [], pending: 0 } }
  readonly snapshot = (): TemplateQueryState => this.state
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  connect(): () => void {
    this.active = true; this.unsubscribe?.()
    this.unsubscribe = this.api.onWorkbenchTemplatesChanged(() => {
      if (!this.active || this.timer) return
      this.timer = setTimeout(() => { this.timer = undefined; void this.refresh() }, 140)
    })
    void this.refresh()
    return () => { this.active = false; ++this.generation; this.unsubscribe?.(); this.unsubscribe = undefined; if (this.timer) clearTimeout(this.timer); this.timer = undefined }
  }
  setQuery(query: WorkbenchTemplateQuery): void {
    const { cursor: _cursor, ...next } = query
    if (this.state.page) this.rememberedPages.set(this.state.query.kind ?? 'prompt', { query: JSON.stringify(this.state.query), page: this.state.page })
    const remembered = this.rememberedPages.get(next.kind ?? 'prompt')
    const retained = remembered?.query === JSON.stringify(next) ? remembered.page : undefined
    this.generation += 1
    this.update({ query: next, ...(retained ? { page: retained } : {}), loading: true, operations: this.state.operations, pending: this.actions.size })
    void this.refresh()
  }
  refresh(append = false): Promise<void> {
    if (!this.active || append && (!this.state.page?.nextCursor || this.state.loading)) return Promise.resolve()
    const generation = ++this.generation, page = this.state.page, query = this.state.query
    const request = append ? { ...query, cursor: page!.nextCursor! } : query
    this.update({ ...this.state, loading: true, error: undefined })
    // Revalidate the whole visible window. Returning to a type or receiving an event
    // must not collapse a previously paged list to its first page and lose its scroll anchor.
    const readWindow = async (): Promise<WorkbenchTemplatePage> => {
      let result = await this.api.queryWorkbenchTemplates(request)
      if (append) return result
      const targetCount = page?.items.length ?? 0, cursors = new Set<string>()
      while (this.owns(generation) && result.items.length < targetCount && result.nextCursor) {
        if (cursors.has(result.nextCursor)) throw new Error('template_cursor_did_not_advance')
        cursors.add(result.nextCursor)
        const next = await this.api.queryWorkbenchTemplates({ ...query, cursor: result.nextCursor })
        if (next.revision !== result.revision) throw Object.assign(new Error('Templates changed during refresh'), { code: 'template_revision_conflict' })
        const ids = new Set(result.items.map(item => item.id))
        result = { ...next, items: [...result.items, ...next.items.filter(item => !ids.has(item.id))] }
      }
      return result
    }
    const work = Promise.all([readWindow(), this.api.listWorkbenchTemplateOperations()]).then(([next, operations]) => {
      if (!this.owns(generation)) return
      if (append && page && next.revision !== page.revision) { void this.refresh(); return }
      const items = append && page ? [...page.items, ...next.items.filter((item) => !page.items.some((old) => old.id === item.id))] : next.items
      this.purgeNeedsRefresh = false
      this.update({ ...this.state, page: this.withoutPurged({ ...next, items }), operations, loading: false, error: undefined, purgeRefreshFailed: false })
    }).catch((error: unknown) => { if (this.owns(generation)) this.update({ ...this.state, loading: false, error, purgeRefreshFailed: this.purgeNeedsRefresh }) })
    this.latestRefresh = work; return work
  }
  run<T>(operationId: string, action: () => Promise<T>, options?: { purgedIds: readonly string[] }): Promise<T> {
    const previous = this.actions.get(operationId)
    if (previous) return previous as Promise<T>
    const generation = this.generation
    const work = Promise.resolve().then(action).then((result) => {
      if (options?.purgedIds.length) {
        for (const id of options.purgedIds) this.confirmedPurges.add(id)
        this.purgeNeedsRefresh = true
        for (const [kind, remembered] of this.rememberedPages) this.rememberedPages.set(kind, { ...remembered, page: this.withoutPurged(remembered.page) })
        if (this.active && this.state.page) this.update({ ...this.state, page: this.withoutPurged(this.state.page) })
      }
      // Do not turn an accepted mutation into a failed save when a list refresh is unavailable.
      if (this.active) void this.refresh()
      return result
    }, (error: unknown) => {
      if (this.owns(generation)) this.update({ ...this.state, actionError: error })
      throw error
    }).finally(() => {
      if (this.actions.get(operationId) !== work) return
      this.actions.delete(operationId)
      if (this.active) this.update({ ...this.state, pending: this.actions.size })
    })
    this.actions.set(operationId, work)
    if (this.active) this.update({ ...this.state, pending: this.actions.size, actionError: undefined })
    return work
  }
  dismissError(): void { if (this.active) this.update({ ...this.state, actionError: undefined }) }
  async settled(): Promise<void> { await Promise.allSettled([...this.actions.values()]); await this.latestRefresh }
  private withoutPurged(page: WorkbenchTemplatePage): WorkbenchTemplatePage {
    const items = page.items.filter(item => !this.confirmedPurges.has(item.id))
    return { ...page, items, total: Math.max(0, page.total - (page.items.length - items.length)) }
  }
  private owns(generation: number): boolean { return this.active && generation === this.generation }
  private update(state: TemplateQueryState): void { this.state = state; for (const listener of this.listeners) listener() }
}

export class TemplateDetailController {
  private state: TemplateDetailState = { loading: false }
  private generation = 0
  private readonly listeners = new Set<() => void>()
  constructor(private readonly api: Pick<WorkbenchTemplatesApi, 'getWorkbenchTemplate'>) {}
  readonly snapshot = (): TemplateDetailState => this.state
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  async open(id: string, version?: number): Promise<void> {
    const generation = ++this.generation, target = { id, ...(version === undefined ? {} : { version }) }
    this.update({ target, loading: true })
    try { const detail = await this.api.getWorkbenchTemplate(id, version); if (generation === this.generation) this.update({ target, detail, loading: false }) }
    catch (error) { if (generation === this.generation) this.update({ target, loading: false, error }) }
  }
  close(): void { ++this.generation; this.update({ loading: false }) }
  private update(state: TemplateDetailState): void { this.state = state; for (const listener of this.listeners) listener() }
}
