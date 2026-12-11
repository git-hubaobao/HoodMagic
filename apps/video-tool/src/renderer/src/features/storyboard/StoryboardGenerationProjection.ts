import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { StoryboardApi, StoryboardGenerationView } from '../../../../shared/workbench/storyboardContracts'

type CellProjection = Readonly<{ revision: number; activeCommandId: string | null; views: ReadonlyMap<string, StoryboardGenerationView> }>
export type StoryboardGenerationProjection = ReadonlyMap<string, CellProjection>
const empty: StoryboardGenerationProjection = new Map()
export function mergeStoryboardGenerationProjection(state: StoryboardGenerationProjection, views: readonly StoryboardGenerationView[]): StoryboardGenerationProjection {
  const next = new Map(state)
  for (const view of views) {
    if (!Number.isSafeInteger(view.projectionRevision) || view.projectionRevision! < 0 || view.activeCommandId === undefined) continue
    const old = next.get(view.target.cellId)
    if (old && old.revision > view.projectionRevision!) continue
    const commands = new Map(old?.views)
    commands.set(view.commandId, view)
    next.set(view.target.cellId, { revision: view.projectionRevision!, activeCommandId: view.activeCommandId, views: commands })
  }
  return next
}
export function activeStoryboardGeneration(state: StoryboardGenerationProjection, cellId: string): StoryboardGenerationView | undefined {
  const cell = state.get(cellId)
  const view = cell?.activeCommandId ? cell.views.get(cell.activeCommandId) : undefined
  // Activity belongs to Main; an unknown result or a terminal historical update never spins.
  return view && (view.execution?.localActive === true || !view.runId && view.state === 'preparing') ? view : undefined
}
class ProjectionStore {
  value: StoryboardGenerationProjection = empty
  private listeners = new Set<() => void>()
  private stop: (() => void) | undefined
  private epoch = 0
  error: unknown
  private errorListeners = new Set<(error: unknown) => void>()
  subscribeError = (listener: (error: unknown) => void) => { this.errorListeners.add(listener); if(this.error) listener(this.error); return () => { this.errorListeners.delete(listener) } }
  constructor(private readonly api: StoryboardApi, private readonly bookId: string) {}
  snapshot = () => this.value
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      const epoch = ++this.epoch
      const publish = (views: readonly StoryboardGenerationView[]) => {
        if (epoch !== this.epoch) return
        this.value = mergeStoryboardGenerationProjection(this.value, views)
        for (const notify of this.listeners) notify()
      }
      this.stop = this.api.onStoryboardGenerationChanged(view => { if (view.target.bookId === this.bookId) publish([view]) })
      // Subscribe before snapshot; durable revisions make a late snapshot harmless.
      void this.api.listStoryboardBookGenerations({ bookId: this.bookId }).then(publish).catch(error => { if(epoch !== this.epoch) return; this.error = error; for(const listener of this.errorListeners) listener(error) })
    }
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) { ++this.epoch; this.stop?.(); this.stop = undefined; this.value = empty }
    }
  }
}
const noSubscription = () => () => {}
const emptySnapshot = () => empty
const stores = new WeakMap<StoryboardApi, Map<string, ProjectionStore>>()
export function useStoryboardGenerationProjection(api: StoryboardApi | undefined, bookId: string, onError?: (error: unknown) => void): StoryboardGenerationProjection {
  const store = useMemo(() => {
    if (!api) return undefined
    let books = stores.get(api)
    if (!books) { books = new Map(); stores.set(api, books) }
    let found = books.get(bookId)
    if (!found) { found = new ProjectionStore(api, bookId); books.set(bookId, found) }
    return found
  }, [api, bookId])
  const errorHandler = useRef(onError); errorHandler.current = onError
  useEffect(() => store?.subscribeError(error => errorHandler.current?.(error)), [store])
  return useSyncExternalStore(store?.subscribe ?? noSubscription, store?.snapshot ?? emptySnapshot, store?.snapshot ?? emptySnapshot)
}
