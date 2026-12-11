import { H3RegenerationAction, capturedCanvasH3RegenerationSource } from '../generation/H3RegenerationAction'
import {
  type GenerationArtifact,
  type GenerationRun,
  generationArtifactOrigin,
  generationRunPurpose,
} from '@hoodmagic/generation-core'
import type { PreviewLocator } from '@hoodmagic/video-core'
import type { JSX } from 'react'

import { formatMessage, formatNumber, getCopy } from '../../i18n'
import { ArtifactPreview } from './ArtifactPreview'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'

export type GenerationVersionItem = Readonly<{
  artifact: GenerationArtifact
  run: GenerationRun
  version: number
}>

export const isChatTransferredGenerationVersion = (run: GenerationRun): boolean =>
  generationRunPurpose(run) === 'result_transfer' && run.transferSource?.sourceIdentity.originalPurpose !== 'generation'

type GenerationVersionsPanelProps = Readonly<{
  activeArtifactId?: string | undefined
  artifacts: readonly GenerationArtifact[]
  disabled: boolean
  language: CanvasInspectorLanguage
  mediaKind: 'image' | 'video'
  onPin(runId: string, artifactId: string): void
  onResumeAuto(): void
  previewLabel: string
  resolvePreview(artifact: GenerationArtifact): PreviewLocator
  runs: readonly GenerationRun[]
  selectionArtifactId?: string | undefined
  selectionPolicy?: 'auto_latest_success' | 'pinned' | undefined
}>

export const availableSuccessfulGenerationVersions = (
  runs: readonly GenerationRun[],
  artifacts: readonly GenerationArtifact[],
  mediaKind: GenerationArtifact['mediaKind'],
): readonly GenerationVersionItem[] => {
  const groups = runs
    .flatMap((run, inputIndex) => {
      const purpose = generationRunPurpose(run)
      if (run.status !== 'succeeded' || purpose === 'asset_adoption') return []
      const outputs = artifacts
        .filter(
          (artifact) =>
            artifact.runId === run.id &&
            artifact.mediaKind === mediaKind &&
            artifact.availability === 'available' &&
            generationArtifactOrigin(artifact) ===
              (purpose === 'result_transfer' ? 'transferred_generation' : 'provider_generation'),
        )
        .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id))
      return outputs.length ? [{ run, outputs, inputIndex }] : []
    })
    .sort((left, right) => {
      if (Number.isSafeInteger(left.run.submissionSequence) && Number.isSafeInteger(right.run.submissionSequence)) {
        const sequence = right.run.submissionSequence - left.run.submissionSequence
        if (sequence) return sequence
        return right.run.acceptedAt?.localeCompare(left.run.acceptedAt ?? '') || right.run.id.localeCompare(left.run.id)
      }
      return left.inputIndex - right.inputIndex
    })
  // Number only successful output-bearing versions; failed attempts/uploads cannot make V1 start at V3.
  return groups.flatMap(({ run, outputs }, index) =>
    outputs.map((artifact) => ({ artifact, run, version: groups.length - index })),
  )
}

export const GenerationVersionsPanel = ({
  activeArtifactId,
  artifacts,
  disabled,
  language,
  mediaKind,
  onPin,
  onResumeAuto,
  previewLabel,
  resolvePreview,
  runs,
  selectionArtifactId,
  selectionPolicy,
}: GenerationVersionsPanelProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const common = getCopy(language).common
  const viewerCopy = getCopy(language).generate.messageStream.mediaViewer
  const selectedArtifactId = selectionArtifactId ?? activeArtifactId
  const versions = availableSuccessfulGenerationVersions(runs, artifacts, mediaKind)
  return (
    <section className="workflow-inspector-section" data-generation-versions={mediaKind}>
      <h3>{copy.versions}</h3>
      {selectionPolicy === 'pinned' ? (
        <button data-generation-versions-resume-auto disabled={disabled} onClick={onResumeAuto} type="button">
          {copy.selectionAutomatic}
        </button>
      ) : null}
      {versions.length === 0 ? <p>{copy.noSelectableOutput}</p> : null}
      {versions.length > 0 ? (
        <ol className="workflow-run-history-list">
          {versions.map(({ artifact, run, version }) => {
            const isSelected = artifact.id === selectedArtifactId
            const actionLabel =
              mediaKind === 'image'
                ? formatMessage(viewerCopy.openImage, { index: formatNumber(artifact.outputIndex + 1, language) })
                : viewerCopy.openVideo
            return (
              <li
                data-artifact-id={artifact.id}
                data-generation-version
                data-selected={isSelected ? 'true' : 'false'}
                key={artifact.id}
              >
                <strong>{copy.versionNumber.replace('{count}', formatNumber(version, language))}</strong>
                {isChatTransferredGenerationVersion(run) ? (
                  <small data-generation-version-source>{language === 'zh' ? '来自对话' : 'From Chat'}</small>
                ) : null}
                <H3RegenerationAction source={capturedCanvasH3RegenerationSource(run, artifact)} language={language} disabled={disabled} />
                <div className="workflow-version-grid">
                  <CanvasMediaViewerPreview
                    actionLabel={actionLabel}
                    artifactId={artifact.id}
                    nodeId={artifact.nodeId}
                    source={{ kind: 'generation_artifact', runId: run.id, artifactId: artifact.id }}
                    label={`${previewLabel} ${artifact.outputIndex + 1}`}
                    language={language}
                    locator={resolvePreview(artifact)}
                    mediaType={mediaKind}
                  >
                    <ArtifactPreview
                      label={`${previewLabel} ${artifact.outputIndex + 1}`}
                      locator={resolvePreview(artifact)}
                      mediaType={mediaKind}
                      unavailableLabel={common.unavailable}
                    />
                  </CanvasMediaViewerPreview>
                  <button
                    aria-label={isSelected ? copy.selectedVersion : copy.selectVersion}
                    data-generation-version-select
                    disabled={disabled || isSelected}
                    onClick={() => onPin(run.id, artifact.id)}
                    type="button"
                  >
                    {isSelected ? copy.selected : copy.pinVersion}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      ) : null}
    </section>
  )
}
