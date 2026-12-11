export type MediaProviderAdmission = {
  run<T>(providerId: string, operation: () => Promise<T>): Promise<T>
}

export class MediaProviderAdmissionCoordinator implements MediaProviderAdmission {
  private readonly tails = new Map<string, Promise<void>>()
  private mutationBarrier: Promise<void> = Promise.resolve()
  private readonly admissions = new Set<Promise<void>>()

  async run<T>(providerId: string, operation: () => Promise<T>): Promise<T> {
    const barrier = this.mutationBarrier
    let settled!: () => void
    const admission = new Promise<void>((resolve) => {
      settled = resolve
    })
    this.admissions.add(admission)
    try {
      await barrier
      return await this.runForProvider(providerId, operation)
    } finally {
      this.admissions.delete(admission)
      settled()
    }
  }

  /** Only registration and local configuration commits enter this boundary, never remote generation. */
  async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationBarrier
    const pending = [...this.admissions]
    let release!: () => void
    this.mutationBarrier = new Promise<void>((resolve) => {
      release = resolve
    })
    try {
      await previous
      await Promise.all(pending)
      return await operation()
    } finally {
      release()
    }
  }

  private async runForProvider<T>(providerId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(providerId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(
      () => current,
      () => current,
    )
    this.tails.set(providerId, tail)
    await previous.catch(() => undefined)
    try {
      return await operation()
    } finally {
      release()
      if (this.tails.get(providerId) === tail) this.tails.delete(providerId)
    }
  }
}
