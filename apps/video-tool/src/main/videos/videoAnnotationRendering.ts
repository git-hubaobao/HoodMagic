import type { VideoAnnotationObject } from '@hoodmagic/video-core'
import sharp from 'sharp'

const invalid = (): never => {
  throw new Error('视频标记数据无效，请检查标记和时间范围。')
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const bounded = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high
export const validateVideoAnnotationObjects = (input: unknown): readonly VideoAnnotationObject[] => {
  if (!Array.isArray(input) || input.length > 200) return invalid()
  const ids = new Set<string>()
  return input.map((object): VideoAnnotationObject => {
    if (!record(object) || typeof object.id !== 'string' || !/^[\w-]{1,100}$/u.test(object.id) || ids.has(object.id))
      return invalid()
    ids.add(object.id)
    if (
      !['rectangle', 'brush', 'arrow', 'text'].includes(String(object.type)) ||
      Object.keys(object).some((key) => !['id', 'type', 'points', 'color', 'width', 'text', 'fontSize'].includes(key))
    )
      return invalid()
    if (
      typeof object.color !== 'string' ||
      !/^#[a-f0-9]{6}$/iu.test(object.color) ||
      !bounded(object.width, 0.001, 0.05)
    )
      return invalid()
    if (
      !Array.isArray(object.points) ||
      object.points.length < 2 ||
      object.points.length > (object.type === 'brush' ? 2000 : 2)
    )
      return invalid()
    const points = object.points.map((point) => {
      if (!record(point) || Object.keys(point).length !== 2 || !bounded(point.x, 0, 1) || !bounded(point.y, 0, 1))
        return invalid()
      return { x: point.x, y: point.y }
    })
    if (
      object.type === 'text' &&
      (typeof object.text !== 'string' ||
        object.text.length > 500 ||
        object.text.split('\n').length > 10 ||
        !bounded(object.fontSize, 0.01, 0.2))
    )
      return invalid()
    return {
      id: object.id,
      type: object.type as VideoAnnotationObject['type'],
      points,
      color: object.color,
      width: object.width,
      ...(object.type === 'text' ? { text: object.text as string, fontSize: object.fontSize as number } : {}),
    }
  })
}
const escapeXml = (value: string): string =>
  value.replace(
    /[&<>"']/gu,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  )
/** Only our validated vectors become SVG. Never accepts caller-provided SVG, paths or fonts. */
export const renderVideoAnnotations = (
  objects: readonly VideoAnnotationObject[],
  width: number,
  height: number,
): Buffer => {
  const short = Math.min(width, height)
  const content = validateVideoAnnotationObjects(objects)
    .map((object) => {
      const points = object.points.map((point) => ({ x: point.x * width, y: point.y * height }))
      const a = points[0]!,
        b = points[1]!,
        line = object.width * short
      const style = `stroke="${object.color}" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round" fill="none"`
      if (object.type === 'rectangle')
        return `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}" ${style}/>`
      if (object.type === 'brush')
        return `<polyline points="${points.map((p) => `${p.x},${p.y}`).join(' ')}" ${style}/>`
      if (object.type === 'arrow') {
        const angle = Math.atan2(b.y - a.y, b.x - a.x),
          length = Math.max(object.width * 4, 0.018) * short
        const end = (offset: number) =>
          `${b.x - length * Math.cos(angle + offset)},${b.y - length * Math.sin(angle + offset)}`
        return `<path d="M${a.x},${a.y} L${b.x},${b.y} M${end(Math.PI / 6)} L${b.x},${b.y} L${end(-Math.PI / 6)}" ${style}/>`
      }
      const size = object.fontSize! * short
      return `<text x="${a.x}" y="${a.y + size}" font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-size="${size}" fill="${object.color}">${object
        .text!.split('\n')
        .map((line, index) => `<tspan x="${a.x}" dy="${index ? size * 1.25 : 0}">${escapeXml(line)}</tspan>`)
        .join('')}</text>`
    })
    .join('')
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`)
}

/** Native-size, local-only composition shared by saving and portable import. */
export const composeVideoAnnotationImage = async (
  original: Uint8Array,
  objects: readonly VideoAnnotationObject[],
  width: number,
  height: number,
): Promise<Buffer> =>
  sharp(original, { limitInputPixels: 100_000_000, failOn: 'error' })
    .composite([{ input: renderVideoAnnotations(objects, width, height) }])
    .flatten({ background: '#000000' })
    .png()
    .toBuffer()
