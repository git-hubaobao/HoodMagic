import type { AnimationContent, AnimationKeyframe, AnimationLayer, AnimationParameter, AnimationTransform } from './contracts'

export class AnimationError extends Error {
  constructor(readonly code: string, message: string, readonly path?: string) { super(message); this.name = 'AnimationError' }
}
export function animationIdentity(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w:.-]{1,180}$/u.test(value)) throw new AnimationError('animation_identity_invalid', 'The animation identity is invalid.')
  return value
}
const number = (value: unknown, min: number, max: number, integer = false): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || integer && !Number.isSafeInteger(value)) throw new AnimationError('animation_number_invalid', 'An animation value is outside its supported range.')
  return value
}
const string = (value: unknown, max: number): string => {
  if (typeof value !== 'string' || value.length > max) throw new AnimationError('animation_text_invalid', 'An animation text value is invalid or too long.')
  return value
}
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AnimationError('animation_input_invalid', 'Animation input must be an object.')
  return value as Record<string, unknown>
}
const array = (value: unknown, max: number): unknown[] => {
  if (!Array.isArray(value) || value.length > max) throw new AnimationError('animation_input_invalid', 'An animation list exceeds its supported limit.')
  return value
}
const color = (value: unknown): string => {
  if (typeof value !== 'string' || !/^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(value)) throw new AnimationError('animation_color_invalid', 'Use an RGB or RGBA hex color.')
  return value
}
export const DEFAULT_TRANSFORM: AnimationTransform = { x: 320, y: 180, scale: 1, rotation: 0, opacity: 1 }
export function parseAnimationContent(input: unknown): AnimationContent {
  const v = record(input), fps = number(v.fps, 24, 30, true)
  if (fps !== 24 && fps !== 30) throw new AnimationError('animation_fps_invalid', 'Animation supports 24 or 30 fps.')
  const width = number(v.width, 2, 1920, true), height = number(v.height, 2, 1920, true), frameCount = number(v.frameCount, 1, fps * 60, true)
  if (width % 2 || height % 2 || width * height > 1920 * 1080) throw new AnimationError('animation_size_invalid', 'Use even dimensions with at most 1920 × 1080 total pixels.', width % 2 ? '$.width' : height % 2 ? '$.height' : '$.width')
  const assets = array(v.assets, 128).map((entry) => {
    const a = record(entry)
    if (typeof a.sha256 !== 'string' || !/^[a-f\d]{64}$/u.test(a.sha256)) throw new AnimationError('animation_asset_invalid', 'The original asset hash is missing.')
    const mimeType = string(a.mimeType, 120)
    if (!/^(image\/(png|jpeg|webp)|video\/mp4|audio\/(mpeg|wav|x-wav|mp4|ogg))$/u.test(mimeType)) throw new AnimationError('animation_asset_invalid', 'The animation asset type is unsupported.')
    return { id: animationIdentity(a.id), contentId: animationIdentity(a.contentId), sha256: a.sha256, mimeType, name: string(a.name, 240) }
  })
  if (new Set(assets.map((a) => a.id)).size !== assets.length) throw new AnimationError('animation_identity_conflict', 'Animation asset identities must be unique.')
  const parameters: AnimationParameter[] = array(v.parameters, 64).map((entry) => {
    const p = record(entry), key = animationIdentity(p.key), type = p.type
    if (!['number', 'string', 'color'].includes(String(type)) || key === '__proto__' || key === 'constructor' || key === 'prototype') throw new AnimationError('animation_parameter_invalid', 'The animation parameter type or name is unsupported.')
    const min = p.min === undefined ? undefined : number(p.min, -100000, 100000), max = p.max === undefined ? undefined : number(p.max, -100000, 100000)
    if (min !== undefined && max !== undefined && min > max) throw new AnimationError('animation_parameter_invalid', 'The parameter minimum exceeds its maximum.')
    return { key, label: string(p.label, 120), type: type as AnimationParameter['type'], default: type === 'number' ? number(p.default, min ?? -100000, max ?? 100000) : type === 'color' ? color(p.default) : string(p.default, 2000), ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }
  })
  if (new Set(parameters.map((p) => p.key)).size !== parameters.length) throw new AnimationError('animation_parameter_invalid', 'Parameter names must be unique.')
  const rawValues = record(v.values), values = Object.fromEntries(parameters.map((p) => {
    const value = rawValues[p.key] ?? p.default
    return [p.key, p.type === 'number' ? number(value, p.min ?? -100000, p.max ?? 100000) : p.type === 'color' ? color(value) : string(value, 2000)]
  }))
  const layers: AnimationLayer[] = array(v.layers, 128).map((entry) => {
    const l = record(entry), t = record(l.transform), keys = record(l.keyframes), kind = l.kind
    if (!['text', 'shape', 'image', 'video', 'code'].includes(String(kind)) || typeof l.visible !== 'boolean') throw new AnimationError('animation_layer_invalid', 'The animation layer type or visibility is invalid.')
    const startFrame = number(l.startFrame, 0, frameCount - 1, true), endFrame = number(l.endFrame, startFrame + 1, frameCount, true)
    const transform: AnimationTransform = { x: number(t.x, -10000, 10000), y: number(t.y, -10000, 10000), scale: number(t.scale, 0, 100), rotation: number(t.rotation, -36000, 36000), opacity: number(t.opacity, 0, 1) }
    const keyframes: Partial<Record<keyof AnimationTransform, readonly AnimationKeyframe[]>> = {}
    for (const key of Object.keys(transform) as (keyof AnimationTransform)[]) {
      if (keys[key] === undefined) continue
      let previous = -1
      keyframes[key] = array(keys[key], 500).map((entry) => {
        const k = record(entry), frame = number(k.frame, 0, frameCount - 1, true)
        if (frame <= previous || !['linear', 'ease-in', 'ease-out', 'step'].includes(String(k.easing))) throw new AnimationError('animation_keyframe_invalid', 'Keyframes must be unique, sorted and use a supported easing.')
        previous = frame
        return { frame, value: number(k.value, key === 'opacity' || key === 'scale' ? 0 : -36000, key === 'opacity' ? 1 : key === 'scale' ? 100 : 36000), easing: k.easing as AnimationKeyframe['easing'] }
      })
    }
    const assetId = l.assetId === undefined ? undefined : animationIdentity(l.assetId)
    if ((kind === 'image' || kind === 'video') && !assets.some((a) => a.id === assetId && a.mimeType.startsWith(`${kind}/`))) throw new AnimationError('animation_asset_missing', 'The image or video layer must reference a managed original.')
    return { id: animationIdentity(l.id), name: string(l.name, 180), kind: kind as AnimationLayer['kind'], visible: l.visible, startFrame, endFrame, transform, text: string(l.text, 8000), color: color(l.color), width: number(l.width, 1, 10000), height: number(l.height, 1, 10000), fontSize: number(l.fontSize, 8, 500), ...(assetId ? { assetId } : {}), keyframes }
  })
  if (new Set(layers.map((l) => l.id)).size !== layers.length) throw new AnimationError('animation_identity_conflict', 'Animation layer identities must be unique.')
  const audio = array(v.audio, 32).map((entry) => {
    const a = record(entry), assetId = animationIdentity(a.assetId)
    if (!assets.some((asset) => asset.id === assetId && asset.mimeType.startsWith('audio/'))) throw new AnimationError('animation_asset_missing', 'An audio track must reference a managed audio original.')
    return { id: animationIdentity(a.id), assetId, startFrame: number(a.startFrame, 0, frameCount - 1, true), trimStartSeconds: number(a.trimStartSeconds, 0, 86400), durationFrames: number(a.durationFrames, 1, frameCount, true), volume: number(a.volume, 0, 4) }
  })
  return { title: string(v.title, 180).trim() || 'Animation', width, height, fps, frameCount, background: color(v.background), seed: number(v.seed, 0, 0xffffffff, true), source: string(v.source, 512000), parameters, values, layers, assets, audio }
}

export function interpolateAnimation(keys: readonly AnimationKeyframe[] | undefined, frame: number, fallback: number): number {
  if (!keys?.length) return fallback
  const first = keys[0]!, last = keys[keys.length - 1]!
  if (frame <= first.frame) return first.value
  if (frame >= last.frame) return last.value
  const rightIndex = keys.findIndex((key) => key.frame > frame), left = keys[rightIndex - 1]!, right = keys[rightIndex]!
  let t = (frame - left.frame) / (right.frame - left.frame)
  if (left.easing === 'step') t = 0
  else if (left.easing === 'ease-in') t *= t
  else if (left.easing === 'ease-out') t = 1 - (1 - t) ** 2
  return left.value + (right.value - left.value) * t
}

export function createAnimationContent(title: string, template: 'title' | 'product' | 'information', identity: (label: string) => string): AnimationContent {
  const text = template === 'product' ? 'Your product' : template === 'information' ? 'Make an idea move' : 'A new beginning'
  const layer: AnimationLayer = { id: identity('text'), name: 'Title', kind: 'text', visible: true, startFrame: 0, endFrame: 120, transform: { ...DEFAULT_TRANSFORM }, text, color: '#ffffff', width: 540, height: 100, fontSize: 46, keyframes: { y: [{ frame: 0, value: 210, easing: 'ease-out' }, { frame: 30, value: 180, easing: 'linear' }], opacity: [{ frame: 0, value: 0, easing: 'linear' }, { frame: 24, value: 1, easing: 'linear' }] } }
  const shape: AnimationLayer = { ...layer, id: identity('shape'), name: 'Accent', kind: 'shape', text: '', width: template === 'product' ? 240 : 450, height: template === 'product' ? 240 : 8, color: '#237e52', transform: { ...DEFAULT_TRANSFORM, y: template === 'product' ? 180 : 245, opacity: 0.45 }, keyframes: { scale: [{ frame: 0, value: 0.6, easing: 'ease-out' }, { frame: 40, value: 1, easing: 'linear' }] } }
  return parseAnimationContent({ title, width: 640, height: 360, fps: 30, frameCount: 120, background: '#121212', seed: 1, source: 'function render(context: AnimationContext) {\n  const { ctx, width, height, time, values } = context;\n  ctx.fillStyle = String(values.accent);\n  ctx.globalAlpha = 0.25;\n  ctx.beginPath();\n  ctx.arc(width * 0.8, height * 0.2, 20 + 10 * Math.sin(time * 2), 0, Math.PI * 2);\n  ctx.fill();\n}', parameters: [{ key: 'accent', label: 'Accent', type: 'color', default: '#41b377' }], values: { accent: '#41b377' }, layers: [shape, layer, { ...layer, id: identity('code'), name: 'Code', kind: 'code', text: '', keyframes: {} }], assets: [], audio: [] })
}
