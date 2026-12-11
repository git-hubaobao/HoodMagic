import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'

import type { ImageArtifact } from '@hoodmagic/image-core'

import type { ImageReferenceStagingFileSystem, MaybePromise } from './imageReferenceStagingContracts'
import { ImageReferenceStagingServiceError, mapImageReferenceValidationError } from './imageReferenceStagingErrors'
import {
  IMAGE_REFERENCE_UUID_PATTERN,
  OWNED_IMAGE_REFERENCE_FILE_PATTERN,
  type StagedReferenceEntry,
} from './imageReferenceStagingIndex'
import {
  ImageBinaryValidationError,
  MAX_IMAGE_BINARY_BYTES,
  MAX_IMAGE_DECODED_PIXELS,
  type ValidatedImageBinary,
  type ValidatedImageMimeType,
  validateImageBinary,
} from './validateImageBinary'

export type ValidatedImageReferenceInput = {
  name: string
  validated: ValidatedImageBinary
}

export const extensionForImageReferenceMime = (mimeType: ValidatedImageMimeType): 'png' | 'jpg' | 'webp' =>
  mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp'

export const hashImageReferenceBytes = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Only the authoritative local-library projection may use promotion IDs instead of legacy UUIDs. */
export const isRetainedLocalPromotedImageArtifact = (artifact: ImageArtifact): boolean =>
  /^(?:artifact-[a-f0-9]{32}|director-asset-[a-f0-9]{40})$/u.test(artifact.id) &&
  artifact.taskId === `local-asset:${artifact.id}` &&
  artifact.outputId === `local-asset:${artifact.id}` &&
  artifact.outputIndex === 0 &&
  artifact.source === 'provider_base64' &&
  artifact.fileUrl === `hoodmagic-image://artifact/${artifact.id}` &&
  /^[a-f0-9]{64}$/u.test(artifact.contentHash) &&
  artifact.contentIdentity === `sha256:${artifact.contentHash}` &&
  ['image/png', 'image/jpeg', 'image/webp'].includes(artifact.mimeType) &&
  Number.isSafeInteger(artifact.sizeBytes) &&
  artifact.sizeBytes > 0

type ImageReferenceStagingValidationOptions = {
  directory: string
  artifactDirectories: ReadonlySet<string>
  projectImportDirectory?: string
  fileSystem: ImageReferenceStagingFileSystem
  lookupArtifact?: (artifactId: string) => MaybePromise<ImageArtifact | undefined>
  readArtifact?: (artifact: ImageArtifact) => Promise<Uint8Array>
}

export class ImageReferenceStagingValidation {
  private readonly directory: string
  private readonly artifactDirectories: ReadonlySet<string>
  private readonly projectImportDirectory: string | undefined
  private readonly fileSystem: ImageReferenceStagingFileSystem
  private readonly lookupArtifact: ((artifactId: string) => MaybePromise<ImageArtifact | undefined>) | undefined
  private readonly readArtifact: ((artifact: ImageArtifact) => Promise<Uint8Array>) | undefined

  constructor(options: ImageReferenceStagingValidationOptions) {
    this.directory = options.directory
    this.artifactDirectories = options.artifactDirectories
    this.projectImportDirectory = options.projectImportDirectory
    this.fileSystem = options.fileSystem
    this.lookupArtifact = options.lookupArtifact
    this.readArtifact = options.readArtifact
  }

  async validateBytes(input: { bytes: Uint8Array; mimeType: string }): Promise<ValidatedImageBinary> {
    try {
      return await validateImageBinary(Buffer.from(input.bytes), {
        maxBytes: MAX_IMAGE_BINARY_BYTES,
        maxPixels: MAX_IMAGE_DECODED_PIXELS,
        expectedMimeType: input.mimeType,
      })
    } catch (error) {
      throw mapImageReferenceValidationError(error)
    }
  }

  async validatePath(path: string): Promise<ValidatedImageReferenceInput> {
    try {
      const info = await this.fileSystem.lstat(path)
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new ImageReferenceStagingServiceError('image_reference_path_invalid')
      }
      const bytes = await this.fileSystem.readFile(path)
      const validated = await validateImageBinary(bytes, {
        maxBytes: MAX_IMAGE_BINARY_BYTES,
        maxPixels: MAX_IMAGE_DECODED_PIXELS,
      })
      return { name: basename(path), validated }
    } catch (error) {
      if (error instanceof ImageReferenceStagingServiceError) throw error
      if (error instanceof ImageBinaryValidationError) throw mapImageReferenceValidationError(error)
      throw new ImageReferenceStagingServiceError('image_reference_path_invalid')
    }
  }

  async readOwnedArtifact(artifact: ImageArtifact): Promise<ValidatedImageBinary> {
    try {
      return await this.readAndValidateOwnedArtifact(artifact)
    } catch (error) {
      if (error instanceof ImageReferenceStagingServiceError) throw error
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
  }

  async validateOwnedEntry(entry: StagedReferenceEntry): Promise<{ filePath: string }> {
    const expectedName = `${entry.referenceId}.${extensionForImageReferenceMime(entry.mimeType)}`
    if (entry.fileName !== expectedName || !OWNED_IMAGE_REFERENCE_FILE_PATTERN.test(entry.fileName)) {
      throw new ImageReferenceStagingServiceError('image_reference_tampered')
    }
    const filePath = resolve(this.directory, entry.fileName)
    if (dirname(filePath) !== this.directory) {
      throw new ImageReferenceStagingServiceError('image_reference_tampered')
    }
    let bytes: Buffer
    try {
      const info = await this.fileSystem.lstat(filePath)
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new ImageReferenceStagingServiceError('image_reference_tampered')
      }
      bytes = await this.fileSystem.readFile(filePath)
    } catch (error) {
      if (error instanceof ImageReferenceStagingServiceError) throw error
      throw new ImageReferenceStagingServiceError('image_reference_tampered')
    }
    try {
      if (bytes.byteLength !== entry.size || hashImageReferenceBytes(bytes) !== entry.contentHash) {
        throw new ImageReferenceStagingServiceError('image_reference_tampered')
      }
      const validated = await validateImageBinary(bytes, {
        maxBytes: MAX_IMAGE_BINARY_BYTES,
        maxPixels: MAX_IMAGE_DECODED_PIXELS,
        expectedMimeType: entry.mimeType,
      })
      if (validated.sizeBytes !== entry.size || validated.width !== entry.width || validated.height !== entry.height) {
        throw new ImageReferenceStagingServiceError('image_reference_tampered')
      }
      return { filePath }
    } catch {
      throw new ImageReferenceStagingServiceError('image_reference_tampered')
    }
  }

  private async isProjectImportPath(filePath: string): Promise<boolean> {
    const root = this.projectImportDirectory
    const workspace = dirname(filePath)
    if (!root || dirname(workspace) !== root || !IMAGE_REFERENCE_UUID_PATTERN.test(basename(workspace))) return false
    // Both directory levels and the actual resolved path must remain inside the
    // configured Main root. A canonical database row cannot authorize a junction.
    for (const directory of [root, workspace]) {
      const info = await this.fileSystem.lstat(directory)
      if (!info.isDirectory() || info.isSymbolicLink()) return false
    }
    const normalize = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
    return (
      normalize(await realpath(root)) === normalize(root) && normalize(await realpath(filePath)) === normalize(filePath)
    )
  }

  private async isRetainedLocalPromotionPath(filePath: string): Promise<boolean> {
    const root = dirname(filePath)
    if (!this.artifactDirectories.has(root)) return false
    const info = await this.fileSystem.lstat(root)
    if (!info.isDirectory() || info.isSymbolicLink()) return false
    const normalize = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
    return (
      normalize(await realpath(root)) === normalize(root) && normalize(await realpath(filePath)) === normalize(filePath)
    )
  }

  private async readAndValidateOwnedArtifact(artifact: ImageArtifact): Promise<ValidatedImageBinary> {
    if (this.artifactDirectories.size === 0 || !this.lookupArtifact || !this.readArtifact) {
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
    const canonical = await this.lookupArtifact(artifact.id)
    const localPromotion = canonical !== undefined && isRetainedLocalPromotedImageArtifact(canonical)
    if (
      !canonical ||
      canonical.id !== artifact.id ||
      (!IMAGE_REFERENCE_UUID_PATTERN.test(canonical.id) && !localPromotion)
    ) {
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
    const expectedName = `${canonical.id}.${extensionForImageReferenceMime(canonical.mimeType)}`
    const canonicalPath = resolve(canonical.filePath)
    if (
      (localPromotion
        ? !(await this.isRetainedLocalPromotionPath(canonicalPath))
        : !this.artifactDirectories.has(dirname(canonicalPath)) && !(await this.isProjectImportPath(canonicalPath))) ||
      basename(canonicalPath) !== expectedName ||
      (!OWNED_IMAGE_REFERENCE_FILE_PATTERN.test(expectedName) && !localPromotion)
    ) {
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
    const info = await this.fileSystem.lstat(canonicalPath)
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
    const bytes = Buffer.from(await this.readArtifact(canonical))
    const validated = await validateImageBinary(bytes, {
      maxBytes: MAX_IMAGE_BINARY_BYTES,
      maxPixels: MAX_IMAGE_DECODED_PIXELS,
      expectedMimeType: canonical.mimeType,
    })
    if (
      canonical.sizeBytes !== validated.sizeBytes ||
      canonical.contentHash !== hashImageReferenceBytes(validated.bytes) ||
      (canonical.width !== undefined && canonical.width !== validated.width) ||
      (canonical.height !== undefined && canonical.height !== validated.height)
    ) {
      throw new ImageReferenceStagingServiceError('image_artifact_invalid')
    }
    return validated
  }
}
