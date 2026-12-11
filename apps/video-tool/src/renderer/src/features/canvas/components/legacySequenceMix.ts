import type { EditSequenceClip } from '@hoodmagic/video-core'
import { createSequenceAudioPreview, type SequenceAudioIssue } from './sequenceAudioPreview'

/** Legacy node preview still follows its picture clock, but keeps one voice per
 * active independent clip rather than selecting only the first overlapping clip. */
export function createLegacySequenceMix(host: HTMLElement, onIssue: (issue: SequenceAudioIssue) => void) {
  const voices = new Map<string, ReturnType<typeof createSequenceAudioPreview>>()
  return {
    clear() { for (const voice of voices.values()) voice.clear(); voices.clear() },
    suspend() { for (const voice of voices.values()) voice.suspend() },
    sync(clips: readonly EditSequenceClip[], sources: ReadonlyMap<string, string> | undefined, position: number, advancing: boolean) {
      const active = new Set(clips.map(clip => clip.id))
      for (const [id, voice] of voices) if (!active.has(id)) { voice.clear(); voices.delete(id) }
      for (const clip of clips) {
        let voice = voices.get(clip.id)
        if (!voice) { voice = createSequenceAudioPreview(host, onIssue); voices.set(clip.id, voice) }
        voice.sync(clip, sources?.get(clip.id), position, advancing)
      }
    },
  }
}
