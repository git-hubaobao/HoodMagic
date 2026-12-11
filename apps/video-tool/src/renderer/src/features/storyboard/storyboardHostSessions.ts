/** Every editor and operation belongs to one view of a canonical book. */
export type StoryboardHostBarrier = (() => Promise<void>) & { getRevision?: () => string | number | boolean | undefined }
const hosts = new Map<string, Map<string, Map<StoryboardHostBarrier, number>>>()

/** Set membership avoids one simultaneously mounted view replacing another's barrier. */
export function registerStoryboardHost(bookId: string, hostId: string, barrier: StoryboardHostBarrier): () => void {
  let book = hosts.get(bookId)
  if (!book) { book = new Map(); hosts.set(bookId, book) }
  let barriers = book.get(hostId)
  if (!barriers) { barriers = new Map(); book.set(hostId, barriers) }
  barriers.set(barrier,(barriers.get(barrier) ?? 0)+1)
  let registered=true
  return () => {
    if(!registered)return
    registered=false
    const count=barriers!.get(barrier) ?? 0
    if(count>1)barriers!.set(barrier,count-1);else barriers!.delete(barrier)
    if (!barriers!.size && book!.get(hostId) === barriers) book!.delete(hostId)
    if (!book!.size && hosts.get(bookId) === book) hosts.delete(bookId)
  }
}

export async function flushStoryboardHost(bookId: string, hostId: string, excludedBarriers?: ReadonlySet<StoryboardHostBarrier>): Promise<void> {
  // Serial execution preserves document write order; each writer retains its own revision guard.
  const flushed = new Map<StoryboardHostBarrier,ReturnType<NonNullable<StoryboardHostBarrier['getRevision']>>>()
  for (;;) {
    // A panel or a remounted view may register while an earlier writer awaits Main.
    // Read live membership after each receipt so that it joins the same barrier.
    const barrier = [...(hosts.get(bookId)?.get(hostId)?.keys() ?? [])].find(candidate => (!flushed.has(candidate) || candidate.getRevision?.() !== flushed.get(candidate)) && !excludedBarriers?.has(candidate))
    if (!barrier) return
    flushed.set(barrier,barrier.getRevision?.())
    await barrier()
  }
}

export async function flushStoryboardBookHosts(bookId: string, excludedBarriers?: ReadonlySet<StoryboardHostBarrier>): Promise<void> {
  const flushed = new Map<StoryboardHostBarrier,ReturnType<NonNullable<StoryboardHostBarrier['getRevision']>>>()
  for (;;) {
    const barrier = [...(hosts.get(bookId)?.values() ?? [])]
      .flatMap(values => [...values.keys()]).find(candidate => (!flushed.has(candidate) || candidate.getRevision?.() !== flushed.get(candidate)) && !excludedBarriers?.has(candidate))
    if (!barrier) return
    flushed.set(barrier,barrier.getRevision?.())
    await barrier()
  }
}

type CellSessions = Map<string, unknown>
const sessions = new Map<string, Map<string, CellSessions>>()
/** Closing an operation panel unmounts its view, never its in-flight receipt or original command. */
export function storyboardCellSession<T>(bookId: string, hostId: string, cellId: string, create: () => T): T {
  let book = sessions.get(bookId)
  if (!book) { book = new Map(); sessions.set(bookId, book) }
  let host = book.get(hostId)
  if (!host) { host = new Map(); book.set(hostId, host) }
  if (!host.has(cellId)) host.set(cellId, create())
  return host.get(cellId) as T
}
