import type { PreviewLocator } from '@hoodmagic/video-core'
import type { CSSProperties } from 'react'
import {
  resolveCanvasPreviewGeometry,
  type CanvasMediaKind,
  type CanvasMediaPreviewGeometry,
} from '../../workflow/canvasNodeGeometry'
import { resolveCanvasArtifactPreviewState, type CanvasArtifactPreviewState } from './ArtifactPreview'

export type CanvasMediaNodePresentation = Readonly<{
  geometry: CanvasMediaPreviewGeometry
  previewState: CanvasArtifactPreviewState | undefined
  style: CSSProperties
}>

export type CanvasMediaNodePresentationInput = Readonly<{
  mediaType: CanvasMediaKind
  locator: PreviewLocator
  artifactMetadata?: unknown
  requestedRatio?: string
  hasAttemptedRun: boolean
  hasSelectedOutput: boolean
  loading?: boolean
  missing?: boolean
}>

export const resolveCanvasMediaNodePresentation = ({
  mediaType,
  locator,
  artifactMetadata,
  requestedRatio,
  hasAttemptedRun,
  hasSelectedOutput,
  loading,
  missing,
}: CanvasMediaNodePresentationInput): CanvasMediaNodePresentation => {
  const geometry = resolveCanvasPreviewGeometry({
    mediaType,
    ...(artifactMetadata === undefined ? {} : { artifactMetadata }),
    // A request is a future generation intent, never the shape of a selected video.
    ...(requestedRatio === undefined || (mediaType === 'video' && (locator.kind === 'url' || hasSelectedOutput))
      ? {}
      : { requestedRatio }),
  })
  return {
    geometry,
    previewState: resolveCanvasArtifactPreviewState({
      locator,
      hasAttemptedRun,
      hasSelectedOutput,
      ...(loading ? { loading } : {}),
      ...(missing ? { missing } : {}),
    }),
    style: {
      '--canvas-media-node-width': `${geometry.width}px`,
      '--canvas-media-node-height': `${geometry.height}px`,
    } as CSSProperties,
  }
}
