import type { EditSequenceClip } from '@hoodmagic/video-core'

// Preview tolerates small clock differences; export uses the native render path.
const resyncThresholdSeconds = 0.12
export type SequenceAudioIssue = 'blocked' | 'unavailable'

/** One local audio voice follows the picture/gap clock. It must never stop or delay that clock. */
export function createSequenceAudioPreview(host: HTMLElement, onIssue: (issue: SequenceAudioIssue) => void) {
  let voice: { element: HTMLAudioElement; clip: EditSequenceClip; url: string; pending: boolean; attemptedSeek: boolean;
    stop: () => void } | undefined
  const failedClips = new Set<string>()
  const clear = () => {
    const old = voice
    voice = undefined
    old?.stop()
  }
  const suspend = () => {
    if (!voice) return
    voice.element.pause()
    voice.attemptedSeek = false
  }
  const sync = (clip: EditSequenceClip | undefined, url: string | undefined, position: number, advancing: boolean) => {
    if (!clip || !url || failedClips.has(clip.id)) { clear(); return }
    if (!advancing) { suspend(); return }
    if (voice?.clip !== clip || voice.url !== url) {
      clear()
      const element = document.createElement('audio')
      element.preload = 'auto'
      const fail = () => report('unavailable')
      const report = (issue: SequenceAudioIssue) => {
        if (voice?.element !== element) return
        failedClips.add(clip.id)
        clear()
        onIssue(issue)
      }
      voice = { element, clip, url, pending: false, attemptedSeek: false, stop: () => {
        element.removeEventListener('error', fail)
        element.pause()
        element.removeAttribute('src')
        element.load()
        element.remove()
      } }
      element.addEventListener('error', fail)
      host.append(element)
      element.src = url
    }
    const current = voice
    const audio = current.element
    if (audio.readyState < 1 || audio.seeking) return
    const fail = (issue: SequenceAudioIssue) => {
      if (voice !== current) return
      failedClips.add(clip.id)
      clear()
      onIssue(issue)
    }
    if (!Number.isFinite(audio.duration) || clip.outMs > audio.duration * 1000 + 1) { fail('unavailable'); return }
    const target = (clip.inMs + position - clip.startMs) / 1000
    if (!current.attemptedSeek || Math.abs(audio.currentTime - target) > resyncThresholdSeconds) {
      current.attemptedSeek = true
      try { if (Math.abs(audio.currentTime - target) > 0.001) audio.currentTime = target }
      catch { fail('unavailable'); return }
      if (audio.seeking) return
    }
    if (!audio.paused || current.pending) return
    current.pending = true
    void audio.play().catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : undefined
      // A pause or disposal may interrupt a pending play; it is not a decoder or policy error.
      if (name !== 'AbortError') fail(name === 'NotAllowedError' ? 'blocked' : 'unavailable')
    }).finally(() => { current.pending = false })
  }
  return { clear, suspend, sync }
}
