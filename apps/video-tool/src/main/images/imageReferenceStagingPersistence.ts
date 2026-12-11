import type { Stats } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

import { atomicPublishFileIfAbsent, atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type {
  ImageReferenceStagingFileSystem,
  ImageReferenceStagingServiceOptions,
} from './imageReferenceStagingContracts'
import { ImageReferenceStagingServiceError } from './imageReferenceStagingErrors'
import {
  emptyStagedReferenceIndex,
  OWNED_IMAGE_REFERENCE_FILE_PATTERN,
  type StagedReferenceIndex,
  sanitizeStagedReferenceIndex,
} from './imageReferenceStagingIndex'

const OWNED_FILE_TEMP_PATTERN =
  /^\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:png|jpg|webp)\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i
const INDEX_TEMP_PATTERN =
  /^\.image-reference-index\.json\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i
const OWNED_RESERVATION_PATTERN =
  /^\.image-reference\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.reserve$/i
const OWNED_RESERVATION_TEMP_PATTERN =
  /^\.\.image-reference\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.reserve\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/i
const INDEX_NAME = 'image-reference-index.json'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNotFoundError = (error: unknown): boolean => isRecord(error) && error.code === 'ENOENT'

const createFileSystem = (
  overrides: Partial<ImageReferenceStagingFileSystem> | undefined,
): ImageReferenceStagingFileSystem => ({
  mkdir:
    overrides?.mkdir ??
    (async (path) => {
      await mkdir(path, { recursive: true })
    }),
  lstat: overrides?.lstat ?? lstat,
  readFile: overrides?.readFile ?? readFile,
  readdir: overrides?.readdir ?? ((path) => readdir(path, { withFileTypes: true })),
  unlink: overrides?.unlink ?? unlink,
})

export class ImageReferenceStagingPersistence {
  readonly directory: string
  readonly indexPath: string
  readonly fileSystem: ImageReferenceStagingFileSystem
  private readonly writeIndex: (path: string, value: unknown) => Promise<void>
  private readonly publishFile: (path: string, contents: Uint8Array) => Promise<'published' | 'exists'>

  constructor(options: ImageReferenceStagingServiceOptions) {
    this.directory = resolve(options.directory)
    this.indexPath = join(this.directory, INDEX_NAME)
    this.fileSystem = createFileSystem(options.fileSystem)
    this.writeIndex = options.writeIndex ?? atomicWriteJson
    this.publishFile = options.publishFile ?? atomicPublishFileIfAbsent
  }

  runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    return serializeJsonPathOperation(this.indexPath, operation)
  }

  pathFor(fileName: string): string {
    return join(this.directory, fileName)
  }

  async ensureDirectory(): Promise<void> {
    try {
      await this.fileSystem.mkdir(this.directory)
    } catch {
      throw new ImageReferenceStagingServiceError('image_reference_publish_failed')
    }
  }

  /** Preview reads must not follow a staging-root junction or a file outside the managed directory. */
  async assertOwnedPreviewPath(filePath: string): Promise<void> {
    const rootInfo = await this.fileSystem.lstat(this.directory)
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() ||
      dirname(await realpath(filePath)) !== await realpath(this.directory)) {
      throw new ImageReferenceStagingServiceError('image_reference_tampered')
    }
  }

  async readIndex(tolerateInvalid: boolean): Promise<StagedReferenceIndex> {
    try {
      let info: Stats
      try {
        info = await this.fileSystem.lstat(this.indexPath)
      } catch (error) {
        if (isNotFoundError(error)) return emptyStagedReferenceIndex()
        throw error
      }
      if (!info.isFile() || info.isSymbolicLink()) {
        if (tolerateInvalid) return emptyStagedReferenceIndex()
        throw new ImageReferenceStagingServiceError('image_reference_index_read_failed')
      }
      const contents = await this.fileSystem.readFile(this.indexPath)
      const sanitized = sanitizeStagedReferenceIndex(JSON.parse(contents.toString('utf8')))
      if (sanitized.invalid && !tolerateInvalid) {
        throw new ImageReferenceStagingServiceError('image_reference_index_read_failed')
      }
      return sanitized.index
    } catch (error) {
      if (isNotFoundError(error)) return emptyStagedReferenceIndex()
      if (tolerateInvalid) return emptyStagedReferenceIndex()
      if (error instanceof ImageReferenceStagingServiceError) throw error
      throw new ImageReferenceStagingServiceError('image_reference_index_read_failed')
    }
  }

  async commitIndex(index: StagedReferenceIndex): Promise<void> {
    try {
      await this.writeIndex(this.indexPath, index)
    } catch {
      throw new ImageReferenceStagingServiceError('image_reference_index_write_failed')
    }
  }

  async publish(fileName: string, contents: Uint8Array): Promise<'published' | 'exists'> {
    try {
      return await this.publishFile(this.pathFor(fileName), contents)
    } catch {
      throw new ImageReferenceStagingServiceError('image_reference_publish_failed')
    }
  }

  async fileExists(fileName: string): Promise<boolean> {
    try {
      await this.fileSystem.lstat(this.pathFor(fileName))
      return true
    } catch (error) {
      if (isNotFoundError(error)) return false
      throw new ImageReferenceStagingServiceError('image_reference_publish_failed')
    }
  }

  async removeBestEffort(fileName: string): Promise<void> {
    await this.fileSystem.unlink(this.pathFor(fileName)).catch(() => undefined)
  }

  async unlinkOwnedFile(fileName: string): Promise<void> {
    if (!OWNED_IMAGE_REFERENCE_FILE_PATTERN.test(fileName)) return
    await this.fileSystem.unlink(this.pathFor(fileName)).catch((error) => {
      if (!isNotFoundError(error)) throw new ImageReferenceStagingServiceError('image_reference_recovery_failed')
    })
  }

  async removeUnindexedOwnedFiles(preserved: ReadonlySet<string>): Promise<void> {
    for (const entry of await this.fileSystem.readdir(this.directory)) {
      if (entry.isDirectory()) continue
      const ownedArtifact = OWNED_IMAGE_REFERENCE_FILE_PATTERN.test(entry.name)
      const ownedTemporary =
        OWNED_FILE_TEMP_PATTERN.test(entry.name) ||
        INDEX_TEMP_PATTERN.test(entry.name) ||
        OWNED_RESERVATION_PATTERN.test(entry.name) ||
        OWNED_RESERVATION_TEMP_PATTERN.test(entry.name)
      if ((ownedArtifact && !preserved.has(entry.name)) || ownedTemporary) {
        await this.fileSystem.unlink(this.pathFor(entry.name)).catch((error) => {
          if (!isNotFoundError(error)) throw error
        })
      }
    }
  }
}
