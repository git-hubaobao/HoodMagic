import { createHash } from 'node:crypto'

import type { AssetItem } from '@hoodmagic/video-core'
import { parseBuffer } from 'music-metadata'

import { downloadSafeRemoteImage } from '../../../images/safeRemoteImageDownload'
import type { AudioArtifactStore, StoredAudioArtifact } from './AudioArtifactStore'
import { AudioBinaryValidator, type ValidatedAudioMetadata } from './AudioBinaryValidator'

const MAX_REMOTE_AUDIO_BYTES = 10 * 1024 * 1024
const HASH = /^[a-f0-9]{64}$/u

type SupportedAudioFormat = 'mp3' | 'opus' | 'wav'
type SupportedAudioMimeType = 'audio/mpeg' | 'audio/ogg' | 'audio/wav'

const expectedMimeType = (format: SupportedAudioFormat): SupportedAudioMimeType =>
  format === 'mp3' ? 'audio/mpeg' : format === 'opus' ? 'audio/ogg' : 'audio/wav'

const normalizedMime = (value: string | undefined): string | undefined => value?.split(';', 1)[0]?.trim().toLowerCase()

const detectedFormat = (bytes: Uint8Array): SupportedAudioFormat | undefined => {
  if (
    bytes.byteLength >= 12 &&
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
    Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WAVE'
  ) {
    return 'wav'
  }
  if (bytes.byteLength >= 27 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'OggS') {
    const segmentCount = bytes[26]
    if (segmentCount === undefined) return undefined
    const packetOffset = 27 + segmentCount
    if (
      packetOffset + 8 <= bytes.byteLength &&
      Buffer.from(bytes.subarray(packetOffset, packetOffset + 8)).toString('ascii') === 'OpusHead'
    ) {
      return 'opus'
    }
  }
  if (
    (bytes.byteLength >= 3 && Buffer.from(bytes.subarray(0, 3)).toString('ascii') === 'ID3') ||
    (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] !== undefined && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return 'mp3'
  }
  return undefined
}

const assertAsset = (asset: AssetItem): void => {
  let url: URL
  try {
    url = new URL(asset.assetUrl)
  } catch {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  const sizeBytes = asset.sizeBytes
  if (
    asset.assetType !== 'Audio' ||
    asset.status !== 'Active' ||
    asset.sourceType !== 'remote' ||
    !HASH.test(asset.contentHash ?? '') ||
    typeof sizeBytes !== 'number' ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MAX_REMOTE_AUDIO_BYTES ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
}

const validateBytes = async (
  bytes: Uint8Array,
  declaredMimeType: string | undefined,
  parseAudioMetadata: (
    bytes: Uint8Array,
    mimeType: SupportedAudioMimeType,
  ) => Promise<Readonly<{ durationSeconds?: number }>>,
): Promise<Readonly<{ format: SupportedAudioFormat; metadata: ValidatedAudioMetadata }>> => {
  const format = detectedFormat(bytes)
  if (!format) throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  const expected = expectedMimeType(format)
  const declared = normalizedMime(declaredMimeType)
  if (declared !== undefined && declared !== expected && !(format === 'wav' && declared === 'audio/x-wav')) {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  let metadata: ValidatedAudioMetadata
  try {
    const validator = new AudioBinaryValidator({
      format,
      contentType: format === 'wav' && declared === 'audio/x-wav' ? 'audio/x-wav' : expected,
      correlationId: 'audio-asset-adoption',
    })
    validator.update(bytes)
    metadata = validator.finish()
  } catch {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  if (metadata.durationMs !== undefined) return Object.freeze({ format, metadata })
  let durationSeconds: number | undefined
  try {
    durationSeconds = (await parseAudioMetadata(bytes, expected)).durationSeconds
  } catch {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    durationSeconds > Number.MAX_SAFE_INTEGER / 1_000
  ) {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  const durationMs = Math.round(durationSeconds * 1_000)
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
    throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
  }
  return Object.freeze({ format, metadata: Object.freeze({ ...metadata, durationMs }) })
}

const materializedArtifactId = (asset: AssetItem): string =>
  `audio-adoption-${createHash('sha256').update(`${asset.id}\u0000${asset.contentHash}`).digest('hex').slice(0, 48)}`

export class AudioAssetAdoptionMaterializerError extends Error {
  constructor(readonly code: 'audio_materialization_invalid' | 'audio_materialization_unavailable') {
    super(code)
    this.name = 'AudioAssetAdoptionMaterializerError'
  }
}

export type AudioAssetAdoptionMaterializer = Readonly<{
  getMaterialized(asset: AssetItem): Promise<StoredAudioArtifact | undefined>
  materialize(asset: AssetItem): Promise<Readonly<{ url: string }>>
}>

export type AudioAssetAdoptionMaterializerDependencies = Readonly<{
  audioArtifactStore: Pick<AudioArtifactStore, 'createSink' | 'get'>
  downloadRemoteAudio?: typeof downloadSafeRemoteImage
  parseAudioMetadata?(
    bytes: Uint8Array,
    mimeType: SupportedAudioMimeType,
  ): Promise<Readonly<{ durationSeconds?: number }>>
  now?: () => string
}>

/**
 * Converts a verified remote AssetItem into a local controlled-media artifact
 * before Canvas writes an uploaded_asset baseline. Neither the remote URL nor
 * object-storage identity crosses this boundary.
 */
export class MainAudioAssetAdoptionMaterializer implements AudioAssetAdoptionMaterializer {
  private readonly downloadRemoteAudio: typeof downloadSafeRemoteImage
  private readonly parseAudioMetadata: NonNullable<AudioAssetAdoptionMaterializerDependencies['parseAudioMetadata']>
  private readonly now: () => string

  constructor(private readonly dependencies: AudioAssetAdoptionMaterializerDependencies) {
    this.downloadRemoteAudio = dependencies.downloadRemoteAudio ?? downloadSafeRemoteImage
    this.parseAudioMetadata =
      dependencies.parseAudioMetadata ??
      (async (bytes, mimeType) => {
        const parsed = await parseBuffer(bytes, mimeType, { duration: true, skipCovers: true })
        return Object.freeze(parsed.format.duration === undefined ? {} : { durationSeconds: parsed.format.duration })
      })
    this.now = dependencies.now ?? (() => new Date().toISOString())
  }

  async materialize(asset: AssetItem): Promise<Readonly<{ url: string }>> {
    assertAsset(asset)
    const sizeBytes = asset.sizeBytes
    if (sizeBytes === undefined) throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
    const existing = await this.getMaterialized(asset)
    if (existing) return this.existingLocator(existing, asset)
    const artifactId = materializedArtifactId(asset)

    let downloaded: Awaited<ReturnType<typeof downloadSafeRemoteImage>>
    try {
      downloaded = await this.downloadRemoteAudio(asset.assetUrl, { maxBytes: sizeBytes })
    } catch {
      throw new AudioAssetAdoptionMaterializerError('audio_materialization_unavailable')
    }
    const bytes = Buffer.from(downloaded.bytes)
    if (
      downloaded.finalUrl !== asset.assetUrl ||
      bytes.byteLength !== sizeBytes ||
      bytes.byteLength === 0 ||
      bytes.byteLength > MAX_REMOTE_AUDIO_BYTES ||
      createHash('sha256').update(bytes).digest('hex') !== asset.contentHash
    ) {
      throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
    }

    const validated = await validateBytes(bytes, asset.mimeType, this.parseAudioMetadata)
    const sink = await this.dependencies.audioArtifactStore.createSink({
      artifactId,
      runId: `asset-adoption-${asset.id}`,
      format: validated.format,
      contentType:
        validated.format === 'wav' && normalizedMime(asset.mimeType) === 'audio/x-wav'
          ? 'audio/x-wav'
          : expectedMimeType(validated.format),
      correlationId: `asset-adoption-${asset.id}`,
      createdAt: this.now(),
      ...(validated.metadata.durationMs === undefined ? {} : { durationMs: validated.metadata.durationMs }),
    })
    try {
      await sink.write(bytes)
      await sink.close()
      return Object.freeze({ url: sink.result().fileUrl })
    } catch {
      await sink.abort().catch(() => undefined)
      throw new AudioAssetAdoptionMaterializerError('audio_materialization_unavailable')
    }
  }

  async getMaterialized(asset: AssetItem): Promise<StoredAudioArtifact | undefined> {
    assertAsset(asset)
    const existing = await this.dependencies.audioArtifactStore
      .get(materializedArtifactId(asset))
      .catch(() => undefined)
    if (!existing) return undefined
    this.existingLocator(existing, asset)
    return existing
  }

  private existingLocator(existing: StoredAudioArtifact, asset: AssetItem): Readonly<{ url: string }> {
    if (
      existing.contentHash !== asset.contentHash ||
      existing.sizeBytes !== asset.sizeBytes ||
      existing.mimeType !== normalizedMime(asset.mimeType)
    ) {
      throw new AudioAssetAdoptionMaterializerError('audio_materialization_invalid')
    }
    return Object.freeze({ url: existing.fileUrl })
  }
}

export const createMainAudioAssetAdoptionMaterializer = (
  dependencies: AudioAssetAdoptionMaterializerDependencies,
): AudioAssetAdoptionMaterializer => new MainAudioAssetAdoptionMaterializer(dependencies)
