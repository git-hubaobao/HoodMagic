import { H3RegenerationAction, capturedCanvasH3RegenerationSource } from '../generation/H3RegenerationAction'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { PreviewLocator } from '@hoodmagic/video-core'
import { X } from 'lucide-react'
import { type JSX, useRef } from 'react'

import { useModalFocus } from '../../hooks/useModalFocus'
import { formatDateTime, formatNumber } from '../../i18n'
import { ArtifactPreview } from './ArtifactPreview'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'
import { availableSuccessfulGenerationVersions, isChatTransferredGenerationVersion } from './GenerationVersionsPanel'
import { generationResultPreview } from './generationResultPreview'
import { GenerationVersionCard, GenerationVersionText } from './GenerationVersionCard'
import { VersionAdoptionButton } from '../generation/VersionAdoptionButton'

export type CanvasGenerationVersionsDialogProps = Readonly<{
  activeArtifactId?: string | undefined
  artifacts: readonly GenerationArtifact[]
  disabled: boolean
  language: 'en' | 'zh'
  mediaKind: GenerationArtifact['mediaKind']
  nodeLabel: string
  onClose(): void
  onPin(runId: string, artifactId: string): void | Promise<void>
  onResumeAuto?(): void | Promise<void>
  runs: readonly GenerationRun[]
  selectionArtifactId?: string | undefined
  selectionPolicy?: 'auto_latest_success' | 'pinned' | undefined
}>

const labelsFor = (language: CanvasGenerationVersionsDialogProps['language']) =>
  language === 'zh'
    ? {
        close: '\u5173\u95ed\u7248\u672c\u7ba1\u7406',
        empty: '\u6682\u65e0\u53ef\u9009\u751f\u6210\u7248\u672c',
        media: '\u6253\u5f00\u5168\u5c4f\u9884\u89c8',
        resume: '\u6062\u590d\u81ea\u52a8\u8ddf\u968f',
        textPreview: '\u6587\u672c\u9884\u89c8',
        title: '\u7248\u672c\u7ba1\u7406',
        unavailable: '\u5a92\u4f53\u4e0d\u53ef\u7528',
        version: '\u7248\u672c {count}',
      }
    : {
        close: 'Close generation versions',
        empty: 'No selectable generated versions.',
        media: 'Open full-screen preview',
        resume: 'Resume auto-follow',
        textPreview: 'Text preview',
        title: 'Generation versions',
        unavailable: 'Media unavailable',
        version: 'Version {count}',
      }

const textExcerpt = (artifact: GenerationArtifact): string =>
  artifact.locator.kind === 'inline_text' ? artifact.locator.text.trim() : ''

const previewLocatorFor = (artifact: GenerationArtifact): PreviewLocator | undefined => {
  const preview = generationResultPreview(artifact, artifact.mediaKind, '')
  return preview.kind === 'media' ? preview.locator : undefined
}

export const CanvasGenerationVersionsDialog = ({
  activeArtifactId,
  artifacts,
  disabled,
  language,
  mediaKind,
  nodeLabel,
  onClose,
  onPin,
  onResumeAuto,
  runs,
  selectionArtifactId,
  selectionPolicy,
}: CanvasGenerationVersionsDialogProps): JSX.Element => {
  const dialogRef = useRef<HTMLDivElement>(null)
  const copy = labelsFor(language)
  const versions = availableSuccessfulGenerationVersions(runs, artifacts, mediaKind)
  const selectedArtifactId = selectionArtifactId ?? activeArtifactId

  useModalFocus({ active: true, dialogRef, onClose })

  return (
    <div
      className="canvas-generation-versions-backdrop"
      onPointerDown={(event) => {
        if (event.currentTarget === event.target) onClose()
      }}
    >
      <div
        aria-label={copy.title}
        aria-modal="true"
        className="canvas-generation-versions-dialog"
        data-generation-versions-dialog
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <header className="canvas-generation-versions-dialog__header">
          <div>
            <strong>{copy.title}</strong>
            <span>{nodeLabel}</span>
          </div>
          <div className="canvas-generation-versions-dialog__header-actions">
            {selectionPolicy === 'pinned' && onResumeAuto ? (
              <button
                className="canvas-generation-versions-dialog__resume"
                disabled={disabled}
                onClick={() => void onResumeAuto()}
                type="button"
              >
                {copy.resume}
              </button>
            ) : null}
            <button
              aria-label={copy.close}
              className="canvas-generation-versions-dialog__close"
              onClick={onClose}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        </header>
        <div className="canvas-generation-versions-dialog__content">
          {/* Result versions contain successful outputs only; task handling belongs to the task history entry. */}
          {versions.length === 0 ? <p className="canvas-generation-versions-dialog__empty">{copy.empty}</p> : null}
          {versions.length > 0 ? (
            <ol
              className={`canvas-generation-versions-grid${mediaKind === 'audio' ? ' canvas-generation-versions-grid--audio' : ''}`}
            >
              {versions.map(({ artifact, run, version }) => {
                const selected = artifact.id === selectedArtifactId
                const preview = generationResultPreview(artifact, mediaKind, '')
                const locator = previewLocatorFor(artifact)
                const text = textExcerpt(artifact)
                const versionLabel = copy.version.replace('{count}', formatNumber(version, language))
                return (
                  <GenerationVersionCard
                    as="li"
                    data-artifact-id={artifact.id}
                    mediaKind={mediaKind}
                    selected={selected}
                    key={artifact.id}
                    preview={
                      preview.kind === 'text' ? (
                        <GenerationVersionText label={`${versionLabel} · ${copy.textPreview}`}>
                          {text}
                        </GenerationVersionText>
                      ) : locator && (mediaKind === 'image' || mediaKind === 'video') ? (
                        <CanvasMediaViewerPreview
                          actionLabel={copy.media}
                          artifactId={artifact.id}
                          nodeId={artifact.nodeId}
                          source={{ kind: 'generation_artifact', runId: run.id, artifactId: artifact.id }}
                          label={versionLabel}
                          language={language}
                          locator={locator}
                          mediaType={mediaKind}
                        >
                          <ArtifactPreview
                            label={versionLabel}
                            locator={locator}
                            mediaType={mediaKind}
                            unavailableLabel={copy.unavailable}
                          />
                        </CanvasMediaViewerPreview>
                      ) : locator && mediaKind === 'audio' ? (
                        <ArtifactPreview
                          label={versionLabel}
                          locator={locator}
                          mediaType="audio"
                          language={language}
                          audioCompact
                          unavailableLabel={copy.unavailable}
                        />
                      ) : (
                        <output aria-label={copy.unavailable}>{copy.unavailable}</output>
                      )
                    }
                    footer={
                      <>
                        <div>
                          <strong>{versionLabel}</strong>
                          {isChatTransferredGenerationVersion(run) ? (
                            <small data-generation-version-source>{language === 'zh' ? '来自对话' : 'From Chat'}</small>
                          ) : null}
                          <time>{formatDateTime(artifact.createdAt, language)}</time>
                        </div>
                        <VersionAdoptionButton
                          language={language}
                          adopted={selected}
                          disabled={disabled}
                          onClick={() => void onPin(run.id, artifact.id)}
                        />
                      </>
                    }
                  >
                    <H3RegenerationAction
                      source={capturedCanvasH3RegenerationSource(run, artifact)}
                      language={language}
                      disabled={disabled}
                    />
                  </GenerationVersionCard>
                )
              })}
            </ol>
          ) : null}
        </div>
      </div>
    </div>
  )
}
