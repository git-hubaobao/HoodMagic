import { open } from 'node:fs/promises'
import { parseFile } from 'music-metadata'
/** Inspect track handlers rather than trusting ftyp brands or file extensions. */
export async function isAudioOnlyMp4(path: string, size: number): Promise<boolean> {
  const file = await open(path, 'r')
  let count = 0
  const handlers: string[] = []
  try {
    const scan = async (start: number, end: number, depth: number): Promise<void> => {
      if (depth > 4) throw new Error('Invalid MP4 nesting.')
      for (let at = start; at < end;) {
        if (++count > 10000 || end - at < 8) throw new Error('Invalid MP4 boxes.')
        const header = Buffer.alloc(16)
        const got = await file.read(header, 0, Math.min(16, end - at), at)
        if (got.bytesRead < 8) throw new Error('Truncated MP4.')
        let length = header.readUInt32BE(0), prefix = 8
        if (length === 1) { if (got.bytesRead < 16) throw new Error('Truncated MP4.'); length = Number(header.readBigUInt64BE(8)); prefix = 16 }
        else if (length === 0) length = end - at
        if (!Number.isSafeInteger(length) || length < prefix || at + length > end) throw new Error('Invalid MP4 size.')
        const kind = header.toString('ascii', 4, 8)
        if ((depth === 0 && kind === 'moov') || (depth === 1 && kind === 'trak') || (depth === 2 && kind === 'mdia')) await scan(at + prefix, at + length, depth + 1)
        if (depth === 3 && kind === 'hdlr') {
          if (length - prefix < 12) throw new Error('Invalid track handler.')
          const bytes = Buffer.alloc(12); if ((await file.read(bytes, 0, 12, at + prefix)).bytesRead !== 12) throw new Error('Truncated handler.')
          handlers.push(bytes.toString('ascii', 8, 12))
        }
        at += length
      }
    }
    await scan(0, size, 0)
    if (!handlers.length || handlers.some(kind => kind !== 'soun')) return false
    const metadata = await parseFile(path, {duration: true, skipCovers: true})
    return Boolean(metadata.format.codec && (metadata.format.numberOfChannels ?? 0) > 0 && (metadata.format.sampleRate ?? 0) > 0)
  } catch { return false } finally { await file.close() }
}
/** Require a complete ADTS frame chain, not just its MPEG-like sync prefix. */
export async function isAdtsAudio(path: string, size: number): Promise<boolean> {
  if (size < 14) return false
  const file = await open(path, 'r')
  try {
    let at = 0, frames = 0
    const bytes = Buffer.alloc(9)
    while (at < size) {
      if (++frames > 1000000 || (await file.read(bytes, 0, Math.min(9, size-at), at)).bytesRead < 7) return false
      if (bytes[0] !== 255 || (bytes[1]! & 0xf6) !== 0xf0 || ((bytes[2]! >> 2) & 15) >= 13) return false
      const headerLength = bytes[1]! & 1 ? 7 : 9
      const length = ((bytes[3]! & 3) << 11) | (bytes[4]! << 3) | (bytes[5]! >> 5)
      if (length <= headerLength || at + length > size) return false
      at += length
    }
    if (frames < 2) return false
    const metadata = await parseFile(path, {duration: true, skipCovers: true})
    return Boolean(metadata.format.codec && (metadata.format.sampleRate ?? 0) > 0 && (metadata.format.numberOfChannels ?? 0) > 0)
  } catch { return false } finally { await file.close() }
}
