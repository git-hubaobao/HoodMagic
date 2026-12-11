import type { AudioFormat } from '@hoodmagic/image-core'
import type { ProviderHttpResponseSink } from '@hoodmagic/video-core'

import type { PcmAudioMetadata } from './AudioBinaryValidator'

export type AudioArtifactMetadata = Readonly<{
  durationMs?: number
  sampleRate?: number
  channels?: number
  bitRate?: number
  bitDepth?: number
  voice?: string
  language?: string
  format: AudioFormat
}>

export type StoredAudioArtifact = Readonly<{
  id: string
  runId: string
  filePath: string
  fileUrl: string
  mimeType: string
  sizeBytes: number
  contentHash: string
  contentIdentity: string
  metadata: AudioArtifactMetadata
  createdAt: string
}>

export type AudioArtifactManifest = Readonly<{
  schemaVersion: 1
  id: string
  runId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  contentHash: string
  metadata: AudioArtifactMetadata
  createdAt: string
}>

export type CreateAudioArtifactSinkInput = Readonly<{
  artifactId: string
  runId: string
  format: AudioFormat
  contentType: string | undefined
  correlationId: string
  createdAt: string
  /** Main-verified duration for containers whose binary header cannot derive it. */
  durationMs?: number
  voice?: string
  language?: string
  pcm?: PcmAudioMetadata
}>

export type CreateStagedAudioArtifactSinkInput = Readonly<Omit<CreateAudioArtifactSinkInput, 'contentType'>>

export interface AudioArtifactSink extends ProviderHttpResponseSink {
  result(): StoredAudioArtifact
}

/**
 * A response sink whose publication is deliberately deferred until the
 * transport returns the authoritative response headers.
 */
export interface StagedAudioArtifactSink extends ProviderHttpResponseSink {
  commit(contentType: string | undefined): Promise<StoredAudioArtifact>
}

export type AudioArtifactReconcileReport = Readonly<{
  available: number
  quarantined: number
  removedTemporaryFiles: number
  removedOrphanedContentFiles: number
}>

export type AudioArtifactStoreDirectories = Readonly<{
  root: string
  content: string
  manifests: string
  temporary: string
  quarantine: string
}>
