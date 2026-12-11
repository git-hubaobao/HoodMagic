import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import sharp from 'sharp'

import type {
  ImageArtifact,
  ImageTask,
  ResolvedImageReferenceInput,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'

import type { ImageReferenceStagingServiceOptions, MaybePromise } from './imageReferenceStagingContracts'
import { ImageReferenceStagingServiceError } from './imageReferenceStagingErrors'
import { IMAGE_REFERENCE_UUID_PATTERN, type StagedReferenceEntry } from './imageReferenceStagingIndex'
import { ImageReferenceStagingPersistence } from './imageReferenceStagingPersistence'
import { toControlledStagedImagePreviewUrl } from './registerImageArtifactProtocol'
import {
  extensionForImageReferenceMime,
  hashImageReferenceBytes,
  ImageReferenceStagingValidation,
  type ValidatedImageReferenceInput,
} from './imageReferenceStagingValidation'

export type { ImageReferenceStagingServiceOptions } from './imageReferenceStagingContracts'
export { ImageReferenceStagingServiceError } from './imageReferenceStagingErrors'

const TTL_MS = 1_800_000
const MAX_ID_ATTEMPTS = 16

const cloneEntry = (entry: StagedReferenceEntry): StagedReferenceEntry => ({ ...entry })

export class ImageReferenceStagingService {
  private readonly persistence: ImageReferenceStagingPersistence
  private readonly validation: ImageReferenceStagingValidation
  private readonly now: () => number
  private readonly createId: () => string
  private readonly readDraftReferenceIds: () => MaybePromise<readonly string[]>
  private readonly readTasks: () => MaybePromise<readonly ImageTask[]>
  private readonly previewCache = new Map<string, Readonly<{ bytes: Uint8Array; mimeType: 'image/webp'; contentHash: string }>>()

  constructor(options: ImageReferenceStagingServiceOptions) {
    if (!options || typeof options.directory !== 'string' || options.directory.length === 0) {
      throw new TypeError('Image reference staging directory is required.')
    }
    this.persistence = new ImageReferenceStagingPersistence(options)
    this.validation = new ImageReferenceStagingValidation({
      directory: this.persistence.directory,
      artifactDirectories: new Set([
        ...(typeof options.artifactDirectory === 'string' && options.artifactDirectory.length > 0
          ? [resolve(options.artifactDirectory)]
          : []),
        ...(options.additionalArtifactDirectories ?? [])
          .filter((directory) => typeof directory === 'string' && directory.length > 0)
          .map((directory) => resolve(directory)),
      ]),
      ...(options.projectImportDirectory ? {projectImportDirectory: resolve(options.projectImportDirectory)} : {}),
      fileSystem: this.persistence.fileSystem,
      ...(options.lookupArtifact ? { lookupArtifact: options.lookupArtifact } : {}),
      ...(options.readArtifact ? { readArtifact: options.readArtifact } : {}),
    })
    this.now = options.now ?? Date.now
    this.createId = options.createId ?? randomUUID
    this.readDraftReferenceIds = options.readDraftReferenceIds ?? (() => [])
    this.readTasks = options.readTasks ?? (() => [])
  }

  async stageBytes(input: {
    name: string
    mimeType: string
    bytes: Uint8Array
  }): Promise<StagedImageReferencePublicDto> {
    const validated = await this.validation.validateBytes(input)
    return this.stageValidated(typeof input.name === 'string' ? input.name : '', validated)
  }

  async stagePaths(paths: readonly string[]): Promise<StagedImageReferencePublicDto[]> {
    const validatedInputs: ValidatedImageReferenceInput[] = []
    for (const path of paths) validatedInputs.push(await this.validation.validatePath(path))
    return this.stageValidatedBatch(validatedInputs)
  }

  async stageArtifact(artifact: ImageArtifact): Promise<StagedImageReferencePublicDto> {
    const validated = await this.validation.readOwnedArtifact(artifact)
    return this.stageValidated(`${artifact.id}.${extensionForImageReferenceMime(validated.mimeType)}`, validated)
  }

  /** Copy an existing retained handle; callers supply IDs taken from a Main-owned historical task. */
  async restageHistoricalReference(referenceId: string): Promise<StagedImageReferencePublicDto> {
    await this.persistence.ensureDirectory()
    const input = await this.persistence.runExclusive(async () => {
      const entry = (await this.persistence.readIndex(false)).entries[referenceId]
      if (!entry) throw new ImageReferenceStagingServiceError('image_reference_unknown')
      const { filePath } = await this.validation.validateOwnedEntry(entry)
      return { name: entry.name, mimeType: entry.mimeType, bytes: await this.persistence.fileSystem.readFile(filePath) }
    })
    return this.stageBytes(input)
  }

  /** Main-only immutable-history access. It neither refreshes TTL nor changes a Chat draft/lease. */
  async readHistoricalReference(referenceId: string): Promise<{
    filePath: string; name: string; mimeType: string; sizeBytes: number; contentHash: string; width: number; height: number
  }> {
    await this.persistence.ensureDirectory()
    return this.persistence.runExclusive(async () => {
      const entry = (await this.persistence.readIndex(false)).entries[referenceId]
      if (!entry) throw new ImageReferenceStagingServiceError('image_reference_unknown')
      const { filePath } = await this.validation.validateOwnedEntry(entry)
      return { filePath, name: entry.name, mimeType: entry.mimeType, sizeBytes: entry.size, contentHash: entry.contentHash, width: entry.width, height: entry.height }
    })
  }

  async readOwnedArtifact(artifact: ImageArtifact): Promise<Uint8Array> {
    return Buffer.from((await this.validation.readOwnedArtifact(artifact)).bytes)
  }

  /** Protocol-only. Recheck lifetime and owned bytes even on cache hits; reading never renews a lease/TTL. */
  async readPreview(referenceId: string): Promise<Readonly<{ bytes: Uint8Array; mimeType: 'image/webp' }> | undefined> {
    if (!IMAGE_REFERENCE_UUID_PATTERN.test(referenceId)) return undefined
    return this.persistence.runExclusive(async () => {
      try {
        const entry = (await this.persistence.readIndex(false)).entries[referenceId]
        if (!entry || (entry.expiresAt <= this.now() && !entry.leaseTaskId &&
          !(await this.readDraftReferenceIds()).includes(referenceId))) {
          this.previewCache.delete(referenceId)
          return undefined
        }
        // Reject a redirected staging root or image symlink/junction, independently of index validation.
        const { filePath } = await this.validation.validateOwnedEntry(entry)
        await this.persistence.assertOwnedPreviewPath(filePath)
        const cached = this.previewCache.get(referenceId)
        if (cached?.contentHash === entry.contentHash) return cached
        const bytes = await this.persistence.fileSystem.readFile(filePath)
        if (hashImageReferenceBytes(bytes) !== entry.contentHash) return undefined
        const preview = Object.freeze({
          bytes: await sharp(bytes).rotate().resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 }).toBuffer(),
          mimeType: 'image/webp' as const,
          contentHash: entry.contentHash,
        })
        // Bounded memory, no thumbnail files to resurrect after release or restart.
        const oldestId = this.previewCache.keys().next().value
        if (this.previewCache.size >= 32 && oldestId) this.previewCache.delete(oldestId)
        this.previewCache.set(referenceId, preview)
        return preview
      } catch {
        this.previewCache.delete(referenceId)
        return undefined
      }
    })
  }

  /** Validate retained handles against the managed index, never paths supplied by Renderer. */
  async projectChatDraftReferences(
    references: readonly StagedImageReferencePublicDto[],
    options: Readonly<{ retainForDraft?: boolean }> = {},
  ): Promise<StagedImageReferencePublicDto[]> {
    if (!references.length) return []
    await this.persistence.ensureDirectory()
    return this.persistence.runExclusive(async () => {
      const index = await this.persistence.readIndex(false)
      const retained = new Set(await this.readDraftReferenceIds())
      return Promise.all(
        references.map(async (reference) => {
          const { retention: _untrusted, previewUrl: _preview, ...unretained } = reference
          const entry = index.entries[reference.referenceId]
          if (!entry) return unretained
          try {
            await this.validation.validateOwnedEntry(entry)
            if (entry.expiresAt <= this.now() && !entry.leaseTaskId && !retained.has(entry.referenceId)) return unretained
            return { ...this.toPublicDto(entry), ...(retained.has(entry.referenceId) || options.retainForDraft ? { retention: 'chat_draft' as const } : {}) }
          } catch {
            return unretained
          }
        }),
      )
    })
  }

  /** Called after a draft replacement/deletion commits; live task leases remain owned by their task. */
  async releaseUnusedDraftReferences(referenceIds: readonly string[]): Promise<void> {
    if (!referenceIds.length) return
    await this.persistence.ensureDirectory()
    await this.persistence.runExclusive(async () => {
      const retained = new Set(await this.readDraftReferenceIds())
      const index = await this.persistence.readIndex(false)
      const entries = { ...index.entries }
      const removed: StagedReferenceEntry[] = []
      for (const id of new Set(referenceIds)) {
        const entry = entries[id]
        if (entry && !retained.has(id) && !entry.leaseTaskId) {
          removed.push(entry)
          delete entries[id]
        }
      }
      if (!removed.length) return
      await this.persistence.commitIndex({ version: 1, entries })
      for (const entry of removed) {
        this.previewCache.delete(entry.referenceId)
        await this.persistence.unlinkOwnedFile(entry.fileName)
      }
    })
  }

  async acquire(referenceIds: readonly string[], taskId: string): Promise<ResolvedImageReferenceInput[]> {
    if (typeof taskId !== 'string' || taskId.trim().length === 0) {
      throw new ImageReferenceStagingServiceError('image_task_id_invalid')
    }
    if (new Set(referenceIds).size !== referenceIds.length) {
      throw new ImageReferenceStagingServiceError('image_reference_duplicate')
    }
    await this.persistence.ensureDirectory()
    return this.persistence.runExclusive(async () => {
      const index = await this.persistence.readIndex(false)
      const now = this.now()
      const retained = new Set(await this.readDraftReferenceIds())
      const validatedEntries: Array<{ entry: StagedReferenceEntry; filePath: string }> = []
      for (const referenceId of referenceIds) {
        const entry = index.entries[referenceId]
        if (!entry) throw new ImageReferenceStagingServiceError('image_reference_unknown')
        if (entry.leaseTaskId === undefined && entry.expiresAt <= now && !retained.has(referenceId)) {
          throw new ImageReferenceStagingServiceError('image_reference_expired')
        }
        if (entry.leaseTaskId !== undefined && entry.leaseTaskId !== taskId) {
          throw new ImageReferenceStagingServiceError('image_reference_leased')
        }
        validatedEntries.push({ entry, ...(await this.validation.validateOwnedEntry(entry)) })
      }

      const nextEntries = Object.fromEntries(
        Object.entries(index.entries).map(([id, entry]) => [
          id,
          referenceIds.includes(id) ? { ...entry, leaseTaskId: taskId } : cloneEntry(entry),
        ]),
      )
      await this.persistence.commitIndex({ version: 1, entries: nextEntries })
      return validatedEntries.map(({ entry, filePath }) => ({
        source: 'staged_file',
        referenceId: entry.referenceId,
        name: entry.name,
        mimeType: entry.mimeType,
        size: entry.size,
        width: entry.width,
        height: entry.height,
        filePath,
      }))
    })
  }

  async release(referenceIds: readonly string[]): Promise<void> {
    await this.persistence.ensureDirectory()
    await this.persistence.runExclusive(async () => {
      const index = await this.persistence.readIndex(false)
      const entries = { ...index.entries }
      const retained = new Set(await this.readDraftReferenceIds())
      const removed: StagedReferenceEntry[] = []
      for (const referenceId of new Set(referenceIds)) {
        const entry = entries[referenceId]
        if (!entry || retained.has(referenceId)) continue
        if (entry.leaseTaskId !== undefined) {
          throw new ImageReferenceStagingServiceError('image_reference_leased')
        }
        removed.push(entry)
        delete entries[referenceId]
      }
      if (removed.length === 0) return
      await this.persistence.commitIndex({ version: 1, entries })
      for (const entry of removed) {
        this.previewCache.delete(entry.referenceId)
        await this.persistence.unlinkOwnedFile(entry.fileName)
      }
    })
  }

  async releaseTask(taskId: string): Promise<void> {
    if (typeof taskId !== 'string' || taskId.trim().length === 0) {
      throw new ImageReferenceStagingServiceError('image_task_id_invalid')
    }
    await this.persistence.ensureDirectory()
    await this.persistence.runExclusive(async () => {
      const index = await this.persistence.readIndex(false)
      const entries: Record<string, StagedReferenceEntry> = {}
      const retained = new Set(await this.readDraftReferenceIds())
      const removed: StagedReferenceEntry[] = []
      for (const [referenceId, entry] of Object.entries(index.entries)) {
        if (entry.leaseTaskId === taskId && retained.has(referenceId)) {
          const { leaseTaskId: _lease, ...unleased } = entry
          entries[referenceId] = unleased
        } else if (entry.leaseTaskId === taskId) removed.push(entry)
        else entries[referenceId] = cloneEntry(entry)
      }
      await this.persistence.commitIndex({ version: 1, entries })
      for (const entry of removed) {
        this.previewCache.delete(entry.referenceId)
        await this.persistence.unlinkOwnedFile(entry.fileName)
      }
    })
  }

  async recover(): Promise<void> {
    this.previewCache.clear()
    try {
      await this.persistence.ensureDirectory()
      const tasks = await this.readTasks()
      const queuedTaskIds = new Set(tasks.filter((task) => task.status === 'queued').map((task) => task.id))
      await this.persistence.runExclusive(async () => {
        const index = await this.persistence.readIndex(true)
        const now = this.now()
        const retained = new Set(await this.readDraftReferenceIds())
        const preserved: Record<string, StagedReferenceEntry> = {}
        const removedFileNames = new Set<string>()

        for (const entry of Object.values(index.entries)) {
          try {
            await this.validation.validateOwnedEntry(entry)
            const preserveLease = entry.leaseTaskId !== undefined && queuedTaskIds.has(entry.leaseTaskId)
            const preserveUnleased = entry.leaseTaskId === undefined && entry.expiresAt > now
            if (retained.has(entry.referenceId) && !preserveLease) {
              const { leaseTaskId: _lease, ...unleased } = entry
              preserved[entry.referenceId] = unleased
            } else if (preserveLease || preserveUnleased) preserved[entry.referenceId] = cloneEntry(entry)
            else removedFileNames.add(entry.fileName)
          } catch {
            removedFileNames.add(entry.fileName)
          }
        }

        await this.persistence.commitIndex({ version: 1, entries: preserved })
        for (const fileName of removedFileNames) await this.persistence.unlinkOwnedFile(fileName)
        await this.persistence.removeUnindexedOwnedFiles(
          new Set(Object.values(preserved).map((entry) => entry.fileName)),
        )
      })
    } catch (error) {
      if (error instanceof ImageReferenceStagingServiceError && error.code === 'image_reference_recovery_failed') {
        throw error
      }
      throw new ImageReferenceStagingServiceError('image_reference_recovery_failed')
    }
  }

  private async stageValidated(
    name: string,
    validated: ValidatedImageReferenceInput['validated'],
  ): Promise<StagedImageReferencePublicDto> {
    const staged = await this.stageValidatedBatch([{ name, validated }])
    const first = staged[0]
    if (!first) throw new ImageReferenceStagingServiceError('image_reference_id_generation_failed')
    return first
  }

  private async stageValidatedBatch(
    inputs: readonly ValidatedImageReferenceInput[],
  ): Promise<StagedImageReferencePublicDto[]> {
    if (inputs.length === 0) return []
    await this.persistence.ensureDirectory()
    return this.persistence.runExclusive(async () => {
      const index = await this.persistence.readIndex(false)
      const entries = Object.fromEntries(
        Object.entries(index.entries).map(([referenceId, entry]) => [referenceId, cloneEntry(entry)]),
      )
      const createdEntries: StagedReferenceEntry[] = []
      const publishedFiles = new Set<string>()
      const reservations = new Set<string>()
      try {
        for (const input of inputs) {
          const extension = extensionForImageReferenceMime(input.validated.mimeType)
          let entry: StagedReferenceEntry | undefined
          for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
            const candidate = this.createId()
            if (typeof candidate !== 'string' || !IMAGE_REFERENCE_UUID_PATTERN.test(candidate)) continue
            const canonical = candidate.toLowerCase()
            if (entries[canonical]) continue
            const reservationName = `.image-reference.${canonical}.reserve`
            const reserved = await this.persistence.publish(reservationName, new Uint8Array())
            if (reserved === 'exists') continue
            reservations.add(reservationName)

            let collidesAcrossExtensions = false
            for (const candidateExtension of ['png', 'jpg', 'webp'] as const) {
              if (await this.persistence.fileExists(`${canonical}.${candidateExtension}`)) {
                collidesAcrossExtensions = true
                break
              }
            }
            if (collidesAcrossExtensions) {
              await this.persistence.removeBestEffort(reservationName)
              reservations.delete(reservationName)
              continue
            }

            const fileName = `${canonical}.${extension}`
            const published = await this.persistence.publish(fileName, input.validated.bytes)
            if (published === 'exists') {
              await this.persistence.removeBestEffort(reservationName)
              reservations.delete(reservationName)
              continue
            }
            publishedFiles.add(fileName)
            const createdAt = this.now()
            entry = {
              referenceId: canonical,
              fileName,
              name: input.name,
              mimeType: input.validated.mimeType,
              size: input.validated.sizeBytes,
              width: input.validated.width,
              height: input.validated.height,
              contentHash: hashImageReferenceBytes(input.validated.bytes),
              createdAt,
              expiresAt: createdAt + TTL_MS,
            }
            entries[canonical] = entry
            createdEntries.push(entry)
            break
          }
          if (!entry) throw new ImageReferenceStagingServiceError('image_reference_id_generation_failed')
        }
        await this.persistence.commitIndex({ version: 1, entries })
      } catch (error) {
        for (const fileName of publishedFiles) await this.persistence.removeBestEffort(fileName)
        for (const reservationName of reservations) await this.persistence.removeBestEffort(reservationName)
        throw error
      }
      for (const reservationName of reservations) await this.persistence.removeBestEffort(reservationName)
      return createdEntries.map((entry) => this.toPublicDto(entry))
    })
  }

  private toPublicDto(entry: StagedReferenceEntry): StagedImageReferencePublicDto {
    return {
      source: 'staged_file',
      referenceId: entry.referenceId,
      name: entry.name,
      mimeType: entry.mimeType,
      size: entry.size,
      width: entry.width,
      height: entry.height,
      expiresAt: new Date(entry.expiresAt).toISOString(),
      previewUrl: toControlledStagedImagePreviewUrl(entry.referenceId),
    }
  }
}
