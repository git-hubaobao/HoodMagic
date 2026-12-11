import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { type FileHandle, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { toControlledMediaArtifactUrl } from '../../../media/registerMediaArtifactProtocol'
import type {
  AudioArtifactManifest,
  AudioArtifactMetadata,
  AudioArtifactStoreDirectories,
  CreateStagedAudioArtifactSinkInput,
  StagedAudioArtifactSink,
  StoredAudioArtifact,
} from './AudioArtifactTypes'
import { AudioBinaryValidator, type ValidatedAudioMetadata } from './AudioBinaryValidator'

type AudioArtifactPublicationPort = Readonly<{
  commitContent(temporaryPath: string, contentPath: string, contentHash: string, sizeBytes: number): Promise<void>
  commitManifest(manifest: AudioArtifactManifest): Promise<AudioArtifactManifest>
}>

export type CreateStagedFileAudioArtifactSinkOptions = Readonly<{
  publication: AudioArtifactPublicationPort
  directories: AudioArtifactStoreDirectories
  input: CreateStagedAudioArtifactSinkInput
  temporaryPath: string
  handle: FileHandle
}>

const removeBestEffort = async (path: string): Promise<void> => {
  try {
    await unlink(path)
  } catch {
    // Cleanup is idempotent and best effort.
  }
}

const metadataFromValidation = (
  validated: ValidatedAudioMetadata,
  input: CreateStagedAudioArtifactSinkInput,
): AudioArtifactMetadata => ({
  format: validated.format,
  ...(validated.durationMs === undefined ? {} : { durationMs: validated.durationMs }),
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

class StagedFileAudioArtifactSink implements StagedAudioArtifactSink {
  private readonly hash = createHash('sha256')
  private sizeBytes = 0
  private handle: FileHandle | undefined
  private artifact: StoredAudioArtifact | undefined
  private closed = false
  private aborted = false

  constructor(private readonly options: CreateStagedFileAudioArtifactSinkOptions) {
    this.handle = options.handle
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (!this.handle || this.closed || this.aborted || this.artifact) {
      throw new Error('Staged audio artifact sink is not writable.')
    }
    if (!(chunk instanceof Uint8Array) || chunk.byteLength === 0) {
      throw new TypeError('Staged audio artifact chunk is invalid.')
    }
    this.hash.update(chunk)
    let offset = 0
    while (offset < chunk.byteLength) {
      const result = await this.handle.write(chunk, offset, chunk.byteLength - offset)
      if (result.bytesWritten <= 0) throw new Error('Staged audio artifact write made no progress.')
      offset += result.bytesWritten
    }
    this.sizeBytes += chunk.byteLength
  }

  async close(): Promise<void> {
    if (this.closed) return
    if (!this.handle || this.aborted || this.artifact) {
      throw new Error('Staged audio artifact sink is not closable.')
    }
    await this.handle.sync()
    await this.handle.close()
    this.handle = undefined
    this.closed = true
  }

  async commit(contentType: string | undefined): Promise<StoredAudioArtifact> {
    if (this.artifact) return this.artifact
    if (!this.closed || this.handle || this.aborted) {
      throw new Error('Staged audio artifact must be closed before publication.')
    }
    try {
      const validated = await this.validate(contentType)
      const contentHash = this.hash.digest('hex')
      if (validated.sizeBytes !== this.sizeBytes || validated.contentHash !== contentHash) {
        throw new Error('Staged audio artifact changed before publication.')
      }
      const fileName = `${contentHash}.${this.options.input.format}`
      await this.options.publication.commitContent(
        this.options.temporaryPath,
        join(this.options.directories.content, fileName),
        contentHash,
        this.sizeBytes,
      )
      const manifest = await this.options.publication.commitManifest(
        Object.freeze({
          schemaVersion: 1,
          id: this.options.input.artifactId,
          runId: this.options.input.runId,
          fileName,
          mimeType: validated.metadata.mimeType,
          sizeBytes: this.sizeBytes,
          contentHash,
          metadata: Object.freeze(metadataFromValidation(validated.metadata, this.options.input)),
          createdAt: this.options.input.createdAt,
        }),
      )
      this.artifact = storedArtifact(manifest, this.options.directories)
      return this.artifact
    } catch (error) {
      await this.abort()
      throw error
    }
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
    await removeBestEffort(this.options.temporaryPath)
  }

  private async validate(contentType: string | undefined): Promise<
    Readonly<{
      metadata: ValidatedAudioMetadata
      contentHash: string
      sizeBytes: number
    }>
  > {
    const validator = new AudioBinaryValidator({
      format: this.options.input.format,
      contentType,
      correlationId: this.options.input.correlationId,
      ...(this.options.input.pcm === undefined ? {} : { pcm: this.options.input.pcm }),
    })
    const hash = createHash('sha256')
    let sizeBytes = 0
    for await (const chunk of createReadStream(this.options.temporaryPath)) {
      validator.update(chunk as Buffer)
      hash.update(chunk as Buffer)
      sizeBytes += (chunk as Buffer).byteLength
    }
    return Object.freeze({
      metadata: validator.finish(),
      contentHash: hash.digest('hex'),
      sizeBytes,
    })
  }
}

export const createStagedFileAudioArtifactSink = (
  options: CreateStagedFileAudioArtifactSinkOptions,
): StagedAudioArtifactSink => new StagedFileAudioArtifactSink(options)
