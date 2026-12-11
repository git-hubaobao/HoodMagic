import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, type Stats } from 'node:fs'
import {
  type FileHandle,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
} from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

import type { AudioFormat } from '@hoodmagic/image-core'

import { toControlledMediaArtifactUrl } from '../../../media/registerMediaArtifactProtocol'
import { removeAudioArtifactFileBestEffort } from './AudioArtifactStoreFileCleanup'
import type {
  AudioArtifactManifest,
  AudioArtifactMetadata,
  AudioArtifactReconcileReport,
  AudioArtifactSink,
  AudioArtifactStoreDirectories,
  CreateAudioArtifactSinkInput,
  CreateStagedAudioArtifactSinkInput,
  StagedAudioArtifactSink,
  StoredAudioArtifact,
} from './AudioArtifactTypes'
import { AudioBinaryValidator, type ValidatedAudioMetadata } from './AudioBinaryValidator'
import { createStagedFileAudioArtifactSink } from './StagedAudioArtifactSink'

export type {
  AudioArtifactMetadata,
  AudioArtifactReconcileReport,
  AudioArtifactSink,
  CreateAudioArtifactSinkInput,
  CreateStagedAudioArtifactSinkInput,
  StagedAudioArtifactSink,
  StoredAudioArtifact,
} from './AudioArtifactTypes'

const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u
const CONTENT_FILE_PATTERN = /^([a-f0-9]{64})\.(mp3|wav|aac|flac|opus|pcm)$/u
const MANIFEST_FILE_PATTERN = /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.json$/u

const extensions: Readonly<Record<AudioFormat, AudioFormat>> = Object.freeze({
  mp3: 'mp3',
  wav: 'wav',
  aac: 'aac',
  flac: 'flac',
  opus: 'opus',
  pcm: 'pcm',
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const safeString = (value: unknown, maximum: number): string | undefined =>
  typeof value === 'string' && value.trim() && value.length <= maximum ? value : undefined

const safeOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

const safeMetadata = (value: unknown): AudioArtifactMetadata | undefined => {
  if (!isRecord(value) || typeof value.format !== 'string' || !Object.hasOwn(extensions, value.format)) {
    return undefined
  }
  const format = value.format as AudioFormat
  const optionalNumbers = ['durationMs', 'sampleRate', 'channels', 'bitRate', 'bitDepth'] as const
  if (optionalNumbers.some((key) => value[key] !== undefined && safeOptionalNumber(value[key]) === undefined)) {
    return undefined
  }
  const voice = value.voice === undefined ? undefined : safeString(value.voice, 128)
  const language = value.language === undefined ? undefined : safeString(value.language, 64)
  if ((value.voice !== undefined && !voice) || (value.language !== undefined && !language)) return undefined
  return {
    format,
    ...(safeOptionalNumber(value.durationMs) === undefined ? {} : { durationMs: value.durationMs as number }),
    ...(safeOptionalNumber(value.sampleRate) === undefined ? {} : { sampleRate: value.sampleRate as number }),
    ...(safeOptionalNumber(value.channels) === undefined ? {} : { channels: value.channels as number }),
    ...(safeOptionalNumber(value.bitRate) === undefined ? {} : { bitRate: value.bitRate as number }),
    ...(safeOptionalNumber(value.bitDepth) === undefined ? {} : { bitDepth: value.bitDepth as number }),
    ...(voice ? { voice } : {}),
    ...(language ? { language } : {}),
  }
}

const parseManifest = (value: unknown): AudioArtifactManifest | undefined => {
  if (!isRecord(value) || value.schemaVersion !== 1) return undefined
  const id = safeString(value.id, 128)
  const runId = safeString(value.runId, 256)
  const fileName = safeString(value.fileName, 80)
  const mimeType = safeString(value.mimeType, 128)
  const contentHash = safeString(value.contentHash, 64)
  const createdAt = safeString(value.createdAt, 64)
  const sizeBytes = safeOptionalNumber(value.sizeBytes)
  const metadata = safeMetadata(value.metadata)
  if (
    !id ||
    !ARTIFACT_ID_PATTERN.test(id) ||
    !runId ||
    !fileName ||
    !mimeType ||
    !/^audio\/[A-Za-z0-9.+-]+$/u.test(mimeType) ||
    !contentHash ||
    !/^[a-f0-9]{64}$/u.test(contentHash) ||
    !createdAt ||
    Number.isNaN(Date.parse(createdAt)) ||
    sizeBytes === undefined ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    !metadata ||
    fileName !== `${contentHash}.${extensions[metadata.format]}`
  ) {
    return undefined
  }
  return {
    schemaVersion: 1,
    id,
    runId,
    fileName,
    mimeType,
    sizeBytes,
    contentHash,
    metadata,
    createdAt,
  }
}

const requireArtifactId = (value: string): string => {
  if (!ARTIFACT_ID_PATTERN.test(value)) throw new TypeError('Audio artifact ID is invalid.')
  return value
}

const requireNonBlank = (value: string, name: string, maximum: number): string => {
  if (!value.trim() || value.length > maximum) throw new TypeError(`${name} is invalid.`)
  return value
}

const requireTimestamp = (value: string): string => {
  if (!value.trim() || Number.isNaN(Date.parse(value))) throw new TypeError('Audio artifact timestamp is invalid.')
  return value
}

const assertDirectory = async (path: string): Promise<string> => {
  await mkdir(path, { recursive: true })
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Audio artifact directory is unsafe.')
  return realpath(path)
}

const sha256File = async (path: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

const regularFile = async (path: string): Promise<Stats | undefined> => {
  try {
    const info = await lstat(path)
    return info.isFile() && !info.isSymbolicLink() ? info : undefined
  } catch {
    return undefined
  }
}

const metadataFromValidation = (
  validated: ValidatedAudioMetadata,
  input: CreateAudioArtifactSinkInput,
): AudioArtifactMetadata => ({
  format: validated.format,
  ...(validated.durationMs === undefined && input.durationMs === undefined
    ? {}
    : { durationMs: validated.durationMs ?? input.durationMs }),
  ...(validated.sampleRate === undefined ? {} : { sampleRate: validated.sampleRate }),
  ...(validated.channels === undefined ? {} : { channels: validated.channels }),
  ...(validated.bitRate === undefined ? {} : { bitRate: validated.bitRate }),
  ...(validated.bitDepth === undefined ? {} : { bitDepth: validated.bitDepth }),
  ...(input.voice === undefined ? {} : { voice: input.voice }),
  ...(input.language === undefined ? {} : { language: input.language }),
})

const storedArtifact = (
  manifest: AudioArtifactManifest,
  directories: AudioArtifactStoreDirectories,
): StoredAudioArtifact =>
  Object.freeze({
    id: manifest.id,
    runId: manifest.runId,
    filePath: join(directories.content, manifest.fileName),
    fileUrl: toControlledMediaArtifactUrl(manifest.id),
    mimeType: manifest.mimeType,
    sizeBytes: manifest.sizeBytes,
    contentHash: manifest.contentHash,
    contentIdentity: `sha256:${manifest.contentHash}`,
    metadata: Object.freeze({ ...manifest.metadata }),
    createdAt: manifest.createdAt,
  })

class FileAudioArtifactSink implements AudioArtifactSink {
  private readonly hash = createHash('sha256')
  private sizeBytes = 0
  private handle: FileHandle | undefined
  private artifact: StoredAudioArtifact | undefined
  private aborted = false

  constructor(
    private readonly store: AudioArtifactStore,
    private readonly directories: AudioArtifactStoreDirectories,
    private readonly input: CreateAudioArtifactSinkInput,
    private readonly temporaryPath: string,
    private readonly validator: AudioBinaryValidator,
    handle: FileHandle,
  ) {
    this.handle = handle
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (!this.handle || this.aborted || this.artifact) throw new Error('Audio artifact sink is not writable.')
    this.validator.update(chunk)
    this.hash.update(chunk)
    let offset = 0
    while (offset < chunk.byteLength) {
      const result = await this.handle.write(chunk, offset, chunk.byteLength - offset)
      if (result.bytesWritten <= 0) throw new Error('Audio artifact write made no progress.')
      offset += result.bytesWritten
    }
    this.sizeBytes += chunk.byteLength
  }

  async close(): Promise<void> {
    if (this.artifact) return
    if (!this.handle || this.aborted) throw new Error('Audio artifact sink is not closable.')
    const validated = this.validator.finish()
    await this.handle.sync()
    await this.handle.close()
    this.handle = undefined
    const contentHash = this.hash.digest('hex')
    const fileName = `${contentHash}.${extensions[this.input.format]}`
    const contentPath = join(this.directories.content, fileName)
    await this.store.commitContent(this.temporaryPath, contentPath, contentHash, this.sizeBytes)
    const manifest: AudioArtifactManifest = Object.freeze({
      schemaVersion: 1,
      id: this.input.artifactId,
      runId: this.input.runId,
      fileName,
      mimeType: validated.mimeType,
      sizeBytes: this.sizeBytes,
      contentHash,
      metadata: Object.freeze(metadataFromValidation(validated, this.input)),
      createdAt: this.input.createdAt,
    })
    const committed = await this.store.commitManifest(manifest)
    this.artifact = storedArtifact(committed, this.directories)
  }

  async abort(): Promise<void> {
    if (this.aborted || this.artifact) return
    this.aborted = true
    const handle = this.handle
    this.handle = undefined
    if (handle) {
      try {
        await handle.close()
      } catch {
        // Continue with temporary-file cleanup.
      }
    }
    await removeAudioArtifactFileBestEffort(this.temporaryPath)
  }

  result(): StoredAudioArtifact {
    if (!this.artifact) throw new Error('Audio artifact has not been committed.')
    return this.artifact
  }
}

export class AudioArtifactStore {
  private directoriesPromise: Promise<AudioArtifactStoreDirectories> | undefined

  constructor(
    readonly rootDirectory: string,
    private readonly dataRootDirectory?: string,
  ) {
    if (!rootDirectory.trim()) throw new TypeError('Audio artifact root directory is required.')
    if (dataRootDirectory !== undefined && !dataRootDirectory.trim()) {
      throw new TypeError('Audio artifact data root directory is invalid.')
    }
  }

  async createSink(input: CreateAudioArtifactSinkInput): Promise<AudioArtifactSink> {
    requireArtifactId(input.artifactId)
    requireNonBlank(input.runId, 'Audio run ID', 256)
    requireNonBlank(input.correlationId, 'Audio correlation ID', 256)
    requireTimestamp(input.createdAt)
    if (input.durationMs !== undefined && (!Number.isSafeInteger(input.durationMs) || input.durationMs <= 0)) {
      throw new TypeError('Audio duration is invalid.')
    }
    if (input.voice !== undefined) requireNonBlank(input.voice, 'Audio voice', 128)
    if (input.language !== undefined) requireNonBlank(input.language, 'Audio language', 64)
    const validator = new AudioBinaryValidator({
      format: input.format,
      contentType: input.contentType,
      correlationId: input.correlationId,
      ...(input.pcm === undefined ? {} : { pcm: input.pcm }),
    })
    const directories = await this.directories()
    const temporaryPath = join(directories.temporary, `${input.artifactId}-${randomUUID()}.tmp`)
    const handle = await open(temporaryPath, 'wx')
    return new FileAudioArtifactSink(this, directories, input, temporaryPath, validator, handle)
  }

  async createStagedSink(input: CreateStagedAudioArtifactSinkInput): Promise<StagedAudioArtifactSink> {
    requireArtifactId(input.artifactId)
    requireNonBlank(input.runId, 'Audio run ID', 256)
    requireNonBlank(input.correlationId, 'Audio correlation ID', 256)
    requireTimestamp(input.createdAt)
    if (input.voice !== undefined) requireNonBlank(input.voice, 'Audio voice', 128)
    if (input.language !== undefined) requireNonBlank(input.language, 'Audio language', 64)
    const directories = await this.directories()
    const temporaryPath = join(directories.temporary, `${input.artifactId}-${randomUUID()}.tmp`)
    const handle = await open(temporaryPath, 'wx')
    return createStagedFileAudioArtifactSink({
      publication: this,
      directories,
      input,
      temporaryPath,
      handle,
    })
  }

  async get(artifactId: string): Promise<StoredAudioArtifact | undefined> {
    requireArtifactId(artifactId)
    const directories = await this.directories()
    const manifest = await this.readManifest(join(directories.manifests, `${artifactId}.json`))
    if (!manifest || manifest.id !== artifactId) return undefined
    const contentPath = join(directories.content, manifest.fileName)
    const info = await regularFile(contentPath)
    if (!info || info.size !== manifest.sizeBytes) return undefined
    return storedArtifact(manifest, directories)
  }

  async resolve(artifactId: string): Promise<Readonly<{ filePath: string; mimeType: string }> | undefined> {
    const artifact = await this.get(artifactId)
    return artifact ? { filePath: artifact.filePath, mimeType: artifact.mimeType } : undefined
  }

  async reconcile(): Promise<AudioArtifactReconcileReport> {
    const directories = await this.directories()
    let removedTemporaryFiles = 0
    for (const name of await readdir(directories.temporary)) {
      await rm(join(directories.temporary, name), { recursive: true, force: true })
      removedTemporaryFiles += 1
    }

    const validContent = new Set<string>()
    let available = 0
    let quarantined = 0
    for (const name of await readdir(directories.manifests)) {
      const match = MANIFEST_FILE_PATTERN.exec(name)
      const manifestPath = join(directories.manifests, name)
      const manifest = match ? await this.readManifest(manifestPath) : undefined
      const contentPath = manifest ? join(directories.content, manifest.fileName) : undefined
      const info = contentPath ? await regularFile(contentPath) : undefined
      const contentHash = contentPath && info?.size === manifest?.sizeBytes ? await sha256File(contentPath) : undefined
      const valid =
        manifest !== undefined &&
        manifest.id === match?.[1] &&
        info?.size === manifest.sizeBytes &&
        contentHash === manifest.contentHash
      if (valid && manifest) {
        validContent.add(manifest.fileName)
        available += 1
        continue
      }
      await this.quarantine(manifestPath, directories, 'manifest')
      quarantined += 1
    }

    let removedOrphanedContentFiles = 0
    for (const name of await readdir(directories.content)) {
      if (!CONTENT_FILE_PATTERN.test(name) || !validContent.has(name)) {
        await this.quarantine(join(directories.content, name), directories, 'content')
        removedOrphanedContentFiles += 1
      }
    }
    return { available, quarantined, removedTemporaryFiles, removedOrphanedContentFiles }
  }

  async commitContent(
    temporaryPath: string,
    contentPath: string,
    contentHash: string,
    sizeBytes: number,
  ): Promise<void> {
    try {
      await link(temporaryPath, contentPath)
      const published = await regularFile(contentPath)
      if (!published || published.size !== sizeBytes || (await sha256File(contentPath)) !== contentHash) {
        await removeAudioArtifactFileBestEffort(contentPath)
        throw new Error('Audio content changed during atomic publication.')
      }
      await unlink(temporaryPath)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const info = await regularFile(contentPath)
    if (!info || info.size !== sizeBytes || (await sha256File(contentPath)) !== contentHash) {
      throw new Error('Audio content-address collision or corruption detected.')
    }
    await unlink(temporaryPath)
  }

  async commitManifest(manifest: AudioArtifactManifest): Promise<AudioArtifactManifest> {
    const directories = await this.directories()
    const manifestPath = join(directories.manifests, `${manifest.id}.json`)
    const temporaryPath = join(directories.temporary, `${manifest.id}-${randomUUID()}.manifest.tmp`)
    const handle = await open(temporaryPath, 'wx')
    try {
      await handle.writeFile(JSON.stringify(manifest), { encoding: 'utf8' })
      await handle.sync()
    } finally {
      await handle.close()
    }
    try {
      await link(temporaryPath, manifestPath)
      await unlink(temporaryPath)
      return manifest
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        await removeAudioArtifactFileBestEffort(temporaryPath)
        throw error
      }
    }
    await removeAudioArtifactFileBestEffort(temporaryPath)
    const existing = await this.readManifest(manifestPath)
    if (
      !existing ||
      existing.id !== manifest.id ||
      existing.runId !== manifest.runId ||
      existing.contentHash !== manifest.contentHash
    ) {
      throw new Error('Audio artifact identity collision detected.')
    }
    return existing
  }

  private async directories(): Promise<AudioArtifactStoreDirectories> {
    this.directoriesPromise ??= (async () => {
      const dataRoot =
        this.dataRootDirectory === undefined ? undefined : await assertDirectory(resolve(this.dataRootDirectory))
      const root = await assertDirectory(resolve(this.rootDirectory))
      if (dataRoot) {
        const relation = relative(dataRoot, root)
        if (relation.startsWith('..') || isAbsolute(relation)) {
          throw new Error('Audio artifact root escapes the configured data directory.')
        }
      }
      const content = await assertDirectory(join(root, 'content'))
      const manifests = await assertDirectory(join(root, 'manifests'))
      const temporary = await assertDirectory(join(root, 'tmp'))
      const quarantine = await assertDirectory(join(root, 'quarantine'))
      return Object.freeze({ root, content, manifests, temporary, quarantine })
    })()
    return this.directoriesPromise
  }

  private async readManifest(path: string): Promise<AudioArtifactManifest | undefined> {
    try {
      if (!(await regularFile(path))) return undefined
      const bytes = await readFile(path)
      if (bytes.byteLength > 65_536) return undefined
      return parseManifest(JSON.parse(bytes.toString('utf8')))
    } catch {
      return undefined
    }
  }

  private async quarantine(path: string, directories: AudioArtifactStoreDirectories, kind: string): Promise<void> {
    const info = await regularFile(path)
    if (!info) {
      await rm(path, { recursive: true, force: true })
      return
    }
    const target = join(directories.quarantine, `${kind}-${Date.now()}-${randomUUID()}.invalid`)
    try {
      await rename(path, target)
    } catch {
      await rm(path, { recursive: true, force: true })
    }
  }
}
