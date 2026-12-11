import type { ObjectStorageConfig } from '@hoodmagic/video-core'

type Entry = { value: ObjectStorageConfig; baseline: ObjectStorageConfig; revision: number }
export type ObjectStorageDraftSubmission = Readonly<{ key: string; revision: number; value: ObjectStorageConfig }>
const copy = (value: ObjectStorageConfig): ObjectStorageConfig => structuredClone(value)
const equal = (left: ObjectStorageConfig, right: ObjectStorageConfig) => JSON.stringify(left) === JSON.stringify(right)

/** Isolated to an open Settings session; contains no persistence or logging methods. */
export class ObjectStorageDraftStore {
  private readonly entries = new Map<string, Entry>()
  private activeKey: string
  constructor(initial: ObjectStorageConfig) {
    this.activeKey = initial.connectionId ?? 'legacy-default'
    this.entries.set(this.activeKey, { value: copy(initial), baseline: copy(initial), revision: 0 })
  }
  get value(): ObjectStorageConfig { return copy(this.entries.get(this.activeKey)!.value) }
  get dirty(): boolean { return [...this.entries.values()].some((entry) => !equal(entry.value, entry.baseline)) }
  get activeDirty(): boolean { const entry = this.entries.get(this.activeKey)!; return !equal(entry.value, entry.baseline) }
  capture(): ObjectStorageDraftSubmission { const entry = this.entries.get(this.activeKey)!; return { key: this.activeKey, revision: entry.revision, value: copy(entry.value) } }
  update(patch: Partial<ObjectStorageConfig>): ObjectStorageConfig {
    const entry = this.entries.get(this.activeKey)!
    const value = { ...entry.value, ...patch }
    if (!equal(entry.value, value)) { entry.value = value; entry.revision += 1 }
    return this.value
  }
  select(config: ObjectStorageConfig): ObjectStorageConfig {
    const key = config.connectionId ?? 'new-connection'
    if (!this.entries.has(key)) this.entries.set(key, { value: copy(config), baseline: copy(config), revision: 0 })
    this.activeKey = key
    return this.value
  }
  /** Read-only refreshes do not replace edits or change the selected connection. */
  refresh(config: ObjectStorageConfig): ObjectStorageConfig {
    const key = config.connectionId ?? 'legacy-default'
    const entry = this.entries.get(key)
    if (entry && equal(entry.value, entry.baseline)) { entry.value = copy(config); entry.baseline = copy(config) }
    return this.value
  }
  bindLegacy(configurations: readonly ObjectStorageConfig[]): ObjectStorageConfig {
    const legacy = this.entries.get('legacy-default')
    const saved = legacy && configurations.find((item) => item.connectionId === 'legacy-oss' && item.vendor === legacy.baseline.vendor && item.bucket === legacy.baseline.bucket)
    if (legacy && saved && !this.entries.has('legacy-oss')) {
      legacy.value = { ...legacy.value, connectionId: 'legacy-oss', name: legacy.value.name ?? saved.name ?? legacy.value.vendor }
      legacy.baseline = { ...legacy.baseline, connectionId: 'legacy-oss', name: legacy.baseline.name ?? saved.name ?? legacy.baseline.vendor }
      this.entries.set('legacy-oss', legacy); this.entries.delete('legacy-default')
      if (this.activeKey === 'legacy-default') this.activeKey = 'legacy-oss'
    }
    return this.value
  }
  /** An accepted save clears only the submitted revision of the submitted connection. */
  accept(submission: ObjectStorageDraftSubmission, saved: ObjectStorageConfig): ObjectStorageConfig {
    const entry = this.entries.get(submission.key)
    if (!entry) return this.value
    const targetKey = saved.connectionId ?? submission.key
    const wasCurrent = this.activeKey === submission.key
    if (entry.revision === submission.revision) entry.value = copy(saved)
    else if (saved.connectionId) entry.value = { ...entry.value, connectionId: saved.connectionId }
    entry.baseline = copy(saved)
    this.entries.set(targetKey, entry)
    if (targetKey !== submission.key) this.entries.delete(submission.key)
    if (wasCurrent) this.activeKey = targetKey
    return this.value
  }
  discardCurrent(): ObjectStorageConfig {
    const entry = this.entries.get(this.activeKey)!
    entry.value = copy(entry.baseline); entry.revision += 1
    return this.value
  }
  dispose(): void { this.entries.clear() }
}
