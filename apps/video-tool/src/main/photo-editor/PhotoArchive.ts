import { crc32, inflateRawSync } from 'node:zlib'
import { invalidPhoto } from './PhotoFiles'

// PhotoCraft v1 writes a single-volume, stored ZIP. Support deflated files too,
// but bound actual output before trusting the declared sizes. Never extract on disk.
const limit = 512 * 1024 ** 2
const asset = /^(manifest\.json|(?:tiles|blobs)\/[a-f0-9]{64}\.zst)$/u
export function readPhotoArchive(buffer: Buffer): Record<string, Uint8Array> {
  if (buffer.length < 22 || buffer.length > limit) throw invalidPhoto()
  let end = buffer.length - 22
  const floor = Math.max(0, end - 65535)
  while (end >= floor && !(buffer.readUInt32LE(end) === 0x06054b50 && end + 22 + buffer.readUInt16LE(end + 20) === buffer.length))
    end--
  if (end < floor || buffer.readUInt32LE(end + 4) !== 0) throw invalidPhoto()
  const entries = buffer.readUInt16LE(end + 10)
  const directory = buffer.readUInt32LE(end + 16)
  if (!entries || entries > 16384 || entries !== buffer.readUInt16LE(end + 8) || directory + buffer.readUInt32LE(end + 12) !== end)
    throw invalidPhoto()
  const result: Record<string, Uint8Array> = Object.create(null)
  let offset = directory,
    budget = limit
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) throw invalidPhoto()
    const flags = buffer.readUInt16LE(offset + 8),
      method = buffer.readUInt16LE(offset + 10)
    const crc = buffer.readUInt32LE(offset + 16),
      packed = buffer.readUInt32LE(offset + 20),
      size = buffer.readUInt32LE(offset + 24)
    const length = buffer.readUInt16LE(offset + 28),
      local = buffer.readUInt32LE(offset + 42)
    const key = buffer.toString('latin1', offset + 46, offset + 46 + length)
    offset += 46 + length + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32)
    if (offset > end || (budget -= size) < 0) throw invalidPhoto()
    if (!asset.test(key)) continue
    const max = key === 'manifest.json' ? 16 * 1024 ** 2 : key.startsWith('tiles/') ? 512 * 1024 : limit
    if (
      !size ||
      size > max ||
      packed > max ||
      result[key] ||
      flags & 1 ||
      ![0, 8].includes(method) ||
      local + 30 > directory ||
      buffer.readUInt32LE(local) !== 0x04034b50 ||
      buffer.readUInt16LE(local + 6) !== flags ||
      buffer.readUInt16LE(local + 8) !== method ||
      buffer.readUInt16LE(local + 26) !== length ||
      buffer.toString('latin1', local + 30, local + 30 + length) !== key
    )
      throw invalidPhoto()
    if (
      !(flags & 8) &&
      (buffer.readUInt32LE(local + 14) !== crc ||
        buffer.readUInt32LE(local + 18) !== packed ||
        buffer.readUInt32LE(local + 22) !== size)
    )
      throw invalidPhoto()
    const start = local + 30 + length + buffer.readUInt16LE(local + 28)
    if (start + packed > directory) throw invalidPhoto()
    const bytes = buffer.subarray(start, start + packed)
    const data = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: size })
    if (data.length !== size || crc32(data) !== crc) throw invalidPhoto()
    result[key] = data
  }
  if (offset !== end || !result['manifest.json']) throw invalidPhoto()
  return result
}
