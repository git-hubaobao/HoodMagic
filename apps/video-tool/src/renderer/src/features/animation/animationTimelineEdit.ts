import type { AnimationAudioTrack, AnimationContent, AnimationLayer, AnimationTransform } from '../../../../shared/animation/contracts'

type Trim = 'start' | 'end' | 'move'
export type TimelineTarget =
  | { kind: 'layer' | 'audio'; id: string; action: Trim }
  | { kind: 'key'; id: string; property: keyof AnimationTransform; index: number }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

// Layer ends are exclusive. Keep trimmed keys intact so extending a layer restores its motion.
function editLayer(layer: AnimationLayer, target: TimelineTarget, delta: number, count: number): AnimationLayer {
  if (target.kind === 'key') {
    const { property, index } = target
    const keys = layer.keyframes[property]
    const key = keys?.[index]
    if (!keys || !key) return layer
    const frame = clamp(key.frame + delta, (keys[index - 1]?.frame ?? -1) + 1, (keys[index + 1]?.frame ?? count) - 1)
    if (frame === key.frame) return layer
    const next = keys.map((k, i) => i === index ? { ...k, frame } : k)
    return { ...layer, keyframes: { ...layer.keyframes, [property]: next } }
  }
  const { startFrame, endFrame } = layer
  if (target.action === 'start') {
    const start = clamp(startFrame + delta, 0, endFrame - 1)
    return start === startFrame ? layer : { ...layer, startFrame: start }
  }
  if (target.action === 'end') {
    const end = clamp(endFrame + delta, startFrame + 1, count)
    return end === endFrame ? layer : { ...layer, endFrame: end }
  }
  const entries = Object.entries(layer.keyframes)
  let min = -startFrame, max = count - endFrame
  for (const [, keys] of entries) {
    if (!keys.length) continue
    min = Math.max(min, -keys[0]!.frame)
    max = Math.min(max, count - 1 - keys[keys.length - 1]!.frame)
  }
  const shift = clamp(delta, min, max)
  if (!shift) return layer
  const keyframes = Object.fromEntries(entries.map(([property, keys]) =>
    [property, keys.map(key => ({ ...key, frame: key.frame + shift }))]))
  return { ...layer, startFrame: startFrame + shift, endFrame: endFrame + shift, keyframes }
}

function editAudio(track: AnimationAudioTrack, action: Trim, delta: number, { frameCount, fps }: AnimationContent): AnimationAudioTrack {
  const { startFrame, durationFrames, trimStartSeconds } = track
  if (action === 'move') {
    // Older projects may contain a tail extending past the composition. Never cut it on move.
    const start = clamp(startFrame + delta, 0, Math.max(startFrame, frameCount - durationFrames))
    return start === startFrame ? track : { ...track, startFrame: start }
  }
  if (action === 'end') {
    const duration = clamp(durationFrames + delta, 1, frameCount - startFrame)
    return duration === durationFrames ? track : { ...track, durationFrames: duration }
  }
  const earliest = Math.max(-startFrame, -Math.floor(trimStartSeconds * fps + 1e-8), durationFrames - frameCount)
  const latest = Math.min(durationFrames - 1, frameCount - 1 - startFrame, Math.floor((86400 - trimStartSeconds) * fps + 1e-8))
  const shift = clamp(delta, earliest, latest)
  if (!shift) return track
  return { ...track, startFrame: startFrame + shift, durationFrames: durationFrames - shift,
    trimStartSeconds: clamp(trimStartSeconds + shift / fps, 0, 86400) }
}

export function editTimeline(content: AnimationContent, target: TimelineTarget, delta: number): AnimationContent {
  if (!Number.isSafeInteger(delta) || delta === 0) return content
  if (target.kind === 'audio') {
    const track = content.audio.find(item => item.id === target.id)
    if (!track) return content
    const next = editAudio(track, target.action, delta, content)
    return next === track ? content : { ...content, audio: content.audio.map(item => item === track ? next : item) }
  }
  const layer = content.layers.find(item => item.id === target.id)
  if (!layer) return content
  const next = editLayer(layer, target, delta, content.frameCount)
  return next === layer ? content : { ...content, layers: content.layers.map(item => item === layer ? next : item) }
}
