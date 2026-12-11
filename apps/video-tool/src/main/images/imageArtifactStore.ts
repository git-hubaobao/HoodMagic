import { createHash, randomUUID } from 'node:crypto'
import type { Dirent, Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { link, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { sanitizeImageLayerMetadata, type ImageArtifact } from '@hoodmagic/image-core'
import sharp from 'sharp'
import type { ImageOutputContract, ImageOutputSizeMismatch } from './imageOutputContract'
import { downloadSafeRemoteImage } from './safeRemoteImageDownload'
import {
  decodeStrictImageBase64,
  ImageBinaryValidationError,
  type ValidatedImageBinary,
  validateImageBinary,
} from './validateImageBinary'

export type PersistableProviderImage = {
  layer?: ImageArtifact['layer']
  url?: string
  b64Json?: string
  revisedPrompt?: string
}

export type ImageArtifactStoreErrorCode =
  | 'missing_image_source'
  | 'ambiguous_image_source'
  | 'invalid_image_base64'
  | 'image_too_large'
  | 'unsupported_image_format'
  | 'invalid_image_binary'
  | 'image_pixel_limit_exceeded'
  | 'image_mime_mismatch'
  | 'image_output_size_mismatch'
  | 'image_output_format_mismatch'
  | 'image_revised_prompt_too_large'
  | 'image_artifact_id_generation_failed'
  | 'image_artifact_publish_collision'
  | 'image_artifact_write_failed'
  | 'image_artifact_recovery_failed'

export class ImageArtifactStoreError extends Error {
  readonly outputSize?: ImageOutputSizeMismatch
  readonly decodedDimensions?: { width: number; height: number }
  readonly decodedFormat?: string

  constructor(
    readonly code: ImageArtifactStoreErrorCode,
    outputSize?: ImageOutputSizeMismatch,
    decodedFormat?: string,
    decodedDimensions?: { width: number; height: number },
  ) {
    super(code)
    this.name = 'ImageArtifactStoreError'
    if (outputSize !== undefined) this.outputSize = outputSize
    if (decodedDimensions !== undefined) this.decodedDimensions = decodedDimensions
    if (decodedFormat !== undefined) this.decodedFormat = decodedFormat
  }
}

export type ImageArtifactStoreOptions = {
  directory?: string
  createId?: () => string
  now?: () => string
  nowMs?: () => number
  maxBytes?: number
  download?: typeof downloadSafeRemoteImage
  linkFile?: typeof link
  fileSystem?: Partial<{
    mkdir(path: string): Promise<void>
    openExclusive(path: string): Promise<FileHandle>
    readdir(path: string): Promise<Dirent[]>
    lstat(path: string): Promise<Stats>
    unlink(path: string): Promise<void>
  }>
}

const MAX_BYTES = 50 * 1024 * 1024
const STALE_MS = 60 * 60 * 1000
const MAX_ID_ATTEMPTS = 16
const MAX_PUBLISH_ATTEMPTS = 16
const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const UUID_PATTERN = new RegExp(`^${UUID_SOURCE}$`, 'i')
const OWNED_TEMP_PATTERN = new RegExp(`^\\.hoodmagic-image\\.\\d+\\.${UUID_SOURCE}\\.tmp$`, 'i')
const OWNED_RESERVATION_PATTERN = new RegExp(`^\\.hoodmagic-image\\.${UUID_SOURCE}\\.reserve$`, 'i')
const OWNED_ARTIFACT_PATTERN = new RegExp(`^${UUID_SOURCE}\\.(?:png|jpg|webp)$`, 'i')
const ARTIFACT_EXTENSIONS = ['.png', '.jpg', '.webp'] as const

const extensionForMime = (mimeType: ImageArtifact['mimeType']): '.png' | '.jpg' | '.webp' => {
  if (mimeType === 'image/png') return '.png'
  if (mimeType === 'image/jpeg') return '.jpg'
  return '.webp'
}

const mapValidationError = (error: unknown): ImageArtifactStoreError => {
  if (!(error instanceof ImageBinaryValidationError)) {
    return new ImageArtifactStoreError('invalid_image_binary')
  }
  switch (error.code) {
    case 'invalid_image_base64':
      return new ImageArtifactStoreError('invalid_image_base64')
    case 'image_too_large':
      return new ImageArtifactStoreError('image_too_large')
    case 'unsupported_image_format':
      return new ImageArtifactStoreError('unsupported_image_format')
    case 'image_pixel_limit_exceeded':
      return new ImageArtifactStoreError('image_pixel_limit_exceeded')
    case 'image_mime_mismatch':
      return new ImageArtifactStoreError('image_mime_mismatch')
    default:
      return new ImageArtifactStoreError('invalid_image_binary')
  }
}

const isAlreadyExistsError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

export class ImageArtifactStore {
  private readonly directory: string
  private readonly createId: () => string
  private readonly now: () => string
  private readonly nowMs: () => number
  private readonly maxBytes: number
  private readonly download: typeof downloadSafeRemoteImage
  private readonly linkFile: typeof link
  private readonly fileSystem: {
    mkdir(path: string): Promise<void>
    openExclusive(path: string): Promise<FileHandle>
    readdir(path: string): Promise<Dirent[]>
    lstat(path: string): Promise<Stats>
    unlink(path: string): Promise<void>
  }

  constructor(options: ImageArtifactStoreOptions = {}) {
    this.directory = resolve(options.directory ?? join(process.cwd(), 'image-artifacts'))
    this.createId = options.createId ?? randomUUID
    this.now = options.now ?? (() => new Date().toISOString())
    this.nowMs = options.nowMs ?? Date.now
    this.maxBytes = options.maxBytes ?? MAX_BYTES
    this.download = options.download ?? downloadSafeRemoteImage
    this.linkFile = options.linkFile ?? link
    this.fileSystem = {
      mkdir:
        options.fileSystem?.mkdir ??
        (async (path) => {
          await mkdir(path, { recursive: true })
        }),
      openExclusive: options.fileSystem?.openExclusive ?? ((path) => open(path, 'wx')),
      readdir: options.fileSystem?.readdir ?? ((path) => readdir(path, { withFileTypes: true })),
      lstat: options.fileSystem?.lstat ?? lstat,
      unlink: options.fileSystem?.unlink ?? unlink,
    }
  }

  async persist(
    taskId: string,
    outputIndex: number,
    image: PersistableProviderImage,
    _outputContract?: ImageOutputContract,
  ): Promise<ImageArtifact> {
    if (typeof image.revisedPrompt === 'string' && image.revisedPrompt.length > 32_768) {
      throw new ImageArtifactStoreError('image_revised_prompt_too_large')
    }
    const layer = image.layer === undefined ? undefined : sanitizeImageLayerMetadata(image.layer)
    const hasUrl = typeof image.url === 'string' && image.url.length > 0
    const hasBase64 = typeof image.b64Json === 'string' && image.b64Json.length > 0
    if (!hasUrl && !hasBase64) throw new ImageArtifactStoreError('missing_image_source')
    if (hasUrl && hasBase64) throw new ImageArtifactStoreError('ambiguous_image_source')

    let source: ImageArtifact['source']
    let validated: ValidatedImageBinary
    try {
      if (hasUrl) {
        const downloaded = await this.download(image.url!, { maxBytes: this.maxBytes })
        validated = await validateImageBinary(downloaded.bytes, { maxBytes: this.maxBytes })
        source = 'provider_url'
      } else {
        const decoded = decodeStrictImageBase64(image.b64Json!, { maxBytes: this.maxBytes })
        validated = await validateImageBinary(decoded.bytes, {
          maxBytes: this.maxBytes,
          ...(decoded.declaredMimeType !== undefined ? { expectedMimeType: decoded.declaredMimeType } : {}),
        })
        source = 'provider_base64'
      }
    } catch (error) {
      throw mapValidationError(error)
    }

    if (layer && layer.zIndex > 0 && (validated.mimeType !== 'image/png' || !(await sharp(validated.bytes, { limitInputPixels: 20_000_000 }).metadata()).hasAlpha)) throw new ImageArtifactStoreError('invalid_image_binary')

    try {
      await this.fileSystem.mkdir(this.directory)
    } catch {
      throw new ImageArtifactStoreError('image_artifact_write_failed')
    }
    const artifactId = this.createUniqueId(new Set())
    const outputId = this.createUniqueId(new Set([artifactId]))
    const contentHash = createHash('sha256').update(validated.bytes).digest('hex')
    const extension = extensionForMime(validated.mimeType)
    const temporaryPath = join(this.directory, `.hoodmagic-image.${process.pid}.${randomUUID()}.tmp`)
    let handle: FileHandle
    try {
      handle = await this.fileSystem.openExclusive(temporaryPath)
    } catch {
      throw new ImageArtifactStoreError('image_artifact_write_failed')
    }
    let closed = false
    try {
      await handle.writeFile(validated.bytes)
      await handle.sync()
      await handle.close()
      closed = true
    } catch {
      if (!closed) await handle.close().catch(() => undefined)
      await this.fileSystem.unlink(temporaryPath).catch(() => undefined)
      throw new ImageArtifactStoreError('image_artifact_write_failed')
    }

    const excludedIds = new Set([artifactId, outputId])
    let selectedArtifactId = artifactId
    let filePath: string | undefined
    try {
      for (let attempt = 0; attempt < MAX_PUBLISH_ATTEMPTS; attempt += 1) {
        const candidatePath = join(this.directory, `${selectedArtifactId}${extension}`)
        const reservationPath = join(this.directory, `.hoodmagic-image.${selectedArtifactId}.reserve`)
        let reservationHandle: FileHandle
        try {
          reservationHandle = await this.fileSystem.openExclusive(reservationPath)
        } catch (error) {
          if (!isAlreadyExistsError(error)) {
            throw new ImageArtifactStoreError('image_artifact_write_failed')
          }
          selectedArtifactId = this.createUniqueId(excludedIds)
          excludedIds.add(selectedArtifactId)
          continue
        }

        let collision = false
        let published = false
        let cleanupFailed = false
        try {
          for (const candidateExtension of ARTIFACT_EXTENSIONS) {
            if (await this.pathExists(join(this.directory, `${selectedArtifactId}${candidateExtension}`))) {
              collision = true
              break
            }
          }
          if (!collision) {
            try {
              await this.linkFile(temporaryPath, candidatePath)
              published = true
            } catch (error) {
              if (isAlreadyExistsError(error)) collision = true
              else throw new ImageArtifactStoreError('image_artifact_write_failed')
            }
          }
        } finally {
          try {
            await reservationHandle.close()
          } catch {
            cleanupFailed = true
          }
          try {
            await this.fileSystem.unlink(reservationPath)
          } catch {
            cleanupFailed = true
          }
        }

        if (cleanupFailed) {
          if (published) await this.fileSystem.unlink(candidatePath).catch(() => undefined)
          throw new ImageArtifactStoreError('image_artifact_write_failed')
        }
        if (published) {
          filePath = candidatePath
          break
        }
        selectedArtifactId = this.createUniqueId(excludedIds)
        excludedIds.add(selectedArtifactId)
      }
      if (!filePath) {
        throw new ImageArtifactStoreError('image_artifact_publish_collision')
      }
    } finally {
      await this.fileSystem.unlink(temporaryPath).catch(() => undefined)
    }

    return {
      id: selectedArtifactId,
      taskId,
      outputId,
      outputIndex,
      filePath,
      fileUrl: pathToFileURL(filePath).toString(),
      mimeType: validated.mimeType,
      width: validated.width,
      height: validated.height,
      sizeBytes: validated.sizeBytes,
      source,
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      ...(typeof image.revisedPrompt === 'string' ? { revisedPrompt: image.revisedPrompt } : {}),
      ...(layer ? { layer } : {}),
      promotions: [],
      createdAt: this.now(),
    }
  }

  async recover(
    knownArtifacts: readonly ImageArtifact[],
  ): Promise<{ removedTemporaryFiles: string[]; removedOrphans: string[] }> {
    try {
      await this.fileSystem.mkdir(this.directory)
      const knownPaths = new Set(knownArtifacts.map((artifact) => resolve(artifact.filePath)))
      const removedTemporaryFiles: string[] = []
      const removedOrphans: string[] = []
      for (const entry of await this.fileSystem.readdir(this.directory)) {
        if (!entry.isFile() || entry.isSymbolicLink()) continue
        const path = join(this.directory, entry.name)
        let info: Stats
        try {
          info = await this.fileSystem.lstat(path)
        } catch (error) {
          if (isNotFoundError(error)) continue
          throw error
        }
        if (!info.isFile() || info.isSymbolicLink()) continue
        const stale = this.nowMs() - info.mtimeMs >= STALE_MS
        if ((OWNED_TEMP_PATTERN.test(entry.name) || OWNED_RESERVATION_PATTERN.test(entry.name)) && stale) {
          await this.fileSystem.unlink(path)
          removedTemporaryFiles.push(entry.name)
        } else if (OWNED_ARTIFACT_PATTERN.test(entry.name) && stale && !knownPaths.has(resolve(path))) {
          await this.fileSystem.unlink(path)
          removedOrphans.push(entry.name)
        }
      }
      return { removedTemporaryFiles, removedOrphans }
    } catch {
      throw new ImageArtifactStoreError('image_artifact_recovery_failed')
    }
  }

  private async pathExists(path: string): Promise<boolean> {
    try {
      await this.fileSystem.lstat(path)
      return true
    } catch (error) {
      if (isNotFoundError(error)) return false
      throw new ImageArtifactStoreError('image_artifact_write_failed')
    }
  }

  private createUniqueId(excluded: ReadonlySet<string>): string {
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      const candidate = this.createId()
      if (typeof candidate !== 'string' || !UUID_PATTERN.test(candidate)) continue
      const canonical = candidate.toLowerCase()
      if (!excluded.has(canonical)) return canonical
    }
    throw new ImageArtifactStoreError('image_artifact_id_generation_failed')
  }
}
