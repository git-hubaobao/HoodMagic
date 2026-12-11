/** Transfers an occupied slot directly to its waiter so a new caller cannot steal the wake-up gap. */
export class TextDocumentWorkerSlots {
  private active = 0
  private readonly waiting: (() => void)[] = []
  constructor(private readonly maximum = 2) {}

  async acquire(signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted()
    if (this.active < this.maximum) this.active += 1
    else await new Promise<void>((resolve, reject) => {
      const ready = () => { signal?.removeEventListener('abort', abort); resolve() }
      const abort = () => {
        const index = this.waiting.indexOf(ready)
        if (index < 0) return
        this.waiting.splice(index, 1); reject(signal?.reason)
      }
      this.waiting.push(ready); signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
    let released = false
    const release = () => {
      if (released) return
      released = true
      const next = this.waiting.shift()
      if (next) next()
      else this.active -= 1
    }
    if (signal?.aborted) { release(); signal.throwIfAborted() }
    return release
  }
}
