/** One open Settings session. Draft credentials never leave process memory. */
export class SettingsDraftSession {
  private readonly values = new Map<string, unknown>()
  private readonly cleanups = new Map<string, () => void>()
  private readonly dirty = new Set<string>()
  private readonly busy = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private revision = 0
  private active = true

  cache<T>(key: string, create: () => T, cleanup?: (value: T) => void): T {
    if (this.values.has(key)) return this.values.get(key) as T
    const value = create()
    if (this.active) {
      this.values.set(key, value)
      if (cleanup) this.cleanups.set(key, () => cleanup(value))
    }
    return value
  }
  remove(key: string): void { this.values.delete(key); this.cleanups.delete(key) }
  put<T>(key: string, value: T): void { if (this.active) this.values.set(key, value) }
  setDirty(key: string, value: boolean): void { this.setFlag(this.dirty, key, value) }
  setBusy(key: string, value: boolean): void { this.setFlag(this.busy, key, value) }
  get hasChanges(): boolean { return this.dirty.size > 0 }
  get hasPendingSave(): boolean { return this.busy.size > 0 }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = (): number => this.revision
  dispose(): void {
    this.active = false
    // Clear nested caches too; a stale callback must not retain draft credentials.
    for (const value of this.values.values()) if (value instanceof Map || value instanceof Set) value.clear()
    this.cleanups.forEach((cleanup) => cleanup())
    this.cleanups.clear(); this.values.clear(); this.dirty.clear(); this.busy.clear(); this.listeners.clear()
  }
  private setFlag(target: Set<string>, key: string, value: boolean): void {
    if (!this.active || target.has(key) === value) return
    if (value) target.add(key); else target.delete(key)
    this.revision += 1
    this.listeners.forEach((listener) => listener())
  }
}
