import { createHash, randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import {
  MAX_IMAGE_BINARY_BYTES,
  type ValidatedImageBinary,
  type ValidatedImageMimeType,
  validateImageBinary,
} from '../../../images/validateImageBinary'

const INPUT_ID_PATTERN = /^[a-f0-9]{64}$/u

const extensionByMimeType: Readonly<Record<ValidatedImageMimeType, string>> = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
})

export type ManagedImageInputDescriptor = Readonly<{
  inputId: string
  contentHash: string
  contentIdentity: string
  mimeType: ValidatedImageMimeType
  width: number
  height: number
  sizeBytes: number
}>

/**
 * A Main-process-only view of validated, content-addressed image bytes.
 * This intentionally contains no provider, task, URL, or credential data.
 */
export type ManagedImageInputContent = Readonly<{
  descriptor: ManagedImageInputDescriptor
  filePath: string
  bytes: Uint8Array
}>

type ManagedImageInputStoreErrorCode =
  | 'managed_image_input_invalid'
  | 'managed_image_input_descriptor_shape_invalid'
  | 'managed_image_input_descriptor_identity_invalid'
  | 'managed_image_input_descriptor_metadata_invalid'
  | 'managed_image_input_missing'
  | 'managed_image_input_tampered'
  | 'managed_image_input_write_failed'

export class ManagedImageInputStoreError extends Error {
  constructor(
    readonly code: ManagedImageInputStoreErrorCode,
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'ManagedImageInputStoreError'
  }
}

const isAlreadyExistsError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST'

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

const requireInputId = (value: string): string => {
  if (!INPUT_ID_PATTERN.test(value)) throw new ManagedImageInputStoreError('managed_image_input_invalid')
  return value
}

const descriptorFor = (validated: ValidatedImageBinary, contentHash: string): ManagedImageInputDescriptor =>
  Object.freeze({
    inputId: contentHash,
    contentHash,
    contentIdentity: `sha256:${contentHash}`,
    mimeType: validated.mimeType,
    width: validated.width,
    height: validated.height,
    sizeBytes: validated.sizeBytes,
  })

const descriptorKeys = new Set([
  'inputId',
  'contentHash',
  'contentIdentity',
  'mimeType',
  'width',
  'height',
  'sizeBytes',
])

const assertDescriptor = (value: unknown): ManagedImageInputDescriptor => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ManagedImageInputStoreError('managed_image_input_descriptor_shape_invalid')
  }
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some((key) => !descriptorKeys.has(key))) {
    throw new ManagedImageInputStoreError('managed_image_input_descriptor_shape_invalid')
  }
  if (
    typeof candidate.inputId !== 'string' ||
    !INPUT_ID_PATTERN.test(candidate.inputId) ||
    candidate.contentHash !== candidate.inputId ||
    candidate.contentIdentity !== `sha256:${candidate.inputId}`
  ) {
    throw new ManagedImageInputStoreError('managed_image_input_descriptor_identity_invalid')
  }
  if (
    typeof candidate.mimeType !== 'string' ||
    !Object.hasOwn(extensionByMimeType, candidate.mimeType) ||
    !Number.isSafeInteger(candidate.width) ||
    (candidate.width as number) <= 0 ||
    !Number.isSafeInteger(candidate.height) ||
    (candidate.height as number) <= 0 ||
    !Number.isSafeInteger(candidate.sizeBytes) ||
    (candidate.sizeBytes as number) <= 0 ||
    (candidate.sizeBytes as number) > MAX_IMAGE_BINARY_BYTES
  ) {
    throw new ManagedImageInputStoreError('managed_image_input_descriptor_metadata_invalid')
  }
  return value as ManagedImageInputDescriptor
}

const assertRegularFile = (stats: Stats): void => {
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size <= 0 || stats.size > MAX_IMAGE_BINARY_BYTES) {
    throw new ManagedImageInputStoreError('managed_image_input_tampered')
  }
}

const sameFileIdentity = (left: Stats, right: Stats): boolean =>
  left.dev === right.dev && left.ino === right.ino && left.size === right.size

const sameFileSnapshot = (left: Stats, right: Stats): boolean =>
  sameFileIdentity(left, right) && left.mtimeMs === right.mtimeMs

const isContainedPath = (root: string, candidate: string): boolean => {
  const path = relative(root, candidate)
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
}

export class ManagedImageInputStore {
  private readonly dataDirectory: string
  readonly directory: string

  constructor(dataDirectory: string) {
    this.dataDirectory = resolve(dataDirectory)
    this.directory = resolve(this.dataDirectory, 'generation-v2', 'image-inputs')
  }

  async put(
    bytes: Uint8Array,
    options: Readonly<{ expectedMimeType?: string }> = {},
  ): Promise<ManagedImageInputDescriptor> {
    let validated: ValidatedImageBinary
    try {
      validated = await validateImageBinary(bytes, {
        maxBytes: MAX_IMAGE_BINARY_BYTES,
        ...(options.expectedMimeType ? { expectedMimeType: options.expectedMimeType } : {}),
      })
    } catch (error) {
      throw new ManagedImageInputStoreError('managed_image_input_invalid', { cause: error })
    }
    const contentHash = createHash('sha256').update(validated.bytes).digest('hex')
    const descriptor = descriptorFor(validated, contentHash)
    await this.ensureAnchoredDirectory()
    const targetPath = this.pathFor(descriptor)
    try {
      await this.assertStored(descriptor)
      return descriptor
    } catch (error) {
      if (!(error instanceof ManagedImageInputStoreError) || error.code !== 'managed_image_input_missing') throw error
    }

    const temporaryPath = join(this.directory, `.${contentHash}.${randomUUID()}.tmp`)
    let handle: Awaited<ReturnType<typeof open>> | undefined
    try {
      handle = await open(temporaryPath, 'wx', 0o600)
      await handle.writeFile(validated.bytes)
      await handle.sync()
      await handle.close()
      handle = undefined
      try {
        await link(temporaryPath, targetPath)
      } catch (error) {
        if (!isAlreadyExistsError(error)) throw error
      }
      await this.assertStored(descriptor)
      return descriptor
    } catch (error) {
      throw error instanceof ManagedImageInputStoreError
        ? error
        : new ManagedImageInputStoreError('managed_image_input_write_failed', { cause: error })
    } finally {
      if (handle) await handle.close().catch(() => undefined)
      await unlink(temporaryPath).catch(() => undefined)
    }
  }

  async read(descriptor: ManagedImageInputDescriptor): Promise<Uint8Array> {
    const checked = assertDescriptor(descriptor)
    const content = await this.readCandidate(checked.inputId, checked.mimeType)
    const actual = content.descriptor
    if (
      actual.contentHash !== checked.contentHash ||
      actual.contentIdentity !== checked.contentIdentity ||
      actual.mimeType !== checked.mimeType ||
      actual.width !== checked.width ||
      actual.height !== checked.height ||
      actual.sizeBytes !== checked.sizeBytes
    ) {
      throw new ManagedImageInputStoreError('managed_image_input_tampered')
    }
    return content.bytes
  }

  /**
   * Resolves only a lowercase SHA-256 address within this store. Callers get
   * a canonical contained path and bytes that have been revalidated before
   * use, rather than a path synthesized from untrusted metadata.
   */
  async resolve(contentHash: string): Promise<ManagedImageInputContent> {
    const inputId = requireInputId(contentHash)
    let tamperingError: ManagedImageInputStoreError | undefined
    for (const mimeType of Object.keys(extensionByMimeType) as ValidatedImageMimeType[]) {
      try {
        return await this.readCandidate(inputId, mimeType)
      } catch (error) {
        if (error instanceof ManagedImageInputStoreError && error.code === 'managed_image_input_missing') continue
        if (error instanceof ManagedImageInputStoreError) {
          tamperingError ??= error
          continue
        }
        throw error
      }
    }
    if (tamperingError) throw tamperingError
    throw new ManagedImageInputStoreError('managed_image_input_missing')
  }

  private async readCandidate(inputId: string, mimeType: ValidatedImageMimeType): Promise<ManagedImageInputContent> {
    const path = this.pathFor({ inputId, mimeType })
    let handle: FileHandle | undefined
    try {
      handle = await open(path, 'r')
    } catch (error) {
      throw new ManagedImageInputStoreError(
        isNotFoundError(error) ? 'managed_image_input_missing' : 'managed_image_input_tampered',
        { cause: error },
      )
    }
    try {
      const initialStats = await handle.stat()
      assertRegularFile(initialStats)
      const filePath = await this.assertOpenedPathContained(path, initialStats)
      const bytes = Buffer.allocUnsafe(initialStats.size)
      let offset = 0
      while (offset < bytes.byteLength) {
        const result = await handle.read(bytes, offset, bytes.byteLength - offset, offset)
        if (result.bytesRead <= 0) throw new ManagedImageInputStoreError('managed_image_input_tampered')
        offset += result.bytesRead
      }
      const finalStats = await handle.stat()
      if (!sameFileSnapshot(initialStats, finalStats)) {
        throw new ManagedImageInputStoreError('managed_image_input_tampered')
      }
      let validated: ValidatedImageBinary
      try {
        validated = await validateImageBinary(bytes, {
          maxBytes: MAX_IMAGE_BINARY_BYTES,
          expectedMimeType: mimeType,
        })
      } catch (error) {
        throw new ManagedImageInputStoreError('managed_image_input_tampered', { cause: error })
      }
      const actualHash = createHash('sha256').update(validated.bytes).digest('hex')
      if (actualHash !== inputId) {
        throw new ManagedImageInputStoreError('managed_image_input_tampered')
      }
      return Object.freeze({
        descriptor: descriptorFor(validated, actualHash),
        filePath,
        bytes: validated.bytes,
      })
    } catch (error) {
      throw error instanceof ManagedImageInputStoreError
        ? error
        : new ManagedImageInputStoreError('managed_image_input_tampered', { cause: error })
    } finally {
      await handle.close().catch(() => undefined)
    }
  }

  private pathFor(descriptor: Pick<ManagedImageInputDescriptor, 'inputId' | 'mimeType'>): string {
    const inputId = requireInputId(descriptor.inputId)
    const extension = extensionByMimeType[descriptor.mimeType]
    if (!extension) throw new ManagedImageInputStoreError('managed_image_input_invalid')
    const path = resolve(this.directory, `${inputId}${extension}`)
    if (
      resolve(path, '..') !== this.directory ||
      basename(path) !== `${inputId}${extension}` ||
      extname(path) !== extension
    ) {
      throw new ManagedImageInputStoreError('managed_image_input_invalid')
    }
    return path
  }

  private async assertStored(descriptor: ManagedImageInputDescriptor): Promise<void> {
    try {
      await this.read(descriptor)
    } catch (error) {
      if (error instanceof ManagedImageInputStoreError) throw error
      if (isNotFoundError(error)) throw new ManagedImageInputStoreError('managed_image_input_missing', { cause: error })
      throw new ManagedImageInputStoreError('managed_image_input_tampered', { cause: error })
    }
  }

  private async ensureAnchoredDirectory(): Promise<Readonly<{ dataDirectory: string; directory: string }>> {
    await mkdir(this.dataDirectory, { recursive: true })
    await mkdir(this.directory, { recursive: true })
    const [dataDirectory, directory] = await Promise.all([realpath(this.dataDirectory), realpath(this.directory)])
    if (!isContainedPath(dataDirectory, directory) || directory === dataDirectory) {
      throw new ManagedImageInputStoreError('managed_image_input_tampered')
    }
    return Object.freeze({ dataDirectory, directory })
  }

  private async assertOpenedPathContained(path: string, openedStats: Stats): Promise<string> {
    const anchored = await this.ensureAnchoredDirectory()
    let pathStats: Stats
    let filePath: string
    try {
      ;[pathStats, filePath] = await Promise.all([lstat(path), realpath(path)])
    } catch (error) {
      throw new ManagedImageInputStoreError(
        isNotFoundError(error) ? 'managed_image_input_missing' : 'managed_image_input_tampered',
        { cause: error },
      )
    }
    assertRegularFile(pathStats)
    if (!sameFileIdentity(openedStats, pathStats) || resolve(filePath, '..') !== anchored.directory) {
      throw new ManagedImageInputStoreError('managed_image_input_tampered')
    }
    return filePath
  }
}
