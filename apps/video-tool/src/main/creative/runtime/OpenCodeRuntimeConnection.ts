import type { ChildProcess } from 'node:child_process'

/** Main-only transport identity. Never carry pipe text, paths or credentials to UI. */
export class OpenCodeRuntimeTransportError extends Error {
  readonly code = 'opencode_transport_failed'
  readonly transportCode?: string
  constructor(readonly phase: 'starting' | 'running', readonly channel: 'stdout' | 'stderr' | 'process', cause?: unknown) {
    super(`opencode_transport_failed:${phase}:${channel}`)
    this.name = 'OpenCodeRuntimeTransportError'
    const code = (cause as NodeJS.ErrnoException | undefined)?.code
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/u.test(code)) this.transportCode = code
  }
}

/** A failed child connection is terminal. Observers may retry reads, but this
 * guard never restarts a runtime or replays a submitted prompt/tool call. */
export class OpenCodeRuntimeConnection {
  private readonly controller = new AbortController()
  private phase: 'starting' | 'running' = 'starting'
  private closed = false
  constructor(child: ChildProcess, onFailure: () => void) {
    const fail = (channel: OpenCodeRuntimeTransportError['channel'], cause?: unknown) => {
      if (this.closed || this.controller.signal.aborted) return
      this.controller.abort(new OpenCodeRuntimeTransportError(this.phase, channel, cause))
      onFailure()
    }
    // Keep these listeners through disposal: a late pipe error must remain
    // consumed even after the adapter has intentionally closed the process.
    child.stdout?.on('error', error => fail('stdout', error))
    child.stderr?.on('error', error => fail('stderr', error))
    child.on('error', error => fail('process', error))
    child.once('exit', () => fail('process'))
  }
  assertHealthy(): void { this.controller.signal.throwIfAborted() }
  ready(): void { this.assertHealthy(); this.phase = 'running' }
  close(): void {
    this.closed = true
    if (!this.controller.signal.aborted) this.controller.abort(new Error('runtime_closed'))
  }
  async run<T>(action: (signal: AbortSignal) => Promise<T>, callerSignal?: AbortSignal): Promise<T> {
    const signal = callerSignal ? AbortSignal.any([this.controller.signal, callerSignal]) : this.controller.signal
    signal.throwIfAborted()
    let rejectAbort!: (reason?: unknown) => void
    const interrupted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
    const abort = () => rejectAbort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      // Also reject an SDK/iterator that does not settle promptly on abort.
      return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return action(signal) }), interrupted])
    } finally { signal.removeEventListener('abort', abort) }
  }
}
