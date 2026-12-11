import type { CancellationSignal } from '@hoodmagic/generation-core'

export class HostCancellationSignal implements CancellationSignal {
  private readonly controller = new AbortController()

  get aborted(): boolean {
    return this.controller.signal.aborted
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  abort(reason: 'lease_lost' | 'shutdown' | 'user' | 'model_removed'): void {
    const message =
      reason === 'shutdown'
        ? 'Generation runtime is shutting down.'
        : reason === 'lease_lost'
          ? 'Generation execution lease was lost.'
          : 'Generation execution was cancelled.'
    this.controller.abort(
      Object.assign(new Error(message), {
        code: reason === 'user' ? 'aborted' : reason,
      }),
    )
  }

  throwIfAborted(): void {
    if (this.aborted) throw this.controller.signal.reason
  }
}
