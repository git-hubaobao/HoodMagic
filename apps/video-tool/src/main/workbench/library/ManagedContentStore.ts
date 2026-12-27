import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { isAdtsAudio, isAudioOnlyMp4 } from './ManagedAudioSniff'
import type { LibraryContentKind } from '../../../shared/workbench/libraryContracts'
import { libraryName, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentPublication, type ContentRecoveryReport } from './ManagedContentPublication'

export const MAX_WORKBENCH_FILE_BYTES = 2 * 1024 ** 3
export const MAX_WORKBENCH_TEXT_BYTES = 10 * 1024 ** 2
const SHA = /^[a-f0-9]{64}$/u
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const hashFile = async (path: string): Promise<string> => { const hash = createHash('sha256'); for await (const bytes of createReadStream(path)) hash.update(bytes as Buffer); return hash.digest('hex') }
export { managedContentPreviewUrl as managedContentUrl } from '../../../shared/workbench/managedContentLocator'

type ContentFacts = { contentKind: LibraryContentKind; mimeType: string; extension: string; width?: number; height?: number }

/** A sync prefix alone also matches corrupt UTF-16 bytes and is not an MPEG frame. */
export function hasMpegAudioHeader(header: Uint8Array): boolean {
  if (header.length < 4 || header[0] !== 0xff || (header[1]! & 0xe0) !== 0xe0) return false
  const version = (header[1]! >> 3) & 3
  const layer = (header[1]! >> 1) & 3
  const bitrate = header[2]! >> 4
  const sampleRate = (header[2]! >> 2) & 3
  return version !== 1 && layer !== 0 && bitrate !== 15 && sampleRate !== 3
}

const hasId3Header = (header: Buffer, sizeBytes: number): boolean => {
  if (header.length < 10 || header.toString('ascii', 0, 3) !== 'ID3' || ![2, 3, 4].includes(header[3]!) || header[4] === 0xff || header.subarray(6, 10).some((byte) => byte >= 128)) return false
  const length = header[6]! * 2 ** 21 + header[7]! * 2 ** 14 + header[8]! * 128 + header[9]!
  return length + 10 < sizeBytes
}

async function sniffContent(path: string, originalName: string, sizeBytes: number, preserveUndecodable = false): Promise<ContentFacts> {
  const file = await open(path, 'r')
  const header = Buffer.alloc(Math.min(sizeBytes, 512))
  try { await file.read(header, 0, header.length, 0) } finally { await file.close() }
  let imageMime: string | undefined
  if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) imageMime = 'image/png'
  else if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) imageMime = 'image/jpeg'
  else if (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') imageMime = 'image/webp'
  else if (/^GIF8[79]a/u.test(header.toString('ascii', 0, 6))) imageMime = 'image/gif'
  if (imageMime) {
    if (sizeBytes > 64 * 1024 ** 2) throw new WorkbenchInputError('image_too_large', 'Images must be smaller than 64 MiB.')
    const facts: ContentFacts = { contentKind: 'image', mimeType: imageMime, extension: imageMime.split('/')[1] === 'jpeg' ? 'jpg' : imageMime.split('/')[1]! }
    try {
      const metadata = await sharp(path, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata()
      if (!metadata.width || !metadata.height) throw new WorkbenchInputError('invalid_image', 'The image could not be decoded.')
      return { ...facts, width: metadata.width, height: metadata.height }
    } catch (error) {
      if (!preserveUndecodable) throw error
      // An archive preserves the original bytes even when the preview decoder cannot read them.
      return facts
    }
  }
  if (header.toString('ascii', 4, 8) === 'ftyp' && header.length >= 24) {
    if (await isAudioOnlyMp4(path, sizeBytes)) return { contentKind: 'audio', mimeType: 'audio/mp4', extension: 'm4a' }
    return { contentKind: 'video', mimeType: 'video/mp4', extension: 'mp4' }
  }
  if (header[0] === 0xff && (header[1]! & 0xf6) === 0xf0 && await isAdtsAudio(path, sizeBytes)) return { contentKind: 'audio', mimeType: 'audio/aac', extension: 'aac' }
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && header.includes(Buffer.from('webm'))) return { contentKind: 'video', mimeType: 'video/webm', extension: 'webm' }
  if (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE') return { contentKind: 'audio', mimeType: 'audio/wav', extension: 'wav' }
  if (header.toString('ascii', 0, 4) === 'fLaC') return { contentKind: 'audio', mimeType: 'audio/flac', extension: 'flac' }
  if (header.toString('ascii', 0, 4) === 'OggS') return { contentKind: 'audio', mimeType: 'audio/ogg', extension: 'ogg' }
  if (hasId3Header(header, sizeBytes) || hasMpegAudioHeader(header)) return { contentKind: 'audio', mimeType: 'audio/mpeg', extension: 'mp3' }
  const extension = extname(originalName).toLowerCase()
  if (extension === '.txt' || extension === '.md' || extension === '.markdown') {
    if (sizeBytes > MAX_WORKBENCH_TEXT_BYTES) throw new WorkbenchInputError('text_too_large', 'Text files must be smaller than 10 MiB.')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path))
    if (text.includes('\u0000')) throw new WorkbenchInputError('invalid_text', 'Text files must contain valid UTF-8 text.')
    return { contentKind: 'text', mimeType: extension === '.txt' ? 'text/plain' : 'text/markdown', extension: extension === '.txt' ? 'txt' : 'md' }
  }
  // HTML, SVG, scripts and unknown documents are opaque downloads, never active previews.
  return { contentKind: 'file', mimeType: 'application/octet-stream', extension: 'bin' }
}

export class ManagedContentStore {
  readonly directory: string
  private readonly verified = new Map<string, string>()
  private readonly publication: ManagedContentPublication
  constructor(readonly dataDirectory: string, readonly store: WorkbenchStorePort) {
    this.directory = join(resolve(dataDirectory), 'workbench')
    this.publication = new ManagedContentPublication(this.directory, store)
  }

  recoverPublications(): Promise<ContentRecoveryReport> {
    return withContentPublication(this.dataDirectory, () => this.publication.recover())
  }

  async importFile(source: string, options: { expectedId?: string; expectedKind?: ManagedWorkbenchContent["contentKind"]; signal?: AbortSignal; onProgress?(ratio: number): void; ownerOperationId?: string; originalName?: string; preserveUndecodable?: boolean } = {}): Promise<{ content: ManagedWorkbenchContent; reused: boolean; facts: ContentFacts }> {
    if (typeof source !== 'string' || !isAbsolute(source)) throw new WorkbenchInputError('invalid_file_source', 'Choose an absolute local file.')
    const before = await lstat(source)
    if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_WORKBENCH_FILE_BYTES) throw new WorkbenchInputError('invalid_file_source', 'Choose a regular file smaller than 2 GiB, not a symbolic link or directory.')
    const canonicalSource = await realpath(source)
    const name = libraryName(basename(options.originalName ?? source))
    await this.ensureDirectories()
    const staged = join(this.directory, 'staging', `${randomUUID()}.part`)
    const digest = createHash('sha256')
    let copied = 0, lastProgress = 0
    const meter = new Transform({ transform(bytes: Buffer, _encoding, done) {
      copied += bytes.byteLength
      if (copied > MAX_WORKBENCH_FILE_BYTES || copied > before.size) { done(new WorkbenchInputError('source_changed', 'The file changed while being imported.')); return }
      digest.update(bytes)
      if (Date.now() - lastProgress > 250) { lastProgress = Date.now(); options.onProgress?.(before.size ? copied / before.size : 1) }
      done(null, bytes)
    } })
    try {
      await pipeline(createReadStream(canonicalSource), meter, createWriteStream(staged, { flags: 'wx', mode: 0o600 }), { ...(options.signal ? { signal: options.signal } : {}) })
      const after = await lstat(source)
      if (!after.isFile() || after.isSymbolicLink() || before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size || before.mtimeMs !== after.mtimeMs || copied !== before.size || await realpath(source) !== canonicalSource) throw new WorkbenchInputError('source_changed', 'The file changed while being imported; no library entry was published.')
      const facts = await sniffContent(staged, name, copied, options.preserveUndecodable)
      const hash = digest.digest('hex')
      const content: ManagedWorkbenchContent = { id: `${hash}.${facts.extension}`, sha256: hash, relativePath: `blobs/${hash}.${facts.extension}`, mimeType: facts.mimeType, sizeBytes: copied, contentKind: facts.contentKind, originalName: name, createdAt: new Date().toISOString() }
      if (options.expectedId && options.expectedId !== content.id || options.expectedKind && options.expectedKind !== content.contentKind)
        throw new WorkbenchInputError('content_identity_conflict','The selected file does not match the expected original or media kind.')
      return await withContentPublication(this.dataDirectory, async () => {
        options.signal?.throwIfAborted()
        const stagedHandle = await open(staged, 'r+')
        try { await stagedHandle.sync() } finally { await stagedHandle.close() }
        const published = await this.publication.publish(staged, content, options.ownerOperationId)
        options.onProgress?.(1)
        return { ...published, facts }
      })
    } finally { await unlink(staged).catch((error) => { if (!absent(error)) throw error }) }
  }

  async importText(title: string, text: string, format: 'plain' | 'markdown', operationId?: string): Promise<ManagedWorkbenchContent> {
    if (Buffer.byteLength(text, 'utf8') > MAX_WORKBENCH_TEXT_BYTES || text.includes('\u0000')) throw new WorkbenchInputError('invalid_text', 'Text must be valid UTF-8 and smaller than 10 MiB.')
    await this.ensureDirectories()
    const source = join(this.directory, 'staging', `${randomUUID()}.${format === 'markdown' ? 'md' : 'txt'}`)
    const file = await open(source, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)
    try {
      try { await file.writeFile(text, 'utf8'); await file.sync() } finally { await file.close() }
      return (await this.importFile(source, { originalName: `${libraryName(title)}.${format === 'markdown' ? 'md' : 'txt'}`, ...(operationId ? { ownerOperationId: operationId } : {}) })).content
    } finally { await unlink(source).catch((error) => { if (!absent(error)) throw error }) }
  }

  async resolve(id: string): Promise<{ content: ManagedWorkbenchContent; filePath: string }> {
    const content = await this.store.workbench({ type: 'getManagedContent', input: { id } })
    if (!content || !SHA.test(content.sha256) || !/^blobs\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(content.relativePath) || !content.relativePath.startsWith(`blobs/${content.sha256}.`)) throw new WorkbenchInputError('content_missing', 'Managed content is unavailable.')
    const path = join(this.directory, content.relativePath)
    const info = await lstat(path)
    const canonical = await realpath(path)
    const root = await realpath(join(this.directory, 'blobs'))
    const child = relative(root, canonical)
    if (!info.isFile() || info.isSymbolicLink() || child === '' || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child) || info.size !== content.sizeBytes) throw new WorkbenchInputError('content_integrity_failed', 'Managed content failed its containment or size check.')
    const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
    if (this.verified.get(id) !== signature) {
      if (await hashFile(canonical) !== content.sha256) throw new WorkbenchInputError('content_integrity_failed', 'Managed content failed its integrity check.')
      if (this.verified.size >= 512) this.verified.delete(this.verified.keys().next().value!)
      this.verified.set(id, signature)
    }
    return { content, filePath: canonical }
  }

  private async ensureDirectories(): Promise<void> {
    for (const path of [this.directory, join(this.directory, 'blobs'), join(this.directory, 'staging')]) {
      await mkdir(path, { recursive: true, mode: 0o700 })
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_content_directory', 'Managed content directories cannot be symbolic links.')
    }
  }
}
