export type CanvasReloadPhase = 'idle' | 'preparing' | 'loading' | 'failed'

export class CanvasReloadError extends Error {
  constructor(readonly code: 'timeout' | 'changed' | 'pending' | 'composition') {
    super(`Canvas reload ${code}; the current document and undo history are retained.`)
    this.name = 'CanvasReloadError'
  }
}

export type CanvasReloadOperation<T> = Readonly<{
  isCurrent(): boolean
  phase(phase: CanvasReloadPhase): void
  prepare(signal: AbortSignal): Promise<boolean>
  read(signal: AbortSignal): Promise<T | undefined>
  /** Reads may finish after a newer Main event. Retry instead of overwriting it. */
  isStale(value: T): boolean
  commit(value: T): void
  succeeded(): void
  failed(error: unknown): void
}>

/** Only coordinates this mounted Canvas. It never cancels a Main write or generation. */
export class CanvasSurfaceReloadCoordinator {
  private active: { controller: AbortController; promise: Promise<void> } | undefined

  constructor(private readonly timeoutMs = 20_000) {}

  reload<T>(operation: CanvasReloadOperation<T>): Promise<void> {
    if (this.active) return this.active.promise
    const controller = new AbortController()
    const current = () => !controller.signal.aborted && operation.isCurrent()
    let timer: ReturnType<typeof setTimeout> | undefined
    operation.phase('preparing')
    const work = async (): Promise<void> => {
      if (!(await operation.prepare(controller.signal)) || !current()) return
      operation.phase('loading')
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const value = await operation.read(controller.signal)
        if (!current() || value === undefined) return
        if (operation.isStale(value)) continue
        // No await between the final guard and publication.
        operation.commit(value)
        operation.succeeded()
        return
      }
      throw new CanvasReloadError('changed')
    }
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new CanvasReloadError('timeout'))
      }, this.timeoutMs)
    })
    const cancelled = new Promise<void>((resolve) => {
      controller.signal.addEventListener('abort', () => resolve(), { once: true })
    })
    const promise = Promise.race([Promise.resolve().then(work), timeout, cancelled])
      .then(() => {
        if (current()) operation.phase('idle')
      })
      .catch((error: unknown) => {
        if (current()) {
          operation.phase('failed')
          operation.failed(error)
        }
      })
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer)
        controller.abort()
        if (this.active?.controller === controller) this.active = undefined
      })
    this.active = { controller, promise }
    return promise
  }

  cancel(): void {
    this.active?.controller.abort()
  }
}
