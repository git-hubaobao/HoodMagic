/** Safe provider layer placement metadata. It is descriptive data, never a local path or URL. */
export type ImageLayerMetadata = Readonly<{
  zIndex: number
  name: string
  description: string
  boundingBox?: Readonly<{
    absolute: readonly [number, number, number, number]
    normalized: readonly [number, number, number, number]
  }>
}>
export const sanitizeImageLayerMetadata = (value: unknown): ImageLayerMetadata => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid image layer metadata.')
  const record = value as Record<string, unknown>
  if (!Number.isSafeInteger(record.zIndex) || Number(record.zIndex) < 0 || Number(record.zIndex) > 16 ||
    typeof record.name !== 'string' || record.name.length > 512 ||
    typeof record.description !== 'string' || record.description.length > 8192 ||
    Object.keys(record).some(key => !['zIndex', 'name', 'description', 'boundingBox'].includes(key))) throw new TypeError('Invalid image layer metadata.')
  const box = record.boundingBox as Record<string, unknown> | undefined
  const tuple = (value: unknown, maximum: number): readonly [number, number, number, number] => {
    if (!Array.isArray(value) || value.length !== 4 || !value.every(item => Number.isSafeInteger(item) && item >= 0 && item <= maximum) || value[0] >= value[2] || value[1] >= value[3]) throw new TypeError('Invalid image layer coordinates.')
    return Object.freeze([...value]) as unknown as readonly [number, number, number, number]
  }
  if (record.zIndex === 0 && box !== undefined) throw new TypeError('A base layer must not have a bounding box.')
  if (record.zIndex !== 0 && (!box || typeof box !== 'object' || Array.isArray(box) || Object.keys(box).length !== 2)) throw new TypeError('An image layer requires both coordinate systems.')
  return Object.freeze({
    zIndex: Number(record.zIndex), name: record.name, description: record.description,
    ...(box ? { boundingBox: Object.freeze({ absolute: tuple(box.absolute, 32768), normalized: tuple(box.normalized, 1000) }) } : {}),
  })
}
