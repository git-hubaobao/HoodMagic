import { DEFAULT_EDIT_SETTINGS, DEFAULT_EDIT_TRANSFORM, editSequenceClipEnd, type EditPictureTransform, type EditSequence } from '@hoodmagic/video-core'
import { previewDuration, previewMediaKind, sampleSequencePreview, type PreviewMedia } from './sequencePreviewModel'
import { drawPreviewCaptions, drawPreviewPicture } from './sequencePreviewPainting'

const preloadMs = 700
const maxPrepared = 12
const readyTimeoutMs = 1800
const maxRasterDimension = 1920

type PreviewResource = {
  url: string; kind: PreviewMedia['kind']; element: HTMLMediaElement | HTMLImageElement
  still?: HTMLCanvasElement; failed: boolean; prepared: boolean; lastPausedTarget?: number | undefined; pending?: symbol | undefined
  dispose: () => void
}

export type SequencePreviewSnapshot = {
  position: number; playing: boolean; loading: boolean; unavailable: readonly string[]; audioOnly: boolean
}

/** The sequence clock never switches between native decoders. A muted image layer or
 * a cut in another track cannot reset an already-playing sound. Each decoder follows
 * the clock, with small rate correction rather than continuous audible hard seeks. */
export function createSequencePreviewEngine(options: {
  sequence: EditSequence; sources?: ReadonlyMap<string, string> | undefined; canvas: HTMLCanvasElement; host: HTMLElement
  position: number; volume: number; publish: (snapshot: SequencePreviewSnapshot) => void
}) {
  const { sequence, sources, canvas, host, publish } = options
  const duration = previewDuration(sequence)
  const { width, height, frameRate } = sequence.settings ?? DEFAULT_EDIT_SETTINGS
  const rasterScale = Math.min(1, maxRasterDimension / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * rasterScale))
  canvas.height = Math.max(1, Math.round(height * rasterScale))
  const context = canvas.getContext('2d', { alpha: false })
  const resources = new Map<string, PreviewResource>()
  const upcoming = sequence.tracks.flatMap(track => track.kind === 'subtitle' ? [] : track.clips.flatMap(clip => {
    const url = sources?.get(clip.id)
    if (!url || ((track.kind !== 'video' || track.hidden) && (track.muted || clip.muted))) return []
    return [{ id: clip.id, kind: previewMediaKind(track, url), url, sourceTime: clip.inMs / 1000, gain: 0,
      start: clip.startMs, end: editSequenceClipEnd(clip) }]
  })).sort((a, b) => a.start - b.start)
  const clamp = (value: number) => Math.max(0, Math.min(duration, Number.isFinite(value) ? value : 0))
  let position = clamp(options.position)
  let volume = options.volume
  let draftPicture: { id: string; position: Pick<EditPictureTransform, 'x' | 'y'> } | undefined
  let playState: 'paused' | 'starting' | 'playing' = 'paused'
  let startedAt = 0, origin = 0, handle = 0, disposed = false
  let previousSignal = '', lastPublishAt = -Infinity
  const schedule = () => { if (!disposed && !handle) handle = requestAnimationFrame(update) }
  const halt = (resource: PreviewResource) => {
    if (resource.element instanceof HTMLMediaElement) {
      resource.element.muted = true
      if (!resource.element.paused || resource.pending) resource.element.pause()
      resource.element.playbackRate = 1
    }
    resource.pending = undefined
  }
  const remove = (id: string, resource: PreviewResource) => {
    resources.delete(id)
    halt(resource)
    resource.dispose()
  }

  const load = (media: PreviewMedia) => {
    const old = resources.get(media.id)
    if (old?.url === media.url && old.kind === media.kind) return old
    if (old) remove(media.id, old)
    const element = document.createElement(media.kind === 'image' ? 'img' : media.kind)
    const fail = () => { resource.failed = true; halt(resource); schedule() }
    const onImage = () => {
      if (!(element instanceof HTMLImageElement) || !element.naturalWidth || !element.naturalHeight) { fail(); return }
      const still = document.createElement('canvas')
      const scale = Math.min(1, maxRasterDimension / Math.max(element.naturalWidth, element.naturalHeight))
      still.width = Math.max(1, Math.round(element.naturalWidth * scale))
      still.height = Math.max(1, Math.round(element.naturalHeight * scale))
      const target = still.getContext('2d')
      if (!target) { fail(); return }
      // Freeze even animated originals: the project clip specifies a still hold.
      try { target.drawImage(element, 0, 0, still.width, still.height); resource.still = still }
      catch { fail(); return }
      schedule()
    }
    const events = element instanceof HTMLImageElement ? ['load'] : ['loadedmetadata', 'loadeddata', 'seeked', 'canplay', 'playing', 'waiting']
    const onReady = element instanceof HTMLImageElement ? onImage : schedule
    const resource: PreviewResource = { url: media.url, kind: media.kind, element, failed: false, prepared: false, dispose: () => {
      for (const event of events) element.removeEventListener(event, onReady)
      element.removeEventListener('error', fail)
      element.removeAttribute('src')
      if (element instanceof HTMLMediaElement) element.load()
      element.remove()
    } }
    resources.set(media.id, resource)
    if (element instanceof HTMLMediaElement) {
      element.preload = 'auto'
      element.muted = true
      if (element instanceof HTMLVideoElement) element.playsInline = true
      host.append(element)
    }
    for (const event of events) element.addEventListener(event, onReady)
    element.addEventListener('error', fail)
    element.src = media.url
    return resource
  }

  function sync(resource: PreviewResource, media: PreviewMedia, run: boolean, preload: boolean) {
    const { element } = resource
    if (resource.failed) return true // a missing/broken layer does not block other tracks
    if (!(element instanceof HTMLMediaElement)) return Boolean(resource.still)
    if (element.readyState < 1 || element.seeking) return false
    // FFmpeg extends a slightly shorter stream with silence/held pictures; allow end-of-native-stream
    // without wrapping and playing a different part of the source.
    const target = Math.min(media.sourceTime, Number.isFinite(element.duration) ? Math.max(0, element.duration - .001) : Infinity)
    const error = target - element.currentTime
    const mustAlign = !resource.prepared || (!run && resource.lastPausedTarget !== target)
    if (mustAlign || (run && Math.abs(error) > (element.paused ? .026 : .16))) {
      resource.prepared = true
      resource.lastPausedTarget = run ? undefined : target
      try { if (Math.abs(error) > .001) element.currentTime = target }
      catch { resource.failed = true; halt(resource); return true }
      if (element.seeking) return false
    }
    if (!run) return element.readyState >= (preload ? 3 : 2)
    resource.lastPausedTarget = undefined
    const gain = Math.max(0, Math.min(1, media.gain * volume))
    element.volume = gain
    element.muted = gain === 0
    element.playbackRate = Math.abs(error) < 1000 * frameRate.denominator / frameRate.numerator / 4000
      ? 1 : 1 + Math.max(-.08, Math.min(.08, error * 1.8))
    if (element.paused && !element.ended && !resource.pending && element.readyState >= 2) {
      const pending = Symbol()
      resource.pending = pending
      void element.play().catch((error: unknown) => {
        if (resource.pending !== pending) return
        if (!(error instanceof DOMException && error.name === 'AbortError')) { resource.failed = true; halt(resource); schedule() }
      }).finally(() => { if (resource.pending === pending) resource.pending = undefined })
    }
    return element.readyState >= 2
  }

  function update(now: number) {
    handle = 0
    if (disposed) return
    if (playState === 'playing') {
      position = clamp(origin + now - startedAt)
      if (position >= duration) { playState = 'paused'; for (const resource of resources.values()) halt(resource) }
    }
    const current = sampleSequencePreview(sequence, sources, position, duration, playState !== 'paused')
    const active = current.media
    const keep = new Set(active.keys())
    let loading = false
    // Stop previously active voices before creating/unmuting new ones; preloading never plays.
    for (const [id, resource] of resources) if (!keep.has(id)) halt(resource)
    for (const media of active.values()) {
      const resource = load(media)
      if (!sync(resource, media, playState === 'playing', playState === 'starting')) loading = true
      if (resource.failed) current.missing.add(media.id)
    }
    if (playState === 'starting' && (!loading || now - startedAt >= readyTimeoutMs)) {
      playState = 'playing'
      origin = position
      startedAt = now
      for (const media of active.values()) sync(load(media), media, true, false)
    }
    for (const media of upcoming) {
      if (keep.size >= active.size + maxPrepared || media.start > position + preloadMs) break
      if (media.start <= position || media.end <= position || keep.has(media.id)) continue
      keep.add(media.id)
      sync(load(media), media, false, true)
    }
    for (const [id, resource] of resources) if (!keep.has(id)) remove(id, resource)
    if (context) {
      context.fillStyle = '#000000'
      context.fillRect(0, 0, canvas.width, canvas.height)
      for (const { clip } of current.pictures) {
        const resource = resources.get(clip.id)
        if (resource?.failed) continue
        const picture = resource?.still ?? resource?.element
        const transform = draftPicture?.id === clip.id ? { ...(clip.transform ?? DEFAULT_EDIT_TRANSFORM), ...draftPicture.position } : clip.transform
        if (picture instanceof HTMLCanvasElement) drawPreviewPicture(context, picture, picture.width, picture.height, transform)
        else if (picture instanceof HTMLVideoElement && !picture.seeking && picture.readyState >= 2) {
          drawPreviewPicture(context, picture, picture.videoWidth, picture.videoHeight, transform)
        }
      }
      drawPreviewCaptions(context, current.captions.map(({ cue }) => cue))
    }
    const playing = playState !== 'paused'
    const unavailable = [...current.missing]
    const signal = `${playing}:${loading}:${current.audioOnly}:${unavailable.join(',')}`
    if (signal !== previousSignal || !playing || now - lastPublishAt >= 70) {
      lastPublishAt = now
      previousSignal = signal
      publish({ position: Math.floor(position + 1e-9), playing, loading, unavailable, audioOnly: current.audioOnly })
    }
    if (playing) schedule()
  }

  const readPosition = () => playState === 'playing' ? clamp(origin + performance.now() - startedAt) : position

  function pause() {
    position = readPosition()
    playState = 'paused'
    for (const resource of resources.values()) halt(resource)
    schedule()
  }

  schedule()
  return {
    seek(ms: number) { pause(); position = clamp(ms); schedule(); return Math.floor(position) },
    toggle() {
      if (playState !== 'paused') { pause(); return }
      if (!duration || disposed) return
      if (position >= duration) position = 0
      playState = 'starting'
      startedAt = performance.now()
      schedule()
    },
    pause,
    readPosition,
    setVolume(next: number) { volume = next; schedule() },
    setDraftPicture(id: string, position?: Pick<EditPictureTransform, 'x' | 'y'>) {
      draftPicture = position ? { id, position } : undefined
      schedule()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(handle)
      for (const [id, resource] of resources) remove(id, resource)
    },
  }
}
