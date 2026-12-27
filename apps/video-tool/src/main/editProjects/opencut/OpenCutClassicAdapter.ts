import { createHash } from 'node:crypto'
import { DEFAULT_EDIT_CUE_STYLE, editSequenceDurationMs, sanitizeEditSequence, type EditSequenceClip } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { EditProject, EditProjectCommand } from '../../../shared/ipc/editProjects'
import { sanitizeEditProjectAssetReference } from '../EditProjectAssets'

// Pure mapping only. The Main exchange reads managed originals and validates returned files.
// OpenCut-app/opencut-classic: apps/web/src/{timeline/types,project/types,
// services/storage/types,services/renderer/scene-exporter}.ts and rust/crates/time.
export const CLASSIC = {
  commit: 'cf5e79e919144200294fb9fed22a222592a0aeea', schema: 31, ticksPerSecond: 120000, wasm: '0.2.10',
} as const
const ticks = (ms: number) => ms * (CLASSIC.ticksPerSecond / 1000)
const unsupported = (reason: string): never => { throw new Error(`opencut_classic_${reason}`) }
const visual = { 'transform.positionX': 0, 'transform.positionY': 0, 'transform.scaleX': 1, 'transform.scaleY': 1,
  'transform.rotate': 0, opacity: 1, blendMode: 'normal' }

export type ClassicProof = Readonly<{ id: string; sha256: string; size: number }>
export type ClassicMedia = ClassicProof & Readonly<{ type: 'video' | 'audio'; name: string; duration: number }>
export function classicMediaProof(id: string, bytes: Uint8Array): ClassicProof {
  return { id, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength }
}

function verifyMedia(project: EditProject, proofs: readonly ClassicProof[]): ClassicMedia[] {
  const byId = new Map(proofs.map(p => [p.id, p]))
  const assets = project.assets ?? []
  if (byId.size !== proofs.length || byId.size !== assets.length || new Set(assets.map(a => a.id)).size !== assets.length)
    unsupported('media_inventory')
  return assets.map(asset => {
    const proof = byId.get(asset.id)
    if (!sanitizeEditProjectAssetReference(asset) || !proof || !Number.isSafeInteger(proof.size) || proof.size <= 0 || proof.sha256 !== asset.source.contentHash)
      return unsupported('original_missing_or_changed')
    if (!(asset.kind === 'video' && asset.id.endsWith('.mp4') || asset.kind === 'audio' && asset.id.endsWith('.wav')))
      return unsupported('media_type')
    // Only an independently verified WAV track is supported by this exchange.
    if (asset.kind === 'video' && asset.hasAudio !== false) return unsupported('embedded_audio')
    return { id: asset.id, type: asset.kind, name: asset.name, duration: asset.source.durationMs / 1000, size: proof.size, sha256: proof.sha256 }
  })
}

/** Export a single disposable scene, never a second authoritative history.
 * Classic media metadata uses seconds, scene time uses 120,000 ticks/s. */
function projectScene(project: EditProject) {
  const s = sanitizeEditSequence(project.sequence)
  if (!s || s.version !== 2 || !s.settings || s.id !== project.id || s.revision !== project.revision) return unsupported('requires_native_v2')
  const { width, height, frameRate: fps } = s.settings
  const duration = ticks(editSequenceDurationMs(s))
  const frameTicks = CLASSIC.ticksPerSecond * fps.denominator / fps.numerator
  // Classic floors incomplete final frames; native presentation rounds up.
  if (!Number.isInteger(frameTicks) || !duration || duration % frameTicks) return unsupported('frame_boundary')
  const allIds = new Set<string>()
  const claim = (id: string) => {
    if (allIds.has(id)) unsupported('ambiguous_identity')
    allIds.add(id)
    return id
  }
  const assets = new Map(project.assets?.map(a => [a.id, a]))
  const media = (clip: EditSequenceClip, kind: 'audio' | 'video') => {
    const asset = assets.get(clip.source.assetId)
    if (!asset || asset.kind !== kind || !same(asset.source, clip.source)) return unsupported('unbound_source')
    if (clip.transform || clip.linkId || clip.audioOnly || clip.gain !== undefined || clip.fadeInMs !== undefined || clip.fadeOutMs !== undefined)
      return unsupported('clip_semantics')
    const element = { id: claim(clip.id), mediaId: asset.id, name: asset.name, startTime: ticks(clip.startMs),
      duration: ticks(clip.outMs - clip.inMs), sourceDuration: ticks(clip.source.durationMs), trimStart: ticks(clip.inMs),
      trimEnd: ticks(clip.source.durationMs - clip.outMs) }
    const audio = { volume: 0, muted: clip.muted }
    return kind === 'audio' ? { ...element, type: 'audio' as const, sourceType: 'upload', params: audio }
      : { ...element, type: 'video' as const, hidden: false, isSourceAudioEnabled: false, params: { ...visual, ...audio } }
  }
  const tracks = s.tracks.map(t => {
    const id = claim(t.id)
    if (t.locked || t.kind === 'subtitle' && t.muted || t.kind === 'audio' && t.hidden) return unsupported('track_flags')
    if (t.kind === 'subtitle') {
      const elements = (t.cues ?? []).map(c => {
        if (c.style) return unsupported('styled_caption')
        // Only text and timing round-trip. Classic and native glyph layout are not pixel-equivalent.
        return { id: claim(c.id), type: 'text', name: 'Text', startTime: ticks(c.startMs), duration: ticks(c.endMs - c.startMs),
          trimStart: 0, trimEnd: 0, params: { ...visual, 'transform.positionY': height * 0.35, content: c.text,
            fontSize: DEFAULT_EDIT_CUE_STYLE.size * 90, color: DEFAULT_EDIT_CUE_STYLE.color, textAlign: 'center', fontFamily: 'Arial',
            fontWeight: 'normal', fontStyle: 'normal', textDecoration: 'none', letterSpacing: 0, lineHeight: 1.2,
            'background.enabled': false, 'background.color': '#000000', 'background.cornerRadius': 0,
            'background.paddingX': 30, 'background.paddingY': 42, 'background.offsetX': 0, 'background.offsetY': 0 } }
      })
      return { id, type: 'text' as const, name: 'Text track', hidden: !!t.hidden, elements }
    }
    if (t.kind === 'audio') return { id, type: 'audio' as const, name: 'Audio track', muted: !!t.muted, elements: t.clips.map(c => media(c, 'audio')) }
    return { id, type: 'video' as const, name: 'Video track', muted: !!t.muted, hidden: !!t.hidden, elements: t.clips.map(c => media(c, 'video')) }
  })
  const visuals = tracks.filter(t => t.type !== 'audio')
  const main = visuals.shift()
  if (main?.type !== 'video') return unsupported('main_track')
  const sceneId = `scene-${project.id}`
  const dates = { createdAt: project.createdAt, updatedAt: project.updatedAt }
  return { version: CLASSIC.schema, currentSceneId: sceneId, metadata: { ...dates, id: project.id, name: project.name, duration },
    settings: { fps: { ...fps }, canvasSize: { width, height }, canvasSizeMode: 'custom', background: { type: 'color', color: '#000000' } },
    scenes: [{ ...dates, id: sceneId, name: 'Main scene', isMain: true, bookmarks: [],
      tracks: { main: { ...main, name: 'Main Track' }, overlay: visuals.reverse(), audio: tracks.filter(t => t.type === 'audio') } }] }
}

/** Closed return channel: acknowledge no-op, one track mute, or one upstream
 * SplitElementsCommand(retainSide: left) on main video or standalone WAV. Compare the entire returned document
 * against that one change. Unknown fields, transitions and retimes fail closed.
 * Main remains responsible for authorizing and applying the revision-checked command. */
export function prepareClassicExchange(project: EditProject, proofs: readonly ClassicProof[]) {
  const media = verifyMedia(project, proofs)
  const original = projectScene(project)
  const initial = structuredClone(project)
  function planReturn(current: EditProject, document: unknown, returned: readonly ClassicMedia[], operationId: string): EditProjectCommand | undefined {
    if (!same(current, initial)) return unsupported('stale_project')
    // Compare metadata too: Classic stores media outside SerializedProject.
    const byId = new Map(returned.map(item => [item.id, item]))
    if (returned.length !== media.length || media.some(item => !same(item, byId.get(item.id)))) return unsupported('media_changed')
    if (same(original, document)) return undefined
    if (!isRecord(document) || !Array.isArray(document.scenes) || document.scenes.length !== 1) return unsupported('invalid_document')
    const first: unknown = document.scenes[0]
    if (!isRecord(first) || !isRecord(first.tracks)) return unsupported('invalid_document')
    const incoming = first.tracks
    if (!isRecord(incoming.main) || !Array.isArray(incoming.main.elements) || !Array.isArray(incoming.audio))
      return unsupported('invalid_document')
    const candidate = structuredClone(original)
    const scene = candidate.scenes[0]!
    const identity = { editProjectId: initial.id, expectedRevision: initial.revision, operationId }
    const { main, audio } = scene.tracks
    for (const [i, track] of [main, ...audio].entries()) {
      const other: unknown = i === 0 ? incoming.main : incoming.audio[i - 1]
      if (isRecord(other) && other.muted === !track.muted) {
        track.muted = !track.muted
        if (!same(candidate, document)) return unsupported('unsupported_delta')
        return { ...identity, type: 'timeline', edit: { kind: 'track', trackId: track.id, muted: track.muted } }
      }
      if (!isRecord(other) || !Array.isArray(other.elements)) return unsupported('invalid_document')
      for (const [index, element] of track.elements.entries()) {
        const next: unknown = other.elements[index]
        if (same(element, next)) continue
        const duration = isRecord(next) ? next.duration : undefined
        if (typeof duration !== 'number' || !Number.isSafeInteger(duration) || duration <= 0 || duration >= element.duration || duration % ticks(1)) return unsupported('unsupported_delta')
        element.trimEnd += element.duration - duration
        element.duration = duration
        element.name += ' (left)'
        candidate.metadata.duration = Math.max(0, ...[main, ...scene.tracks.overlay, ...audio].flatMap(t => t.elements.map(e => e.startTime + e.duration)))
        const rate = candidate.settings.fps
        if (candidate.metadata.duration % (CLASSIC.ticksPerSecond * rate.denominator / rate.numerator) || !same(candidate, document))
          return unsupported('unsupported_delta')
        // Visible duration excludes the timeline offset. The native out point is relative to the original.
        return { ...identity, type: 'patch', edits: [{ clipId: element.id, outMs: (element.trimStart + duration) / ticks(1) }] }
      }
    }
    return unsupported('unsupported_delta')
  }
  const warnings = original.scenes[0]!.tracks.overlay.some(t => t.type === 'text' && t.elements.length)
    ? ['caption_layout_not_equivalent'] : []
  return { document: structuredClone(original), media: structuredClone(media), warnings, planReturn }
}
