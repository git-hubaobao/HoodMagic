import type { StoryboardApi, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'

/** Per-host serial, latest-value writes. Loading must finish before any write is sent. */
export class StoryboardViewPreferenceQueue {
  private value: StoryboardViewPreferences
  private loaded = false
  private loading: Promise<void> | undefined
  private running: Promise<void> | undefined
  private revision = 0
  private savedRevision = 0
  private error: unknown
  private readonly listeners = new Set<() => void>()
  constructor(private readonly api: Pick<StoryboardApi,'getStoryboardViewPreferences'|'saveStoryboardViewPreferences'>, readonly bookId: string, readonly hostId: string, defaults: StoryboardViewPreferences) { this.value = defaults }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  private emit(): void { for (const listener of this.listeners) listener() }
  get state() { return { preferences:this.value, loaded:this.loaded, dirty:this.revision!==this.savedRevision, saving:Boolean(this.running), error:this.error } }
  get editRevision(): number { return this.revision }
  async load(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading
    const work = async () => {
      try { this.value = await this.api.getStoryboardViewPreferences({bookId:this.bookId,hostId:this.hostId}); this.loaded=true;this.error=undefined }
      catch(error) { this.error=error;throw error }
      finally { this.emit() }
    }
    this.loading=work()
    try { await this.loading } finally { this.loading=undefined }
  }
  update(update: (current: StoryboardViewPreferences) => StoryboardViewPreferences): void {
    if (!this.loaded) throw new Error('storyboard_preferences_loading')
    const next=update(this.value)
    if (JSON.stringify(next)===JSON.stringify(this.value)) return
    this.value=next;this.revision++;this.error=undefined;this.emit()
  }
  async flush(): Promise<void> {
    await this.load()
    if (this.running) { await this.running; return this.flush() }
    if (this.savedRevision===this.revision) return
    const work = async () => {
      try {
        while (this.savedRevision!==this.revision) {
          const sentRevision=this.revision, preferences=this.value
          await this.api.saveStoryboardViewPreferences({bookId:this.bookId,hostId:this.hostId,preferences})
          this.savedRevision=sentRevision
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('hoodmagic:storyboard-view-preferences-changed', { detail: { bookId: this.bookId, hostId: this.hostId, preferences } }))
        }
        this.error=undefined
      } catch(error) { this.error=error;throw error }
    }
    this.running=work();this.emit()
    try { await this.running } finally { this.running=undefined;this.emit() }
  }
}
