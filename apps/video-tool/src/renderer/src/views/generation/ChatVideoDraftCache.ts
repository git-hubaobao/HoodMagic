import type { ChatVideoDraft } from '@hoodmagic/storage'
import type { SelectedMedia } from './videoGenerationModel'

type Entry = { active: boolean; draft?: ChatVideoDraft; media?: SelectedMedia[] }
/** Deletion invalidates existing owners; no permanent tombstone collection is needed. */
export class ChatVideoDraftCache {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<(id: string) => void>()
  get size(): number { return this.entries.size }
  read(id: string): ChatVideoDraft | undefined { return this.entries.get(id)?.draft }
  acquire(id: string) {
    let entry = this.entries.get(id)
    if (!entry) { entry = { active: true }; this.entries.set(id, entry) }
    const owned = entry
    return {
      get active() { return owned.active },
      get draft() { return owned.active ? owned.draft : undefined },
      get media() { return owned.active ? owned.media : undefined },
      writeDraft(draft: ChatVideoDraft) { if (owned.active) owned.draft = draft },
      writeMedia(media: SelectedMedia[]) { if (owned.active) owned.media = media },
    }
  }
  delete(id: string): void {
    const entry = this.entries.get(id)
    if (entry) { entry.active = false; delete entry.draft; delete entry.media }
    this.entries.delete(id)
    this.listeners.forEach((listener) => listener(id))
  }
  subscribeDeletion(listener: (id: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}
export const chatVideoDraftCache = new ChatVideoDraftCache()
