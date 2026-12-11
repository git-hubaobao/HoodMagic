import type {
  GenerationArtifact,
  GenerationPreSubmitValidationResult,
  GenerationQueryService,
  GenerationRunStatus,
} from '@hoodmagic/generation-core'
import { generationArtifactOrigin } from '@hoodmagic/generation-core'
import type { CanvasGenerationArtifact, WorkflowOutputCandidate, WorkflowOutputSelection } from '@hoodmagic/video-core'

export const candidateStatus = (status: GenerationRunStatus): WorkflowOutputCandidate['status'] => {
  if (status === 'accepted' || status === 'prepared') return 'preparing'
  if (status === 'submission_unknown') return 'unknown'
  if (status === 'finalizing') return 'running'
  return status
}

export const resolvedUrlFor = (artifact: GenerationArtifact): string | undefined => {
  if (artifact.locator.kind === 'controlled_local' || artifact.locator.kind === 'remote_reference') {
    return artifact.locator.url
  }
  if (artifact.locator.kind === 'provider_asset') {
    return artifact.remoteAssetLinks?.find((link) => link.status === 'ready' && link.publicUrl)?.publicUrl
  }
  return undefined
}

export const verifiedArtifactContentHash = (artifact: GenerationArtifact): string | undefined => {
  const contentHash = artifact.metadata?.contentHash ?? artifact.metadata?.sha256
  return typeof contentHash === 'string' && /^[a-f0-9]{64}$/u.test(contentHash) ? contentHash : undefined
}

export const compilerArtifact = (artifact: GenerationArtifact): CanvasGenerationArtifact => {
  const resolvedUrl = resolvedUrlFor(artifact)
  const metadata = artifact.metadata ?? {}
  const identityHash = artifact.contentIdentity.startsWith('sha256:')
    ? artifact.contentIdentity.slice('sha256:'.length)
    : undefined
  const metadataHash = metadata.contentHash ?? metadata.sha256
  const contentHash =
    typeof metadataHash === 'string' && /^[a-f0-9]{64}$/u.test(metadataHash)
      ? metadataHash
      : identityHash && /^[a-f0-9]{64}$/u.test(identityHash)
        ? identityHash
        : ''
  const metadataAssetId = metadata.assetId
  const metadataMimeType = metadata.mimeType
  const metadataSizeBytes = metadata.sizeBytes
  return {
    artifactId: artifact.id,
    runId: artifact.runId,
    sourceNodeId: artifact.nodeId,
    mediaKind: artifact.mediaKind,
    origin: generationArtifactOrigin(artifact),
    role: artifact.role,
    availability: artifact.availability === 'available' ? 'available' : 'missing',
    contentIdentity: artifact.contentIdentity,
    contentHash,
    locatorKind: artifact.locator.kind,
    ...(typeof metadataAssetId === 'string' && metadataAssetId.trim() ? { assetId: metadataAssetId } : {}),
    ...(typeof metadataMimeType === 'string' && metadataMimeType.trim() ? { mimeType: metadataMimeType } : {}),
    ...(Number.isSafeInteger(metadataSizeBytes) && (metadataSizeBytes as number) >= 0
      ? { sizeBytes: metadataSizeBytes as number }
      : {}),
    ...(artifact.locator.kind === 'inline_text' ? { text: artifact.locator.text } : resolvedUrl ? { resolvedUrl } : {}),
  }
}

export const compilerSelection = (
  selection: Awaited<ReturnType<GenerationQueryService['getSelection']>> | undefined,
): WorkflowOutputSelection | undefined =>
  selection
    ? {
        policy: selection.policy,
        availability: selection.availability,
        hasNewerVersion: selection.hasNewerVersion,
        ...(selection.runId ? { runId: selection.runId } : {}),
        ...(selection.artifactId ? { artifactId: selection.artifactId } : {}),
        ...(selection.acceptedAt ? { acceptedAt: selection.acceptedAt } : {}),
        ...(selection.submissionSequence === undefined ? {} : { submissionSequence: selection.submissionSequence }),
      }
    : undefined

export const durableFailure = (
  code: string,
  message: string,
  providerCode?: string,
): GenerationPreSubmitValidationResult => ({
  ok: false,
  error: {
    code,
    message,
    retryable: false,
    ...(providerCode ? { providerCode } : {}),
  },
})
