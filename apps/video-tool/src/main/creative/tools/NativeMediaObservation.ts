import { createHash } from 'node:crypto'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import { nativeObjectRefSchema } from '../../../shared/nativeTools/contracts'
import type { RuntimeFilePart } from '../runtime/contracts'
import { validateImageBinary } from '../../images/validateImageBinary'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { CreativeDomainInputError, validateNativeDomainSchema, type NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'

export type NativeObservationSourceRef = CreativeObjectRef | Readonly<{ kind: 'animation_render'; id: string; parentId?: string; revision?: number }>
export type NativeMediaObservationRequest = Readonly<{
  source: NativeObservationSourceRef; artifactId?: string; expectedContentHash: string
  expectedEntryRevision?: number; expectedPlacementRevision?: number
  method: 'original' | 'video_frames'; frameTimesSeconds?: readonly number[]; scope: CreativeToolScope
}>
export type NativeObservationOriginal = Readonly<{
  ref: NativeObservationSourceRef; contentHash: string; mediaKind: 'image' | 'video' | 'audio'; mimeType: string; sizeBytes: number
  readBytes?: () => Promise<Uint8Array>
  /** Main-only closure freezes the authoritative original, never an arbitrary file path. */
  sampleFrame?: (seconds: number) => Promise<Readonly<{ bytes: Uint8Array; timestamp: number }>>
}>
export type NativeObservationMedia = Readonly<{
  type: 'image' | 'audio'; mimeType: string; data: string; contentHash: string
  sourceRef: NativeObservationSourceRef; sourceHash: string; sourceRevision?: number
  method: 'original_image' | 'sampled_video_frame' | 'original_audio'; frameTimeSeconds?: number; requestedFrameTimeSeconds?: number
}>
export type NativeObservationResult = Readonly<{
  observation: Readonly<{ observationId?: string; sourceRef: NativeObservationSourceRef; sourceHash: string; sourceSizeBytes: number; method: NativeMediaObservationRequest['method']; artifactId?: string; limitations: readonly string[] }>
  media: readonly NativeObservationMedia[]
}>
const id: Schema = { type: 'string', minLength: 1, maxLength: 256 }, revision: Schema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, hash: Schema = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const sourceSchema: Schema = { ...nativeObjectRefSchema, properties: { ...nativeObjectRefSchema.properties, kind: { enum: ['generation_run', 'image_task', 'video_task', 'library_entry', 'director_export', 'animation_render'] } } }
export const nativeObservationFields: Readonly<Record<string, Schema>> = { source: sourceSchema, artifactId: id, expectedContentHash: hash, expectedEntryRevision: revision, expectedPlacementRevision: revision, method: { enum: ['original', 'video_frames'] }, frameTimesSeconds: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'number', minimum: 0, maximum: 86400 } } }
const observationObject = (properties: Readonly<Record<string, Schema>>, required: readonly string[] = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const observationSources: Readonly<Record<string, Schema>> = {
  generation_run: observationObject({ kind: { const: 'generation_run' }, id, revision }, ['kind', 'id', 'revision']),
  image_task: observationObject({ kind: { const: 'image_task' }, id, parentId: id, revision }, ['kind', 'id', 'parentId']),
  video_task: observationObject({ kind: { const: 'video_task' }, id, parentId: id, revision }, ['kind', 'id', 'parentId']),
  library_entry: observationObject({ kind: { const: 'library_entry' }, id, parentId: id, revision }, ['kind', 'id', 'parentId']),
  director_export: observationObject({ kind: { const: 'director_export' }, id, parentId: id, revision: { ...revision, minimum: 1 } }),
  animation_render: observationObject({ kind: { const: 'animation_render' }, id, parentId: id, revision: { ...revision, minimum: 1 } }),
}
const observationVariant = (kind: string, method: NativeMediaObservationRequest['method']): Schema => observationObject({
  source: observationSources[kind]!, expectedContentHash: hash, method: { const: method },
  ...(['generation_run', 'image_task'].includes(kind) ? { artifactId: id } : {}),
  ...(kind === 'library_entry' ? { expectedEntryRevision: revision, expectedPlacementRevision: revision } : {}),
  ...(method === 'video_frames' ? { frameTimesSeconds: { ...nativeObservationFields.frameTimesSeconds, uniqueItems: true } } : {}),
})
const observationVariants = [
  ['generation_run', 'original'], ['generation_run', 'video_frames'], ['image_task', 'original'],
  ['video_task', 'video_frames'], ['library_entry', 'original'], ['library_entry', 'video_frames'],
  ['director_export', 'original'], ['director_export', 'video_frames'],
  ['animation_render', 'original'], ['animation_render', 'video_frames'],
] as const
/** Complete public input: Main injects scope separately; native media kind is resolved from the original. */
export const nativeObservationInputSchema: Schema = { type: 'object', properties: nativeObservationFields, required: ['source', 'expectedContentHash', 'method'], additionalProperties: false, oneOf: observationVariants.map(([kind, method]) => observationVariant(kind, method)) }
export function validateNativeObservationInput(input: unknown): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CreativeDomainInputError('$', 'Provide an observation operation object.')
  const request = input as Record<string, unknown>, source = request.source
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new CreativeDomainInputError('$.source', 'Provide the exact native source identity.')
  const kind = (source as Record<string, unknown>).kind
  if (typeof kind !== 'string' || !Object.hasOwn(observationSources, kind)) throw new CreativeDomainInputError('$.source.kind', 'Choose a supported native original source.')
  validateNativeDomainSchema(observationSources[kind]!, source, '$.source')
  const variant = observationVariants.find(([sourceKind, method]) => sourceKind === kind && method === request.method)
  if (!variant) throw new CreativeDomainInputError('$.method', kind === 'image_task' ? 'Image tasks support original images only.' : kind === 'video_task' ? 'Video tasks require explicit bounded video frames.' : 'Choose original or video_frames according to the actual native original.')
  validateNativeDomainSchema(observationVariant(variant[0], variant[1]), input)
}
const mediaSchema: Schema = { type: 'object', properties: { type: { enum: ['image', 'audio'] }, mimeType: { enum: ['image/png', 'image/jpeg', 'image/webp', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/flac'] }, data: { type: 'string', minLength: 4, maxLength: 12 * 1024 * 1024 }, contentHash: hash, sourceRef: nativeObjectRefSchema, sourceHash: hash, sourceRevision: revision, method: { enum: ['original_image', 'sampled_video_frame', 'original_audio'] }, frameTimeSeconds: { type: 'number', minimum: 0 }, requestedFrameTimeSeconds: { type: 'number', minimum: 0 } }, required: ['type', 'mimeType', 'data', 'contentHash', 'sourceRef', 'sourceHash', 'method'], additionalProperties: false }
export const nativeObservationResultSchema: Schema = { type: 'object', properties: { observation: { type: 'object', properties: { observationId: id, sourceRef: nativeObjectRefSchema, sourceHash: hash, sourceRevision: revision, sourceSizeBytes: { type: 'integer', minimum: 1 }, method: { enum: ['original', 'video_frames'] }, artifactId: id, limitations: { type: 'array', items: { type: 'string' } } }, required: ['sourceRef', 'sourceHash', 'sourceSizeBytes', 'method', 'limitations'], additionalProperties: false }, media: { type: 'array', minItems: 1, maxItems: 4, items: mediaSchema } }, required: ['observation', 'media'], additionalProperties: false }
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const reject = (path: string, messageEn: string): never => {
  const messageZh = '无法观察这个版本的真实媒体原件，请回读对象、原件身份及支持范围。'
  throw new KnownToolRejectionError('native_observation_rejected', `${messageZh} ${messageEn}`, 'not_executed', [{ code: 'native_observation_rejected', category: 'observation', path, messageZh, messageEn, effect: 'none', recovery: 'after_reread' }])
}
/** Main-native bounded read. Observed bytes and methods remain distinct from titles, metadata and quality claims. */
export class NativeMediaObservation {
  constructor(private readonly d: {
    authorize(input: NativeMediaObservationRequest): Promise<void>
    readOriginal(input: NativeMediaObservationRequest): Promise<NativeObservationOriginal>
  }) {}
  async observe(input: NativeMediaObservationRequest): Promise<NativeObservationResult> {
    try {
      const { scope: _scope, ...publicInput } = input
      validateNativeObservationInput(publicInput)
    } catch (error) {
      if (error instanceof CreativeDomainInputError) return reject(error.path, 'Use the declared native identity, format and bounded observation parameters.')
      throw error
    }
    if (!input.source || !input.expectedContentHash || !input.method) return reject('$', 'Source, exact content hash and observation method are required.')
    if (['generation_run', 'image_task'].includes(input.source.kind) && !input.artifactId) return reject('$.artifactId', 'Select the exact output artifact; the first output is never assumed.')
    if (input.source.kind === 'library_entry' && (!input.source.parentId || input.expectedEntryRevision === undefined || input.expectedPlacementRevision === undefined)) return reject('$.source.parentId', 'An exact local library placement and both native revisions are required.')
    await this.d.authorize(input)
    const original = await this.d.readOriginal(input)
    if (original.ref.kind !== input.source.kind || original.ref.id !== input.source.id || original.ref.parentId !== input.source.parentId || input.source.revision !== undefined && original.ref.revision !== input.source.revision || original.contentHash !== input.expectedContentHash) return reject('$.expectedContentHash', 'The frozen native original or its version changed.')
    const media: NativeObservationMedia[] = [], source = { sourceRef: original.ref, sourceHash: original.contentHash, ...(original.ref.revision !== undefined ? { sourceRevision: original.ref.revision } : {}) }
    if (original.mediaKind === 'video') {
      if (input.method !== 'video_frames' || !input.frameTimesSeconds?.length || !original.sampleFrame) return reject('$.method', 'Video observation requires explicit bounded frame times; complete video or audio understanding is not implied.')
      if (new Set(input.frameTimesSeconds).size !== input.frameTimesSeconds.length) return reject('$.frameTimesSeconds', 'Choose distinct frame times.')
      for (const timestamp of input.frameTimesSeconds) {
        const frame = await original.sampleFrame(timestamp)
        if (!Number.isFinite(frame.timestamp) || frame.timestamp < 0) return reject('$.frameTimesSeconds', 'The native extractor did not establish an actual frame timestamp.')
        const checked = await validateImageBinary(frame.bytes, { maxBytes: 4 * 1024 * 1024, expectedMimeType: 'image/png' })
        media.push({ ...source, type: 'image', mimeType: checked.mimeType, data: Buffer.from(checked.bytes).toString('base64'), contentHash: digest(checked.bytes), method: 'sampled_video_frame', frameTimeSeconds: frame.timestamp, requestedFrameTimeSeconds: timestamp })
      }
    } else {
      if (input.method !== 'original' || input.frameTimesSeconds?.length || !original.readBytes || original.sizeBytes > 8 * 1024 * 1024) return reject('$.method', 'Use a supported bounded original; this call does not silently truncate or transcode media.')
      const bytes = await original.readBytes()
      if (bytes.byteLength !== original.sizeBytes || digest(bytes) !== original.contentHash || bytes.byteLength > 8 * 1024 * 1024) return reject('$.expectedContentHash', 'The actual original bytes changed or exceeded the observation limit.')
      if (original.mediaKind === 'image') {
        const checked = await validateImageBinary(bytes, { maxBytes: 8 * 1024 * 1024 })
        if (checked.mimeType !== original.mimeType) return reject('$.source', 'Image MIME does not match the native original.')
        media.push({ ...source, type: 'image', mimeType: checked.mimeType, data: Buffer.from(checked.bytes).toString('base64'), contentHash: original.contentHash, method: 'original_image' })
      } else {
        if (!['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/flac'].includes(original.mimeType)) return reject('$.source', 'This audio MIME is not supported by the native observation transport.')
        media.push({ ...source, type: 'audio', mimeType: original.mimeType, data: Buffer.from(bytes).toString('base64'), contentHash: original.contentHash, method: 'original_audio' })
      }
    }
    if (media.reduce((total, item) => total + item.data.length, 0) > 24 * 1024 * 1024) return reject('$.frameTimesSeconds', 'The observed media exceeds the bounded transport budget.')
    return { observation: { ...source, sourceSizeBytes: original.sizeBytes, method: input.method, ...(input.artifactId ? { artifactId: input.artifactId } : {}), limitations: original.mediaKind === 'video' ? ['Only the listed frames were observed; video motion and audio were not observed.'] : original.mediaKind === 'audio' ? ['Audio bytes are available to compatible MCP clients. The current assistant text/image adapter does not listen to audio.'] : [] }, media }
  }
}

/** Converts only Main-authored verified image results to the existing embedded agent attachment contract. */
export function nativeObservationRuntimeFiles(result: NativeObservationResult, supportsImages: boolean): Readonly<{ files: readonly RuntimeFilePart[]; limitations: readonly string[] }> {
  const files: RuntimeFilePart[] = [], limitations = [...result.observation.limitations]
  for (const media of result.media) {
    if (media.type !== 'image') { limitations.push('This runtime receives an audio reference as text metadata; it has not heard the audio.'); continue }
    if (!supportsImages) { limitations.push('The selected runtime model does not support image input; no visual observation was delivered to it.'); continue }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(media.mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/u.test(media.data) || digest(Buffer.from(media.data, 'base64')) !== media.contentHash) throw new Error('native_observation_runtime_media_invalid')
    files.push({ type: 'file', mime: media.mimeType as RuntimeFilePart['mime'], url: `data:${media.mimeType};base64,${media.data}`, filename: `${media.method}-${media.contentHash.slice(0, 12)}` })
  }
  return { files, limitations: [...new Set(limitations)] }
}
