import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { JSX } from 'react'

import type { ImageGenerationNodeViewDto } from '../../../../shared/video'
import { getCopy } from '../../i18n'
import { resolveGenerationImageArtifactPreview } from '../../workflow/imageGenerationState'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { GenerationVersionsPanel } from './GenerationVersionsPanel'

type ImageGenerationInspectorProps = Readonly<{
  language: CanvasInspectorLanguage
  view: ImageGenerationNodeViewDto
  disabled: boolean
  onCancel(runId: string): void
  onRetry(runId: string): void
  onPin(runId: string, artifactId: string): void
  onResumeAuto(): void
  onCreateResult(runId: string, artifactId: string): void
  onDownload(artifact: GenerationArtifact): void
  onReveal(artifact: GenerationArtifact): void
  isPending(key: string): boolean
}>

export const ImageGenerationInspector = ({
  language,
  view,
  disabled,
  onPin,
  onResumeAuto,
}: ImageGenerationInspectorProps): JSX.Element => {
  const canvasCopy = getCopy(language).canvas

  return (
    <GenerationVersionsPanel
      activeArtifactId={view.activeArtifact?.id}
      artifacts={view.artifacts}
      disabled={disabled}
      language={language}
      mediaKind="image"
      onPin={onPin}
      onResumeAuto={onResumeAuto}
      previewLabel={canvasCopy.imageGeneratorPreview}
      resolvePreview={resolveGenerationImageArtifactPreview}
      runs={view.runs}
      selectionArtifactId={view.selection?.artifactId}
      selectionPolicy={view.selection?.policy}
    />
  )
}
