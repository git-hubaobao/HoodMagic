import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { VideoToolApi } from '../../../../../shared/video'

export const imageOutputPromotion = (artifact: GenerationArtifact, label: string) => {
  const mimeType = typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : 'image/png'
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] || 'png'
  return {
    source: {
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'image' as const,
      contentIdentity: artifact.contentIdentity,
    } satisfies Awaited<ReturnType<VideoToolApi['resolveGenerationArtifactPromotionSource']>>,
    name: `${label}.${extension}`,
  }
}

export const audioOutputPromotion = (artifact: GenerationArtifact, label: string) => {
  const mimeType = typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : ''
  const extension =
    mimeType === 'audio/mpeg'
      ? 'mp3'
      : mimeType === 'audio/ogg'
        ? 'opus'
        : mimeType.startsWith('audio/')
          ? mimeType.slice('audio/'.length) || 'mp3'
          : 'mp3'
  return {
    source: {
      workflowId: artifact.workflowId,
      runId: artifact.runId,
      nodeId: artifact.nodeId,
      artifactId: artifact.id,
      mediaKind: 'audio' as const,
      contentIdentity: artifact.contentIdentity,
    } satisfies Awaited<ReturnType<VideoToolApi['resolveGenerationArtifactPromotionSource']>>,
    name: `${label}.${extension}`,
  }
}
