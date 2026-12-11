import type { AnimationContent } from './contracts'
import { AnimationError, animationIdentity, parseAnimationContent } from './model'

export type AnimationFadeEdit = Readonly<{ type: 'set_title_fade_in'; layerId: string; durationSeconds: number }>

/** Move the existing fade endpoint. The rest of the latest document remains editable as before. */
export function setTitleFadeIn(base: AnimationContent, current: AnimationContent, edit: AnimationFadeEdit): AnimationContent {
  animationIdentity(edit.layerId)
  if (edit.type !== 'set_title_fade_in' || !Number.isFinite(edit.durationSeconds) || edit.durationSeconds < 0.1 || edit.durationSeconds > 60) {
    throw new AnimationError('animation_fade_invalid', 'Choose a fade duration between 0.1 and 60 seconds.', '$.edit.durationSeconds')
  }
  const before = base.layers.find(layer => layer.id === edit.layerId)
  const layer = current.layers.find(layer => layer.id === edit.layerId)
  if (!before) {
    throw new AnimationError('animation_fade_invalid', 'Choose a title layer from the requested revision.', '$.edit.layerId')
  }
  const keys = layer?.keyframes.opacity
  if (!layer || base.fps !== current.fps || before.kind !== layer.kind || before.startFrame !== layer.startFrame || before.endFrame !== layer.endFrame
    || JSON.stringify(before.keyframes.opacity) !== JSON.stringify(keys)) {
    throw new AnimationError('animation_revision_conflict', 'The title layer, its opacity track or the frame rate changed. Re-read and resolve the change.', '$.edit.layerId')
  }
  const start = keys?.[0], end = keys?.[1], following = keys?.[2]
  if (layer.kind !== 'text' || !keys || !start || !end || start.frame !== layer.startFrame || start.value !== 0 || end.value <= 0 || end.easing === 'step') {
    throw new AnimationError('animation_fade_invalid', 'Choose a text layer with an existing opacity fade at its start.', '$.edit.layerId')
  }
  const frame = start.frame + Math.round(current.fps * edit.durationSeconds)
  if (frame >= layer.endFrame || (following && frame >= following.frame)) {
    throw new AnimationError('animation_fade_invalid', 'The fade endpoint must precede the layer end and any later opacity key.', '$.edit.durationSeconds')
  }
  return parseAnimationContent({ ...current, layers: current.layers.map(item => item.id === layer.id
    ? { ...item, keyframes: { ...item.keyframes, opacity: [start, { ...end, frame }, ...keys.slice(2)] } }
    : item) })
}
