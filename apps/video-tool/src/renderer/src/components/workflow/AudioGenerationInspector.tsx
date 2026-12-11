import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { Download, ExternalLink, FolderOpen, RefreshCw, Square } from 'lucide-react'
import type { JSX } from 'react'

import type { AudioGenerationNodeViewDto } from '../../../../shared/video'
import { formatDate, formatNumber, generationRunStatusLabel, getCopy } from '../../i18n'
import { audioRecoveryLabel, isAudioResultRecoverable } from '../../i18n/audioRecovery'
import { audioErrorMessage } from '../../i18n/audioErrors'
import { ArtifactPreview } from './ArtifactPreview'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { GenerationRunDetails } from './GenerationRunDetails'
import { generationArtifactFileActionId } from './generationArtifactFileActions'
import { generationResultComparisonEntries, ResultComparisonPanel } from './ResultComparisonPanel'

type AudioGenerationInspectorProps = Readonly<{
  language: CanvasInspectorLanguage
  view: AudioGenerationNodeViewDto
  disabled: boolean
  onCancel(runId: string): void
  onRetry(runId: string): void
  onRecover?(runId: string): void
  onPin(runId: string, artifactId: string): void
  onResumeAuto(): void
  onCreateResult(runId: string, artifactId: string): void
  onDownload(artifact: GenerationArtifact): void
  onReveal(artifact: GenerationArtifact): void
  isPending(key: string): boolean
}>

const terminal = new Set(['cancelled', 'failed', 'interrupted', 'succeeded'])
const retryable = new Set(['cancelled', 'failed'])

const artifactsFor = (artifacts: readonly GenerationArtifact[], run: GenerationRun): readonly GenerationArtifact[] =>
  artifacts
    .filter((artifact) => artifact.runId === run.id && artifact.mediaKind === 'audio')
    .sort((left, right) => left.outputIndex - right.outputIndex || left.id.localeCompare(right.id))

const audioLocator = (artifact: GenerationArtifact) =>
  artifact.availability === 'available' && artifact.locator.kind === 'controlled_local'
    ? ({ kind: 'url', url: artifact.locator.url, source: 'local' } as const)
    : ({ kind: 'unavailable', reason: 'no_output_locator' } as const)

export const AudioGenerationInspector = ({
  language,
  view,
  disabled,
  onCancel,
  onRetry,
  onRecover,
  onPin,
  onResumeAuto,
  onCreateResult,
  onDownload,
  onReveal,
  isPending,
}: AudioGenerationInspectorProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const canvasCopy = getCopy(language).canvas
  const common = getCopy(language).common
  const selectedArtifactId = view.selection?.artifactId ?? view.activeArtifact?.id
  const comparisonEntries = generationResultComparisonEntries({
    artifacts: view.artifacts,
    language,
    mediaKind: 'audio',
    previewLabel: canvasCopy.audioPreview,
    runs: view.runs,
  })
  return (
    <>
      <section className="workflow-inspector-section">
        <h3>{copy.outputSelection}</h3>
        {view.stale ? <output>{canvasCopy.modifiedTitle}</output> : null}
        <p>{view.selection?.policy === 'pinned' ? copy.selectionPinned : copy.selectionAutomatic}</p>
        {view.selection?.hasNewerVersion ? <p>{copy.selectionNewerVersion}</p> : null}
        {view.activeArtifact ? (
          <ArtifactPreview
            label={canvasCopy.audioPreview}
            locator={audioLocator(view.activeArtifact)}
            mediaType="audio"
            unavailableLabel={common.unavailable}
          />
        ) : (
          <p>{copy.noSelectableOutput}</p>
        )}
        {view.selection?.policy === 'pinned' ? (
          <button
            aria-busy={isPending('resume')}
            disabled={disabled || isPending('resume')}
            onClick={onResumeAuto}
            type="button"
          >
            {copy.selectionAutomatic}
          </button>
        ) : null}
      </section>
      <ResultComparisonPanel entries={comparisonEntries} language={language} unavailableLabel={common.unavailable} />
      <section className="workflow-inspector-section">
        <h3>{copy.runHistory}</h3>
        {view.runs.length === 0 ? <p>{copy.noVersions}</p> : null}
        <ol className="workflow-run-history-list">
          {view.runs.map((run, index) => {
            const artifacts = artifactsFor(view.artifacts, run)
            return (
              <li data-selected={artifacts.some((artifact) => artifact.id === selectedArtifactId)} key={run.id}>
                <strong>{`${copy.versionNumber.replace('{count}', formatNumber(view.runs.length - index, language))} · ${generationRunStatusLabel(run.status, language)}`}</strong>
                <time>{formatDate(run.acceptedAt, language)}</time>
                <GenerationRunDetails artifacts={view.artifacts} language={language} run={run} />
                {run.error ? <output>{audioErrorMessage(run.error, language, true)}</output> : null}
                {run.status === 'submission_unknown' ? (
                  <output>{audioErrorMessage({ code: 'submission_unknown' }, language)}</output>
                ) : null}
                {artifacts.map((artifact) => {
                  const selected = artifact.id === selectedArtifactId
                  const fileActionId = generationArtifactFileActionId(artifact)
                  const downloadKey = `download:${artifact.id}`
                  const revealKey = `reveal:${artifact.id}`
                  return (
                    <div className="workflow-version-grid" key={artifact.id}>
                      <button
                        aria-label={selected ? copy.selectedVersion : copy.selectVersion}
                        data-selected={selected ? 'true' : 'false'}
                        aria-busy={isPending(`pin:${run.id}:${artifact.id}`)}
                        disabled={
                          disabled ||
                          selected ||
                          artifact.availability !== 'available' ||
                          isPending(`pin:${run.id}:${artifact.id}`)
                        }
                        onClick={() => onPin(run.id, artifact.id)}
                        type="button"
                      >
                        <ArtifactPreview
                          label={`${canvasCopy.audioPreview} ${artifact.outputIndex + 1}`}
                          locator={audioLocator(artifact)}
                          mediaType="audio"
                          unavailableLabel={common.unavailable}
                        />
                      </button>
                      <button
                        aria-busy={isPending(`result:${run.id}:${artifact.id}`)}
                        disabled={
                          disabled ||
                          artifact.availability !== 'available' ||
                          isPending(`result:${run.id}:${artifact.id}`)
                        }
                        onClick={() => onCreateResult(run.id, artifact.id)}
                        type="button"
                      >
                        <ExternalLink aria-hidden="true" size={13} /> {copy.pinVersion}
                      </button>
                      <button
                        aria-busy={isPending(downloadKey)}
                        disabled={!fileActionId || isPending(downloadKey)}
                        onClick={() => onDownload(artifact)}
                        type="button"
                      >
                        <Download aria-hidden="true" size={13} /> {copy.download}
                      </button>
                      <button
                        aria-busy={isPending(revealKey)}
                        disabled={!fileActionId || isPending(revealKey)}
                        onClick={() => onReveal(artifact)}
                        type="button"
                      >
                        <FolderOpen aria-hidden="true" size={13} /> {copy.reveal}
                      </button>
                    </div>
                  )
                })}
                <div role="toolbar">
                  {!terminal.has(run.status) ? (
                    <button
                      aria-busy={isPending(`cancel:${run.id}`)}
                      disabled={disabled || isPending(`cancel:${run.id}`)}
                      onClick={() => onCancel(run.id)}
                      type="button"
                    >
                      <Square aria-hidden="true" size={12} /> {common.cancel}
                    </button>
                  ) : null}
                  {isAudioResultRecoverable(run) ? (
                    <button aria-busy={isPending(`recover:${run.id}`)}
                      disabled={disabled || !onRecover || isPending(`recover:${run.id}`)}
                      onClick={() => onRecover?.(run.id)} type="button">
                      <Download aria-hidden="true" size={13} /> {audioRecoveryLabel(run, language)}
                    </button>
                  ) : null}
                  {retryable.has(run.status) ? (
                    <button
                      aria-busy={isPending(`retry:${run.id}`)}
                      disabled={disabled || isPending(`retry:${run.id}`)}
                      onClick={() => onRetry(run.id)}
                      type="button"
                    >
                      <RefreshCw aria-hidden="true" size={13} /> {isAudioResultRecoverable(run) ? (language === 'zh' ? '重新生成' : 'Generate again') : common.retry}
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ol>
      </section>
    </>
  )
}
