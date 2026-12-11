import type { JSX } from 'react'

import type { VideoGenerationNodeViewDto } from '../../../../shared/video'
import { getCopy } from '../../i18n'
import { resolveGenerationVideoArtifactPreview } from '../../workflow/videoGenerationState'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { GenerationVersionsPanel } from './GenerationVersionsPanel'

type VideoGenerationInspectorProps = Readonly<{
  language: CanvasInspectorLanguage
  view: VideoGenerationNodeViewDto
  disabled: boolean
  onCancel(runId: string): void
  onRetry(runId: string): void
  onPin(runId: string, artifactId: string): void
  onResumeAuto(): void
  onReconcile(runId: string): void
}>

export const VideoGenerationInspector = ({
  language,
  view,
  disabled,
  onPin,
  onResumeAuto,
}: VideoGenerationInspectorProps): JSX.Element => {
  const canvasCopy = getCopy(language).canvas

  return (
    <GenerationVersionsPanel
      activeArtifactId={view.activeArtifact?.id}
      artifacts={view.artifacts}
      disabled={disabled}
      language={language}
      mediaKind="video"
      onPin={onPin}
      onResumeAuto={onResumeAuto}
      previewLabel={canvasCopy.generatorPreview}
      resolvePreview={resolveGenerationVideoArtifactPreview}
      runs={view.runs}
      selectionArtifactId={view.selection?.artifactId}
      selectionPolicy={view.selection?.policy}
    />
  )
}
