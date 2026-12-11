import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  activeVideoAnnotationPromptBindings,
  migrateVideoAnnotationPrompt,
  parseVideoAnnotationPrompt,
  parseVideoOperationParameters,
  type VideoAnnotationDocumentRef,
  type VideoAnnotationMaterialProjection,
  type VideoAnnotationPrompt,
  type VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import type { ChatMediaOperationDraft } from '../../../shared/ipc/chatMediaWindow'
import type { VideoAnnotationTargetSaveRequest } from '../../../shared/ipc/videoAnnotation'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'

// biome-ignore lint/suspicious/noControlCharactersInRegex: Prompt validation intentionally rejects control bytes while retaining tabs and line breaks.
const invalidPromptControlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u

export const targetFingerprint = (value: unknown): string => {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.keys(input)
              .filter((key) => (input as Record<string, unknown>)[key] !== undefined)
              .sort()
              .map((key) => [key, canonical((input as Record<string, unknown>)[key])]),
          )
        : input
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}
export const targetRecord = (input: unknown, keys?: readonly string[]): Record<string, unknown> => {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    (keys && Object.keys(input).some((key) => !keys.includes(key)))
  )
    throw new TypeError('Invalid annotation target request.')
  return input as Record<string, unknown>
}
export const targetIdentifier = (input: unknown): input is string =>
  typeof input === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/u.test(input)
export const targetSource = (input: unknown): VideoPrimarySourceIdentity => {
  const source = parseVideoOperationParameters({ primarySource: input })?.primarySource
  if (!source) throw new TypeError('Invalid annotation target source.')
  return source
}
export const targetReference = (input: unknown): VideoAnnotationDocumentRef | undefined => {
  if (input === undefined) return undefined
  const reference = parseVideoOperationParameters({ annotationDocument: input })?.annotationDocument
  if (!reference) throw new TypeError('Invalid annotation target document.')
  return reference
}
export function parseAnnotationTargetSave(input: unknown): VideoAnnotationTargetSaveRequest {
  const value = targetRecord(input, [
    'operationId',
    'expectedAnnotationDocument',
    'annotation',
    'prompt',
    'annotationPrompt',
    'expectedPrompt',
    'expectedAnnotationPrompt',
  ])
  if (!targetIdentifier(value.operationId)) throw new TypeError('Invalid annotation target operation.')
  const annotation = targetRecord(value.annotation, ['source', 'previous', 'keyframes', 'editRange', 'schemaVersion'])
  if (annotation.schemaVersion !== undefined && annotation.schemaVersion !== 3)
    throw new TypeError('Invalid annotation document schema.')
  targetSource(annotation.source)
  if (!Array.isArray(annotation.keyframes) || annotation.keyframes.length > 30)
    throw new TypeError('Invalid annotation target frames.')
  const expected = targetReference(value.expectedAnnotationDocument)
  if (!isDeepStrictEqual(targetReference(annotation.previous), expected))
    throw new TypeError('Invalid annotation target base version.')
  for (const field of ['prompt', 'expectedPrompt'])
    if (
      value[field] !== undefined &&
      (typeof value[field] !== 'string' ||
        (value[field] as string).length > 32000 ||
        invalidPromptControlCharacters.test(value[field] as string))
    )
      throw new TypeError('Invalid annotation target prompt.')
  for (const field of ['annotationPrompt', 'expectedAnnotationPrompt'])
    if (value[field] !== undefined && !parseVideoAnnotationPrompt(value[field]))
      throw new TypeError('Invalid annotation target prompt bindings.')
  if (
    (value.prompt !== undefined || value.annotationPrompt !== undefined) &&
    (typeof value.prompt !== 'string' ||
      value.annotationPrompt === undefined ||
      typeof value.expectedPrompt !== 'string')
  )
    throw new TypeError('A unified annotation save requires prompt, bindings and the captured prompt baseline.')
  return structuredClone(input) as VideoAnnotationTargetSaveRequest
}
export function parseCanvasAnnotationTargetSave(
  input: unknown,
): import('../../../shared/ipc/videoAnnotation').CanvasVideoAnnotationTargetSaveRequest {
  const value = targetRecord(input, [
    'operationId',
    'expectedAnnotationDocument',
    'annotation',
    'saveAsNew',
    'prompt',
    'annotationPrompt',
    'expectedPrompt',
    'expectedAnnotationPrompt',
  ])
  if (value.saveAsNew !== undefined && typeof value.saveAsNew !== 'boolean')
    throw new TypeError('Invalid Canvas annotation new-target intent.')
  const { saveAsNew: _saveAsNew, ...fields } = value
  const request = parseAnnotationTargetSave(fields)
  return { ...request, ...(value.saveAsNew === true ? { saveAsNew: true } : {}) }
}
export function parseLocalVideoOperationDraft(
  input: unknown,
  source: VideoPrimarySourceIdentity,
): ChatMediaOperationDraft {
  const draft = targetRecord(input, [
    'source',
    'modelConfigId',
    'prompt',
    'duration',
    'resolution',
    'aspectRatio',
    'outputFormat',
    'direction',
    'referenceAssetIds',
    'attachments',
    'annotationDocument',
    'annotationPrompt',
    'editRange',
    'generateAudio',
    'watermark',
    'cameraFixed',
    'seed',
    'enableWebSearch',
    'returnLastFrame',
    'providerResources',
    'officialRegistrations',
    'bailian',
    'kling',
  ])
  if (
    !isDeepStrictEqual(targetSource(draft.source), source) ||
    typeof draft.modelConfigId !== 'string' ||
    draft.modelConfigId.length > 256 ||
    typeof draft.prompt !== 'string' ||
    draft.prompt.length > 32000 ||
    invalidPromptControlCharacters.test(draft.prompt) ||
    !Number.isFinite(draft.duration) ||
    !['360p', '480p', '540p', '720p', '768p', '1080p', '2k', '4k'].includes(draft.resolution as string) ||
    !['mp4', 'mov'].includes(draft.outputFormat as string) ||
    !['forward', 'backward'].includes(draft.direction as string) ||
    (draft.aspectRatio !== undefined &&
      !['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'].includes(draft.aspectRatio as string))
  )
    throw new TypeError('Invalid local video operation draft.')
  if (
    !parseVideoOperationParameters({
      primarySource: source,
      providerResources: draft.providerResources,
      officialRegistrations: draft.officialRegistrations,
      bailian: draft.bailian,
      kling: draft.kling,
      annotationDocument: draft.annotationDocument,
      annotationPrompt: draft.annotationPrompt,
      editRange: draft.editRange,
      outputFormat: draft.outputFormat,
    })
  )
    throw new TypeError('Invalid local video operation fields.')
  if (
    draft.referenceAssetIds !== undefined &&
    (!Array.isArray(draft.referenceAssetIds) ||
      draft.referenceAssetIds.length > 32 ||
      draft.referenceAssetIds.some((id) => !targetIdentifier(id)) ||
      new Set(draft.referenceAssetIds).size !== draft.referenceAssetIds.length)
  )
    throw new TypeError('Invalid local video operation references.')
  if (draft.attachments !== undefined) {
    if (!Array.isArray(draft.attachments) || draft.attachments.length > 16)
      throw new TypeError('Invalid local video operation attachments.')
    for (const value of draft.attachments) {
      const item = targetRecord(value, value?.kind === 'web_link' ? ['kind', 'url'] : ['kind', 'assetId'])
      if (item.kind === 'document_asset' && targetIdentifier(item.assetId)) continue
      if (item.kind !== 'web_link' || typeof item.url !== 'string' || item.url.length > 2048)
        throw new TypeError('Invalid local video operation attachment.')
      const url = new URL(item.url)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
        throw new TypeError('Invalid local video operation link.')
    }
  }
  for (const field of ['generateAudio', 'watermark', 'cameraFixed', 'enableWebSearch', 'returnLastFrame'])
    if (draft[field] !== undefined && typeof draft[field] !== 'boolean')
      throw new TypeError('Invalid local video option.')
  if (draft.seed !== undefined && (!Number.isSafeInteger(draft.seed) || Number(draft.seed) < -1))
    throw new TypeError('Invalid local video seed.')
  return structuredClone(input) as ChatMediaOperationDraft
}

/** Projection facts were rendered and verified by Main; no renderer preview URL is consulted. */
export function migrateProjectedVideoAnnotationPrompt(
  prompt: string,
  reference: VideoAnnotationDocumentRef | undefined,
  materials: readonly VideoAnnotationMaterialProjection[],
  annotationPrompt?: VideoAnnotationPrompt,
) {
  return migrateVideoAnnotationPrompt(
    prompt,
    reference
      ? {
          schemaVersion: 2,
          reference,
          source: { kind: 'asset', assetId: 'projection-only' },
          keyframes: materials.map((material) => ({
            entryId: material.entryId,
            description: material.description,
            objects: [],
            frame: {
              id: material.frameId,
              sourceRevision: reference.sourceRevision,
              timestamp: material.timestamp,
              requestedTimestamp: material.timestamp,
              width: 1,
              height: 1,
              durationSeconds: material.timestamp,
              previewUrl: '',
            },
          })),
        }
      : undefined,
    annotationPrompt,
  )
}
export function validateAnnotationPromptMaterials(
  prompt: string,
  annotationPrompt: VideoAnnotationPrompt,
  reference: VideoAnnotationDocumentRef | undefined,
  materials: readonly VideoAnnotationMaterialProjection[],
): void {
  for (const binding of activeVideoAnnotationPromptBindings(prompt, annotationPrompt)) {
    const matched = materials.filter((material) => material.entryId === binding.entryId)
    if (
      !reference ||
      binding.sourceRevision !== reference.sourceRevision ||
      matched.length !== 1 ||
      matched[0]!.frameId !== binding.frameId ||
      matched[0]!.timestamp !== binding.timestamp
    )
      throw new TypeError('The video annotation prompt binding does not match its verified frame.')
  }
}
export function assertAnnotationPromptBaseline(
  request: VideoAnnotationTargetSaveRequest,
  draft: { prompt?: string; annotationPrompt?: VideoAnnotationPrompt; annotationDocument?: VideoAnnotationDocumentRef },
  materials: readonly VideoAnnotationMaterialProjection[],
): void {
  if (request.prompt === undefined) return
  const current = migrateProjectedVideoAnnotationPrompt(
    draft.prompt ?? '',
    draft.annotationDocument,
    materials,
    draft.annotationPrompt,
  )
  const legacyBaseline = request.expectedAnnotationPrompt === undefined && draft.annotationPrompt === undefined
  const promptMatches =
    current.prompt === request.expectedPrompt || (legacyBaseline && (draft.prompt ?? '') === request.expectedPrompt)
  if (
    !promptMatches ||
    (request.expectedAnnotationPrompt !== undefined &&
      !isDeepStrictEqual(current.annotationPrompt, request.expectedAnnotationPrompt))
  )
    throw Object.assign(
      Error('The video editing prompt changed. Your edits are retained; load the latest prompt version.'),
      { code: 'annotation_target_conflict' },
    )
  // An explicitly captured absence is a baseline too, except for a legacy read projection.
  if (request.expectedAnnotationPrompt === undefined && draft.annotationPrompt !== undefined)
    throw Object.assign(
      Error('The video editing prompt bindings changed. Your edits are retained; load the latest prompt version.'),
      { code: 'annotation_target_conflict' },
    )
}
export const emptyVideoOperationDraft = (source: VideoPrimarySourceIdentity): ChatMediaOperationDraft => ({
  source,
  modelConfigId: '',
  prompt: '',
  duration: -1,
  resolution: '720p',
  aspectRatio: 'adaptive',
  outputFormat: 'mp4',
  direction: 'forward',
})
export const nextTargetRevision = (value: number): number => {
  if (!Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER)
    throw Error('The saved draft revision is invalid.')
  return value + 1
}
/** An async transaction may checkpoint prepared resources before committing a target.
 * No document is announced as saved until its owning business record is committed. */
export type AnnotationJournalAccess<T> = { read(): Promise<T | undefined>; write(value: T): Promise<void> }
export type AnnotationJournalStore<T> = {
  list?(): Promise<readonly T[]>
  transaction<R>(key: string, action: (access: AnnotationJournalAccess<T>) => Promise<R>): Promise<R>
}
export function createAnnotationJournalStore<T>(
  directory: string,
  validate: (value: unknown) => T,
): AnnotationJournalStore<T> {
  const store: AnnotationJournalStore<T> = {
    transaction: (key, action) => {
      if (!/^[a-f0-9]{64}$/u.test(key)) throw Error('Invalid annotation journal identity.')
      const file = join(directory, `${key}.json`)
      return serializeJsonPathOperation(file, () =>
        action({
          read: async () => {
            const info = await lstat(file).catch((error: unknown) => {
              if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined
              throw error
            })
            if (!info) return undefined
            if (!info.isFile() || info.isSymbolicLink()) throw Error('The annotation journal is unavailable.')
            return validate(JSON.parse((await readBoundedRegularFile(file, 16 * 1024 * 1024)).toString('utf8')))
          },
          write: async (value) => {
            validate(value)
            await mkdir(directory, { recursive: true })
            if ((await lstat(directory)).isSymbolicLink()) throw Error('Invalid annotation journal directory.')
            await atomicWriteJson(file, value)
          },
        }),
      )
    },
  }
  store.list = async () => {
    const files = await readdir(directory).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return []
      throw error
    })
    const values: T[] = []
    for (const file of files)
      if (/^[a-f0-9]{64}\.json$/u.test(file)) {
        const value = await store.transaction(file.slice(0, 64), (access) => access.read())
        if (value) values.push(value)
      }
    return values
  }
  return store
}

/** Closed public diagnostics; never forward file-system/provider exception text. */
export function annotationTargetPublicError(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : ''
  if (
    [
      'The Chat annotations changed. Your edits are retained; load the latest annotation version.',
      'The Canvas annotations changed. Your edits are retained; load the latest version.',
      'The Chat editing draft changed. Reload the current draft before saving.',
      'The Canvas annotation target changed repeatedly. Retry after other edits finish.',
      'The Canvas primary source binding changed. Your annotations are retained.',
      'The Canvas editing target source changed.',
      'The video editing prompt changed. Your edits are retained; load the latest prompt version.',
      'The video editing prompt bindings changed. Your edits are retained; load the latest prompt version.',
    ].includes(message)
  )
    return 'annotation_target_conflict: 保存目标已变化，请载入最新标注后重试；当前编辑仍保留。 The target changed; reload the latest annotations. Your edits are retained.'
  if (
    [
      'The saved Canvas editing target was removed. It will not be recreated automatically.',
      'The Canvas editing target was removed. Your annotations are retained.',
      'The originating Canvas node was removed.',
    ].includes(message)
  )
    return 'annotation_target_missing: 原编辑节点已删除，当前编辑仍保留，不会自动重建节点。 The target was removed; edits are retained and no node is recreated.'
  if (
    [
      'An annotation operation cannot be reused with different input.',
      'An annotation save operation cannot be reused with different input.',
      'A draft operation cannot be reused with different input.',
    ].includes(message)
  )
    return 'annotation_operation_conflict: 同一保存操作不能包含不同内容，请保留当前内容并重新保存。 The save operation contains different content.'
  if (
    [
      'The fixed Canvas video changed. Your annotations are retained.',
      'The video original changed during save.',
      'The original video changed during save.',
      'The Canvas original changed during save.',
      'The video source changed. Your draft has not been overwritten.',
    ].includes(message)
  )
    return 'annotation_source_changed: 原视频已变化，请重新打开正确原件；当前编辑仍保留。 The original video changed; edits are retained.'
  return undefined
}
