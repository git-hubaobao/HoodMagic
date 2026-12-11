import { inspectMp4Video } from '../../../assets/VideoInputMediaFacts'
import { createHash } from 'node:crypto'

import { generationArtifactOrigin, type GenerationArtifact } from '@hoodmagic/generation-core'
import { parseBuffer } from 'music-metadata'

import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { validateImageBinary } from '../../../images/validateImageBinary'
import type { AudioArtifactStore } from './AudioArtifactStore'
import { AudioBinaryValidator, type ValidatedAudioMetadata } from './AudioBinaryValidator'
import type { ProviderAudioReferenceResolver, ResolvedAudioGenerationReference } from './AudioProviderAdapter'
import {
  MAX_AUDIO_REFERENCE_COUNT,
  normalizeAudioReferencePolicy,
  type AudioReferenceMediaKind,
  type NormalizedAudioReferencePolicy,
} from './AudioReferencePolicy'

const SHA256 = /^[a-f0-9]{64}$/u
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u
const MIME_BY_AUDIO_FORMAT = Object.freeze({
  mp3: 'audio/mpeg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
} as const)
export type LocalAudioReferenceContent = Readonly<{
  mediaKind: AudioReferenceMediaKind
  filePath: string
  mimeType?: string
  contentHash?: string
  sizeBytes?: number
  durationMs?: number
}>

export type AudioReferenceResolverDependencies = Readonly<{
  audioArtifactStore: Pick<AudioArtifactStore, 'get'>
  resolveLocalAsset(assetId: string): Promise<LocalAudioReferenceContent | undefined>
  /** Main-owned immutable content; never resolved from a renderer path. */
  resolveWorkbenchContent?(contentId: string): Promise<LocalAudioReferenceContent | undefined>
  resolveGenerationArtifact?(
    input: Readonly<{ workflowId: string; runId: string; artifactId: string }>,
  ): Promise<GenerationArtifact | undefined>
  resolveVideoTransport?(candidate: LocalAudioReferenceContent, bytes: Buffer, signal: AbortSignal): Promise<string>
  resolveVideoArtifact?(artifactId: string): Promise<LocalAudioReferenceContent | undefined>
  resolveImageArtifact?(artifactId: string): Promise<LocalAudioReferenceContent | undefined>
  readBoundedFile?(filePath: string, maxBytes: number): Promise<Buffer>
  parseAudioMetadata?(
    bytes: Uint8Array,
    mimeType: 'audio/mpeg' | 'audio/ogg' | 'audio/wav' | 'audio/flac',
  ): Promise<Readonly<{ durationSeconds?: number }>>
}>

type CanonicalReferenceIdentity = Readonly<{
  source: Readonly<
    { kind: 'asset'; assetId: string } | { kind: 'generation_artifact'; artifactId: string; runId: string } | { kind: 'workbench_content'; contentId: string }
  >
  origin: 'uploaded_asset' | 'provider_generation' | 'transferred_generation' | 'legacy_static_asset'
  mediaKind: AudioReferenceMediaKind
  contentIdentity: string
  contentHash: string
  order: number
}>

export class AudioReferenceResolutionError extends Error {
  constructor(
    readonly code:
      | 'audio_reference_invalid'
      | 'audio_reference_unavailable'
      | 'audio_reference_too_large'
      | 'audio_reference_duration_invalid'
      | 'audio_reference_duration_unavailable',
  ) {
    super(code)
    this.name = 'AudioReferenceResolutionError'
  }
}

const fail = (code: AudioReferenceResolutionError['code']): never => {
  throw new AudioReferenceResolutionError(code)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const sameKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))

const requiredIdentifier = (value: unknown): string | undefined =>
  typeof value === 'string' && IDENTIFIER.test(value) ? value : undefined

const canonicalReference = (value: Readonly<Record<string, unknown>>): CanonicalReferenceIdentity => {
  const order = value.order
  if (
    !sameKeys(value, [
      'sourceNodeId',
      'sourcePortId',
      'targetPortId',
      'source',
      'origin',
      'mediaKind',
      'contentIdentity',
      'contentHash',
      'role',
      'order',
      'bindingId',
      'bindingMode',
      'edgeId',
      'assetId',
      'artifactId',
      'runId',
    ]) ||
    !isRecord(value.source) ||
    (value.mediaKind !== 'audio' && value.mediaKind !== 'image' && value.mediaKind !== 'video') ||
    typeof value.contentHash !== 'string' ||
    !SHA256.test(value.contentHash) ||
    value.contentIdentity !== `sha256:${value.contentHash}` ||
    typeof order !== 'number' ||
    !Number.isSafeInteger(order) ||
    order < 0 ||
    order > 1_000_000 ||
    (value.origin !== 'uploaded_asset' &&
      value.origin !== 'provider_generation' &&
      value.origin !== 'transferred_generation' &&
      value.origin !== 'legacy_static_asset')
  ) {
    return fail('audio_reference_invalid')
  }

  const source = value.source
  if (source.kind === 'workbench_content' && sameKeys(source, ['kind', 'contentId'])) {
    if (value.origin === 'transferred_generation') return fail('audio_reference_invalid')
    if (typeof source.contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(source.contentId) || !source.contentId.startsWith(`${value.contentHash}.`) || value.assetId !== undefined || value.artifactId !== undefined || value.runId !== undefined) return fail('audio_reference_invalid')
    return Object.freeze({ source: Object.freeze({ kind: 'workbench_content' as const, contentId: source.contentId }), origin: value.origin, mediaKind: value.mediaKind, contentIdentity: value.contentIdentity, contentHash: value.contentHash, order })
  }
  if (source.kind === 'asset' && sameKeys(source, ['kind', 'assetId'])) {
    const assetId = requiredIdentifier(source.assetId)
    if (!assetId || (value.assetId !== undefined && value.assetId !== assetId)) return fail('audio_reference_invalid')
    if (value.origin === 'provider_generation' || value.origin === 'transferred_generation') return fail('audio_reference_invalid')
    return Object.freeze({
      source: Object.freeze({ kind: 'asset' as const, assetId }),
      origin: value.origin,
      mediaKind: value.mediaKind,
      contentIdentity: value.contentIdentity,
      contentHash: value.contentHash,
      order,
    })
  }
  if (source.kind === 'generation_artifact' && sameKeys(source, ['kind', 'runId', 'artifactId'])) {
    const runId = requiredIdentifier(source.runId)
    const artifactId = requiredIdentifier(source.artifactId)
    if (
      !runId ||
      !artifactId ||
      (value.origin !== 'provider_generation' && value.origin !== 'transferred_generation') ||
      (value.runId !== undefined && value.runId !== runId) ||
      (value.artifactId !== undefined && value.artifactId !== artifactId)
    ) {
      return fail('audio_reference_invalid')
    }
    return Object.freeze({
      source: Object.freeze({ kind: 'generation_artifact' as const, runId, artifactId }),
      origin: value.origin,
      mediaKind: value.mediaKind,
      contentIdentity: value.contentIdentity,
      contentHash: value.contentHash,
      order,
    })
  }
  return fail('audio_reference_invalid')
}

const assertNotAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
}

const expectedMimeFor = (
  format: Extract<import('@hoodmagic/image-core').AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>,
): 'audio/mpeg' | 'audio/ogg' | 'audio/wav' | 'audio/flac' => MIME_BY_AUDIO_FORMAT[format]

const normalizedMime = (value: string | undefined): string | undefined => value?.split(';', 1)[0]?.trim().toLowerCase()

const audioFormatFromBytes = (
  bytes: Uint8Array,
): Extract<import('@hoodmagic/image-core').AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'> | undefined => {
  if (bytes.byteLength >= 8 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'fLaC') return 'flac'
  if (
    bytes.byteLength >= 12 &&
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' &&
    Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WAVE'
  ) {
    return 'wav'
  }
  if (
    bytes.byteLength >= 27 &&
    Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'OggS' &&
    bytes[26] !== undefined
  ) {
    const segmentCount = bytes[26]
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

const validateAudio = (
  bytes: Uint8Array,
  declaredMimeType: string | undefined,
): Readonly<{
  format: Extract<import('@hoodmagic/image-core').AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>
  metadata: ValidatedAudioMetadata
}> => {
  const format = audioFormatFromBytes(bytes)
  if (!format) return fail('audio_reference_invalid')
  const expectedMimeType = expectedMimeFor(format)
  const declared = normalizedMime(declaredMimeType)
  if (declared !== undefined && declared !== expectedMimeType && !(format === 'wav' && declared === 'audio/x-wav')) {
    return fail('audio_reference_invalid')
  }
  try {
    const validator = new AudioBinaryValidator({
      format,
      contentType: format === 'wav' && declared === 'audio/x-wav' ? 'audio/x-wav' : expectedMimeType,
      correlationId: 'audio-reference',
    })
    validator.update(bytes)
    return Object.freeze({ format, metadata: validator.finish() })
  } catch {
    return fail('audio_reference_invalid')
  }
}

const byteHash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const parseControlledAudioMetadata = async (
  bytes: Uint8Array,
  mimeType: 'audio/mpeg' | 'audio/ogg' | 'audio/wav' | 'audio/flac',
): Promise<Readonly<{ durationSeconds?: number }>> => {
  const metadata = await parseBuffer(bytes, mimeType, { duration: true, skipCovers: true })
  return Object.freeze(metadata.format.duration === undefined ? {} : { durationSeconds: metadata.format.duration })
}

const durationFromControlledBytes = async (
  bytes: Uint8Array,
  format: Extract<import('@hoodmagic/image-core').AudioFormat, 'mp3' | 'opus' | 'wav' | 'flac'>,
  validatedDurationMs: number | undefined,
  parseAudioMetadata: NonNullable<AudioReferenceResolverDependencies['parseAudioMetadata']>,
): Promise<number> => {
  if (validatedDurationMs !== undefined) return validatedDurationMs
  let metadata: Readonly<{ durationSeconds?: number }>
  try {
    metadata = await parseAudioMetadata(bytes, expectedMimeFor(format))
  } catch {
    return fail('audio_reference_duration_unavailable')
  }
  const durationSeconds = metadata.durationSeconds
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    durationSeconds > Number.MAX_SAFE_INTEGER / 1_000
  ) {
    return fail('audio_reference_duration_unavailable')
  }
  const durationMs = Math.round(durationSeconds * 1_000)
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) return fail('audio_reference_duration_unavailable')
  return durationMs
}

const candidateMatchesIdentity = (
  candidate: LocalAudioReferenceContent,
  reference: CanonicalReferenceIdentity,
): boolean =>
  candidate.mediaKind === reference.mediaKind &&
  (candidate.contentHash === undefined || candidate.contentHash === reference.contentHash)

const assertReferenceSet = (
  references: readonly Readonly<Record<string, unknown>>[],
  policy: NormalizedAudioReferencePolicy,
): readonly CanonicalReferenceIdentity[] => {
  if (!Array.isArray(references) || references.length > MAX_AUDIO_REFERENCE_COUNT)
    return fail('audio_reference_invalid')
  const canonical = references.map(canonicalReference).sort((left, right) => left.order - right.order)
  if (canonical.some((reference, index) => index > 0 && canonical[index - 1]?.order === reference.order)) {
    return fail('audio_reference_invalid')
  }
  const audioCount = canonical.filter((reference) => reference.mediaKind === 'audio').length
  const imageCount = canonical.filter(reference => reference.mediaKind === 'image').length
  const videoCount = canonical.filter(reference => reference.mediaKind === 'video').length
  if (
    canonical.some((reference) => !policy.acceptedMedia.has(reference.mediaKind)) ||
    audioCount > policy.maxByMedia.audio ||
    imageCount > policy.maxByMedia.image || videoCount > policy.maxByMedia.video ||
    (videoCount > 0 && canonical.length !== videoCount) ||
    (!policy.allowsMixedMedia && audioCount > 0 && imageCount > 0)
  ) {
    return fail('audio_reference_invalid')
  }
  return Object.freeze(canonical)
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

const controlledAudioArtifactId = (locator: GenerationArtifact['locator']): string | undefined => {
  if (locator.kind !== 'controlled_local') return undefined
  try {
    const url = new URL(locator.url)
    const match =
      url.protocol === 'hoodmagic-media:' && url.hostname === 'artifact'
        ? /^\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/u.exec(url.pathname)
        : undefined
    return match?.[1]
  } catch {
    return undefined
  }
}

export const createAudioReferenceResolver = (
  dependencies: AudioReferenceResolverDependencies,
): ProviderAudioReferenceResolver => {
  const readFile = dependencies.readBoundedFile ?? readBoundedRegularFile
  const parseAudioMetadata = dependencies.parseAudioMetadata ?? parseControlledAudioMetadata

  const resolveContent = async (
    reference: CanonicalReferenceIdentity,
    workflowId: string | undefined,
  ): Promise<LocalAudioReferenceContent | undefined> => {
    if (reference.source.kind === 'workbench_content') return dependencies.resolveWorkbenchContent?.(reference.source.contentId)
    if (reference.source.kind === 'asset') {
      return dependencies.resolveLocalAsset(reference.source.assetId)
    }
    if (dependencies.resolveGenerationArtifact) {
      if (workflowId === undefined) return undefined
      const generated = await dependencies.resolveGenerationArtifact({
        workflowId, runId: reference.source.runId, artifactId: reference.source.artifactId,
      })
      if (!generated || generated.id !== reference.source.artifactId || generated.runId !== reference.source.runId ||
        generated.workflowId !== workflowId || generated.mediaKind !== reference.mediaKind ||
        generated.availability !== 'available' || generationArtifactOrigin(generated) !== reference.origin ||
        generated.contentIdentity !== reference.contentIdentity ||
        (generated.metadata.contentHash !== undefined && generated.metadata.contentHash !== reference.contentHash) ||
        (generated.metadata.sha256 !== undefined && generated.metadata.sha256 !== reference.contentHash)) return undefined
      const managed = generated.locator.kind === 'controlled_local' ? parseManagedContentLocator(generated.locator.url) : undefined
      if (managed) {
        const metadata = generated.metadata
        if (generated.locator.kind !== 'controlled_local' ||
          managedContentPreviewUrl(managed.id) !== generated.locator.url ||
          managed.presentation !== (reference.mediaKind === 'image' ? 'image' : 'media') ||
          metadata.contentId !== managed.id || metadata.sha256 !== reference.contentHash ||
          !managed.id.startsWith(`${reference.contentHash}.`) ||
          typeof metadata.mimeType !== 'string' || !metadata.mimeType.startsWith(`${reference.mediaKind}/`) ||
          !Number.isSafeInteger(metadata.sizeBytes) || (metadata.sizeBytes as number) <= 0) return undefined
        const content = await dependencies.resolveWorkbenchContent?.(managed.id)
        return content && content.mediaKind === reference.mediaKind && content.contentHash === reference.contentHash &&
          content.mimeType === metadata.mimeType && content.sizeBytes === metadata.sizeBytes ? content : undefined
      }
      // A transferred output is never an old AudioArtifactStore/image artifact
      // record merely because the identifiers happen to look alike.
      if (reference.origin === 'transferred_generation') return undefined
      if (reference.mediaKind === 'audio') {
        const storedArtifactId = controlledAudioArtifactId(generated.locator)
        if (!storedArtifactId) return undefined
        const stored = await dependencies.audioArtifactStore.get(storedArtifactId)
        if (!stored) return undefined
        return Object.freeze({
          mediaKind: 'audio',
          filePath: stored.filePath,
          mimeType: stored.mimeType,
          contentHash: stored.contentHash,
          sizeBytes: stored.sizeBytes,
          ...(stored.metadata.durationMs === undefined ? {} : { durationMs: stored.metadata.durationMs }),
        })
      }
      return reference.mediaKind === 'video' ? dependencies.resolveVideoArtifact?.(generated.id) : dependencies.resolveImageArtifact?.(generated.id)
    }
    // Compatibility for provider-produced legacy callers only. A transferred
    // reference must always pass an authoritative generation identity lookup.
    if (reference.origin === 'transferred_generation') return undefined
    if (reference.mediaKind === 'audio') {
      const stored = await dependencies.audioArtifactStore.get(reference.source.artifactId)
      if (!stored) return undefined
      return Object.freeze({
        mediaKind: 'audio',
        filePath: stored.filePath,
        mimeType: stored.mimeType,
        contentHash: stored.contentHash,
        sizeBytes: stored.sizeBytes,
        ...(stored.metadata.durationMs === undefined ? {} : { durationMs: stored.metadata.durationMs }),
      })
    }
    return reference.mediaKind === 'video' ? dependencies.resolveVideoArtifact?.(reference.source.artifactId) : dependencies.resolveImageArtifact?.(reference.source.artifactId)
  }

  return async ({ workflowId, references, referencePolicy, signal }) => {
    if (dependencies.resolveGenerationArtifact && !requiredIdentifier(workflowId))
      return fail('audio_reference_invalid')
    const policy = normalizeAudioReferencePolicy(referencePolicy, () => fail('audio_reference_invalid'))
    const canonical = assertReferenceSet(references, policy)
    if (canonical.length === 0) return Object.freeze([])
    assertNotAborted(signal)

    const resolved: ResolvedAudioGenerationReference[] = []
    for (const reference of canonical) {
      let candidate: LocalAudioReferenceContent | undefined
      try {
        candidate = await resolveContent(reference, workflowId)
      } catch {
        return fail('audio_reference_unavailable')
      }
      assertNotAborted(signal)
      if (!candidate || !candidateMatchesIdentity(candidate, reference)) return fail('audio_reference_unavailable')
      let bytes: Buffer
      try {
        bytes = await readFile(candidate.filePath, policy.maxBytesPerReference)
      } catch {
        return fail('audio_reference_unavailable')
      }
      assertNotAborted(signal)
      if (bytes.byteLength === 0 || bytes.byteLength > policy.maxBytesPerReference)
        return fail('audio_reference_too_large')
      if (candidate.sizeBytes !== undefined && candidate.sizeBytes !== bytes.byteLength) {
        return fail('audio_reference_unavailable')
      }
      if (byteHash(bytes) !== reference.contentHash) return fail('audio_reference_unavailable')

      if (reference.mediaKind === 'audio') {
        if (candidate.mediaKind !== 'audio') return fail('audio_reference_unavailable')
        const audio = validateAudio(bytes, candidate.mimeType)
        const durationMs = await durationFromControlledBytes(
          bytes,
          audio.format,
          audio.metadata.durationMs,
          parseAudioMetadata,
        )
        if (!policy.audioFormats.has(audio.format)) return fail('audio_reference_invalid')
        if (durationMs < policy.minAudioDurationMs || durationMs > policy.maxAudioDurationMs)
          return fail('audio_reference_duration_invalid')
        resolved.push(
          Object.freeze({
            id: `audio-${resolved.length + 1}`,
            mediaKind: 'audio' as const,
            format: audio.format,
            mimeType:
              audio.format === 'wav' && normalizedMime(candidate.mimeType) === 'audio/x-wav'
                ? 'audio/x-wav'
                : expectedMimeFor(audio.format),
            sizeBytes: bytes.byteLength,
            durationMs,
            transport: Object.freeze({ kind: 'base64' as const, data: base64(bytes) }),
          }),
        )
        continue
      }

      if (reference.mediaKind === 'video') {
        if (!dependencies.resolveVideoTransport) return fail('audio_reference_unavailable')
        const facts = inspectMp4Video(bytes)
        const durationMs = Math.round((facts.durationSeconds ?? 0) * 1000)
        const mimeType = candidate.mimeType === 'video/quicktime' ? 'video/quicktime' : 'video/mp4'
        if (!policy.videoMimeTypes.has(mimeType) || durationMs < policy.minVideoDurationMs || durationMs > policy.maxVideoDurationMs)
          return fail('audio_reference_duration_invalid')
        const url = await dependencies.resolveVideoTransport(candidate, bytes, signal)
        assertNotAborted(signal)
        resolved.push({ id: 'video-' + (resolved.length + 1), mediaKind: 'video', mimeType, sizeBytes: bytes.length, durationMs, transport: { kind: 'url', url } })
        continue
      }
      if (candidate.mediaKind !== 'image') return fail('audio_reference_unavailable')
      try {
        const expectedMimeType = normalizedMime(candidate.mimeType)
        const image = await validateImageBinary(
          bytes,
          expectedMimeType === undefined
            ? { maxBytes: policy.maxBytesPerReference }
            : { maxBytes: policy.maxBytesPerReference, expectedMimeType },
        )
        if (!policy.imageMimeTypes.has(image.mimeType)) return fail('audio_reference_invalid')
        resolved.push(
          Object.freeze({
            id: `image-${resolved.length + 1}`,
            mediaKind: 'image' as const,
            mimeType: image.mimeType,
            sizeBytes: image.sizeBytes,
            transport: Object.freeze({ kind: 'base64' as const, data: base64(image.bytes) }),
          }),
        )
      } catch {
        return fail('audio_reference_invalid')
      }
    }
    return Object.freeze(resolved)
  }
}
