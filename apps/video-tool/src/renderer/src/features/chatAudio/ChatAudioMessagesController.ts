import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ChatAudioApi, ChatAudioMessageView, ChatAudioMessagePage as ChatAudioPage } from '../../../../shared/workbench/chatAudio'
import { ChatAudioClientError } from '../../../../shared/ipc/chatAudio'
import { chatAudioFailureCode } from './ChatAudioDraftController'

export type ChatAudioMessagesState = Readonly<{
  items: readonly ChatAudioMessageView[]; total: number; nextCursor: string | undefined
  loading: boolean; loadingMore: boolean; error: string | undefined; trash: boolean
  focusedMessageId: string | undefined; focusedRunId: string | undefined; highlightedAt: number
  attemptLoading: ReadonlySet<string>; capped: boolean
}>
type Api = Pick<ChatAudioApi, 'listChatAudioMessages' | 'getChatAudioMessage'>
const failure = () => new ChatAudioClientError({ code: 'chat_audio_history_reply_invalid', retryable: true, outcome: 'unknown' })
const compare = (a: ChatAudioMessageView, b: ChatAudioMessageView) => b.message.createdAt.localeCompare(a.message.createdAt) || b.message.id.localeCompare(a.message.id)
const newerRuns = (left: readonly GenerationRun[], right: readonly GenerationRun[]): readonly GenerationRun[] => {
  const values = new Map(left.map((run) => [run.id, run]))
  for (const run of right) { const previous = values.get(run.id); if (!previous || previous.revision <= run.revision) values.set(run.id, run) }
  return [...values.values()].sort((a, b) => b.submissionSequence - a.submissionSequence || b.id.localeCompare(a.id))
}
const mergeArtifacts = (left: readonly GenerationArtifact[], right: readonly GenerationArtifact[]): readonly GenerationArtifact[] => [...new Map([...left, ...right].map((artifact) => [artifact.id, artifact])).values()]

/** Query-only state: polling and version browsing never create, retry, or move a generation. */
export class ChatAudioMessagesController {
  private state: ChatAudioMessagesState = Object.freeze({ items: [], total: 0, nextCursor: undefined, loading: false, loadingMore: false, error: undefined, trash: false, focusedMessageId: undefined, focusedRunId: undefined, highlightedAt: 0, attemptLoading: new Set<string>(), capped: false })
  private readonly listeners = new Set<() => void>()
  private readonly expanded = new Map<string, ChatAudioMessageView>()
  private pageCount = 1
  private epoch = 0
  private refreshTask: Promise<void> | undefined
  private refreshAgain = false
  private moreTask: Promise<void> | undefined
  private readonly attemptTasks = new Map<string, Promise<void>>()
  private stopped = false
  private focusSequence = 0
  private loadSequence = 0
  constructor(readonly api: Api, readonly workspaceItemId: string, readonly pageSize = 40) {
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new TypeError('Invalid audio history page size.')
  }
  getSnapshot = (): ChatAudioMessagesState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  setTrash(trash: boolean): Promise<void> {
    if (this.state.trash === trash) return this.refresh()
    this.epoch += 1; this.pageCount = 1; this.refreshTask = undefined; this.moreTask = undefined; this.refreshAgain = false; this.expanded.clear(); this.attemptTasks.clear()
    this.set({ items: [], total: 0, nextCursor: undefined, trash, focusedMessageId: undefined, focusedRunId: undefined, error: undefined, attemptLoading: new Set(), loading: false, loadingMore: false, capped: false })
    return this.refresh()
  }
  refresh(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.moreTask) return this.moreTask.then(() => this.refresh())
    if (this.refreshTask) { this.refreshAgain = true; return this.refreshTask }
    const epoch = this.epoch, trash = this.state.trash
    const task = this.refreshPages(epoch, trash).finally(() => {
      if (this.refreshTask !== task) return
      this.refreshTask = undefined
      if (this.refreshAgain && !this.stopped) { this.refreshAgain = false; void this.refresh().catch(() => {}) }
    })
    this.refreshTask = task
    return task
  }
  loadMore(): Promise<void> {
    if (this.moreTask) return this.moreTask
    if (!this.state.nextCursor || this.state.capped || this.stopped) return Promise.resolve()
    if (this.refreshTask) return this.refreshTask.then(() => this.loadMore())
    const epoch = this.epoch, cursor = this.state.nextCursor, trash = this.state.trash
    this.set({ loadingMore: true, error: undefined })
    const task = this.api.listChatAudioMessages({ workspaceItemId: this.workspaceItemId, trash, cursor, limit: this.pageSize }).then((page) => {
      this.validatePage(page)
      if (!this.current(epoch, trash)) return
      const items = this.mergeItems([...this.state.items, ...page.items])
      this.pageCount = this.pageCount + 1
      this.set({ items, total: page.total, nextCursor: page.nextCursor, capped: false, error: undefined })
    }).catch((error: unknown) => { if (this.current(epoch, trash)) this.set({ error: chatAudioFailureCode(error, 'chat_audio_history_load_failed') }); throw error })
      .finally(() => { if (this.moreTask === task) { this.moreTask = undefined; if (this.current(epoch, trash)) this.set({ loadingMore: false }) } })
    this.moreTask = task
    return task
  }
  loadOlderAttempts(messageId: string): Promise<void> {
    const running = this.attemptTasks.get(messageId)
    if (running) return running
    const item = this.state.items.find((item) => item.message.id === messageId)
    if (!item?.nextAttemptCursor) return Promise.resolve()
    const epoch = this.epoch, trash = this.state.trash
    this.set({ attemptLoading: new Set([...this.state.attemptLoading, messageId]), error: undefined })
    const task = this.api.getChatAudioMessage({ workspaceItemId: this.workspaceItemId, messageId, cursor: item.nextAttemptCursor }).then((page) => {
      this.validateItem(page)
      if (!this.current(epoch, trash) || page.message.id !== messageId) return
      const latest = this.state.items.find((row) => row.message.id === messageId)
      if (!latest) return
      const expanded = this.mergeView(latest, page, false)
      this.expanded.set(messageId, expanded)
      this.set({ items: this.state.items.map((row) => row.message.id === messageId ? expanded : row) })
    }).catch((error: unknown) => { if (this.current(epoch, trash)) this.set({ error: chatAudioFailureCode(error, 'chat_audio_attempts_load_failed') }); throw error })
      .finally(() => { if (this.attemptTasks.get(messageId) === task) { this.attemptTasks.delete(messageId); const loading = new Set(this.state.attemptLoading); loading.delete(messageId); this.set({ attemptLoading: loading }) } })
    this.attemptTasks.set(messageId, task)
    return task
  }
  async focus(messageId: string, runId?: string): Promise<void> {
    if (this.stopped) return
    const epoch = this.epoch, sequence = ++this.focusSequence
    const item = await this.api.getChatAudioMessage({ workspaceItemId: this.workspaceItemId, messageId, ...(runId ? { runId } : {}) })
    this.validateItem(item)
    if (runId && !item.generation.runs.some((run) => run.id === runId)) throw failure()
    if (this.stopped || epoch !== this.epoch || sequence !== this.focusSequence) return
    if (item.message.id !== messageId) throw failure()
    const trash = Boolean(item.message.deletedAt)
    // Removed legacy messages stay read only in the common timeline.
    if (this.stopped || sequence !== this.focusSequence) return
    this.expanded.set(item.message.id, item)
    this.set({ items: this.mergeItems([...this.state.items, item]), focusedMessageId: messageId, focusedRunId: runId, highlightedAt: Date.now() })
  }
  async loadMessages(ids: readonly string[]): Promise<void> {
    const epoch = this.epoch, sequence = ++this.loadSequence
    const requested = [...new Set([...ids, ...(this.state.focusedMessageId ? [this.state.focusedMessageId] : [])])]
    const views = await Promise.all(requested.map(messageId => this.api.getChatAudioMessage({ workspaceItemId: this.workspaceItemId, messageId })))
    if (this.stopped || epoch !== this.epoch || sequence !== this.loadSequence) return
    views.forEach(item => this.validateItem(item))
    this.set({ items: views.map(item => { const previous = this.state.items.find(row => row.message.id === item.message.id); return previous ? this.mergeView(previous, item, true) : item }), total: views.length, loading: false })
  }
  clearError(): void { this.set({ error: undefined }) }
  dispose(): void { this.stopped = true; this.epoch += 1; this.listeners.clear(); this.expanded.clear() }

  private async refreshPages(epoch: number, trash: boolean): Promise<void> {
    this.set({ loading: true, error: undefined })
    try {
      const loaded: ChatAudioMessageView[] = []
      let page: ChatAudioPage | undefined, cursor: string | undefined
      for (let count = 0; count < this.pageCount; count += 1) {
        page = await this.api.listChatAudioMessages({ workspaceItemId: this.workspaceItemId, trash, limit: this.pageSize, ...(cursor ? { cursor } : {}) })
        this.validatePage(page)
        if (!this.current(epoch, trash)) return
        loaded.push(...page.items); cursor = page.nextCursor
        if (!cursor) break
      }
      const focused = this.state.focusedMessageId
      if (focused && !loaded.some((item) => item.message.id === focused)) {
        try { const item = await this.api.getChatAudioMessage({ workspaceItemId: this.workspaceItemId, messageId: focused }); this.validateItem(item); if (Boolean(item.message.deletedAt) === trash) loaded.push(item) } catch { /* A deleted/unavailable focused message does not fabricate a new one. */ }
      }
      if (!this.current(epoch, trash) || !page) return
      this.set({ items: this.mergeItems(loaded), total: page.total, nextCursor: cursor, capped: false, error: undefined })
    } catch (error) {
      if (this.current(epoch, trash)) this.set({ error: chatAudioFailureCode(error, 'chat_audio_history_load_failed') })
      throw error
    } finally { if (this.current(epoch, trash)) this.set({ loading: false }) }
  }
  private mergeItems(items: readonly ChatAudioMessageView[]): readonly ChatAudioMessageView[] {
    const map = new Map<string, ChatAudioMessageView>()
    const visible = new Map(this.state.items.map((item) => [item.message.id, item]))
    for (const item of items) {
      this.validateItem(item)
      const expanded = this.expanded.get(item.message.id)
      const previous = map.get(item.message.id) ?? visible.get(item.message.id)
      const value = expanded ? this.mergeView(expanded, item, true) : item
      const merged = previous ? this.mergeView(previous, value, true) : value
      map.set(item.message.id, merged)
      if (expanded) this.expanded.set(item.message.id, merged)
    }
    return [...map.values()].sort(compare)
  }
  private mergeView(previous: ChatAudioMessageView, next: ChatAudioMessageView, firstPage: boolean): ChatAudioMessageView {
    const latest = previous.message.revision > next.message.revision ? previous : next
    // Selection revisions can change without changing the message text/revision.
    const newerSelection = (previous.generation.selection?.revision ?? -1) > (next.generation.selection?.revision ?? -1) ? previous : next
    const cursor = firstPage && previous.generation.runs.length > next.generation.runs.length ? previous.nextAttemptCursor : next.nextAttemptCursor
    const { nextAttemptCursor: _previousCursor, ...base } = latest
    return { ...base, ...(cursor ? { nextAttemptCursor: cursor } : {}), generation: { ...newerSelection.generation, runs: newerRuns(previous.generation.runs, next.generation.runs), artifacts: mergeArtifacts(previous.generation.artifacts, next.generation.artifacts) } }
  }
  private validatePage(page: ChatAudioPage): void {
    if (!page || page.workspaceItemId !== this.workspaceItemId || !Array.isArray(page.items) || page.items.length > 100 || !Number.isSafeInteger(page.total) || page.total < 0 || page.nextCursor !== undefined && (typeof page.nextCursor !== 'string' || page.nextCursor.length > 2048)) throw failure()
    page.items.forEach((item) => this.validateItem(item))
  }
  private validateItem(item: ChatAudioMessageView): void {
    if (!item || item.message.workspaceItemId !== this.workspaceItemId || !item.message.id || !Array.isArray(item.generation.runs) || !Array.isArray(item.generation.artifacts) || item.generation.runs.some((run) => run.mediaKind !== 'audio' || run.owner?.kind !== 'chat' || run.owner.workspaceItemId !== this.workspaceItemId || run.owner.messageId !== item.message.id)) throw failure()
  }
  private current(epoch: number, trash: boolean): boolean { return !this.stopped && epoch === this.epoch && this.state.trash === trash }
  private set(patch: Partial<ChatAudioMessagesState>): void { if (this.stopped) return; this.state = Object.freeze({ ...this.state, ...patch }); for (const listener of this.listeners) { try { listener() } catch { /* Rendering observers do not own accepted history. */ } } }
}
