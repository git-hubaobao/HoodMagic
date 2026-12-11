import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Download } from 'lucide-react'
import { type JSX, useState } from 'react'
import { formatMessage, formatNumber, getCopy } from '../../i18n'
import type { AvailableImageTaskOutput } from '../../image/imageTaskPresentation'
import { ActionMenu } from '../ActionMenu'
import type { ChatMediaDimensions, ChatMediaGeometry } from '../generation/chatMediaGeometry'
import type { ImageTaskCardProps } from './ImageTaskCardContracts'
import type { ImageTaskCardActionController } from './imageTaskCardActions'
import { canvasTransferCopy } from '../../i18n/features/canvasTransfer'

type ImageCopy = ReturnType<typeof getCopy>['generate']['image'] & {
  messageStream: ReturnType<typeof getCopy>['generate']['messageStream']
}
export type ImageTaskCardAvailableOutputProps = Readonly<{
  output: AvailableImageTaskOutput
  language: InterfaceLanguage
  pendingActions: ReadonlySet<string>
  controller: ImageTaskCardActionController
  geometry: ChatMediaGeometry
  onOpenPreview: (artifactId: string) => void
  maskedEditEnabled: boolean
  onEditImage: (artifactId: string) => void
  onNaturalDimensions: (artifactId: string, dimensions: ChatMediaDimensions) => void
  onDownloadArtifact: ImageTaskCardProps['onDownloadArtifact']
  onStageArtifactReference: ImageTaskCardProps['onStageArtifactReference']
  onAddArtifactToCanvas: (artifactId: string) => void
  canvasActionDisabled?: boolean
  onToast: ImageTaskCardProps['onToast']
  onError: ImageTaskCardProps['onError']
}>
export const ImageTaskCardAvailableOutput = ({
  output,
  language,
  pendingActions,
  controller,
  geometry,
  onOpenPreview,
  maskedEditEnabled,
  onEditImage,
  onNaturalDimensions,
  onDownloadArtifact,
  onStageArtifactReference,
  onAddArtifactToCanvas,
  canvasActionDisabled = output.actionsDisabled,
  onToast,
  onError,
}: ImageTaskCardAvailableOutputProps): JSX.Element => {
  const localized = getCopy(language)
  const copy: ImageCopy = {
    ...localized.generate.image,
    messageStream: localized.generate.messageStream,
  }
  const [loadFailed, setLoadFailed] = useState(false)
  const editLabel = language === 'zh' ? '编辑图片' : 'Edit image'
  const actionDisabledReason = output.actionsDisabled ? copy.activeEmpty : undefined
  // A 32px control plus its 8px inset must fit without clipping. Tiny originals
  // keep their real size; their low-frequency actions belong beside the media.
  const adjacentActions = geometry.width < 88 || geometry.height < 48
  return (
    <figure
      aria-label={formatMessage(copy.outputLabel, { index: formatNumber(output.displayIndex, language) })}
      className="image-task-card__output"
      data-actions-placement={adjacentActions ? 'adjacent' : 'overlay'}
    >
      <div className="image-task-card__preview">
        <button
          aria-label={formatMessage(copy.messageStream.mediaViewer.openImage, {
            index: formatNumber(output.displayIndex, language),
          })}
          className="image-task-card__open-preview"
          data-focus-surface="content"
          aria-busy={pendingActions.has(`window:${output.artifact.id}`)}
          onClick={() => onOpenPreview(output.artifact.id)}
          type="button"
        >
          <span className="media-preview-focus-label">{language === 'zh' ? '预览图片' : 'Preview image'}</span>
          <img
            alt={output.alt}
            src={output.previewUrl}
            onLoad={(event) => {
              setLoadFailed(false)
              onNaturalDimensions(output.artifact.id, {
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }}
            onError={() => setLoadFailed(true)}
          />
        </button>
      </div>
      <div className="image-task-card__output-actions">
        {!adjacentActions ? (
          <button
            aria-busy={pendingActions.has(`download:${output.artifact.id}`)}
            aria-label={actionDisabledReason ? `${copy.download}. ${actionDisabledReason}` : copy.download}
            className="secondary-button generation-media-download"
            data-disabled-reason={actionDisabledReason}
            disabled={output.actionsDisabled || pendingActions.has(`download:${output.artifact.id}`)}
            onClick={() =>
              void controller.download({
                artifactId: output.artifact.id,
                language,
                onDownloadArtifact,
                onToast,
                onError,
              })
            }
            title={actionDisabledReason ?? copy.download}
            type="button"
          >
            <Download aria-hidden="true" size={16} />
          </button>
        ) : null}
        <ActionMenu
          iconOnly
          label={language === 'zh' ? '图片更多操作' : 'More image actions'}
          items={[
            ...(adjacentActions
              ? [
                  {
                    id: 'preview',
                    label: language === 'zh' ? '预览图片' : 'Preview image',
                    disabled: pendingActions.has(`window:${output.artifact.id}`),
                    onSelect: () => onOpenPreview(output.artifact.id),
                  },
                  {
                    id: 'download',
                    label: copy.download,
                    disabled: output.actionsDisabled || pendingActions.has(`download:${output.artifact.id}`),
                    onSelect: () => {
                      void controller.download({
                        artifactId: output.artifact.id,
                        language,
                        onDownloadArtifact,
                        onToast,
                        onError,
                      })
                    },
                  },
                ]
              : []),
            {
              id: 'edit',
              label: editLabel,
              disabled:
                output.actionsDisabled || !maskedEditEnabled || pendingActions.has(`window:${output.artifact.id}`),
              onSelect: () => onEditImage(output.artifact.id),
            },
            {
              id: 'reference',
              label: copy.useAsReference,
              disabled: output.actionsDisabled || pendingActions.has(`reference:${output.artifact.id}`),
              onSelect: () => {
                void controller.stageReference({
                  artifactId: output.artifact.id,
                  language,
                  onStageArtifactReference,
                  onToast,
                  onError,
                })
              },
            },
            {
              id: 'canvas',
              label: canvasTransferCopy(language).title,
              disabled: canvasActionDisabled,
              onSelect: () => onAddArtifactToCanvas(output.artifact.id),
            },
          ]}
        />
      </div>
      {loadFailed ? (
        <output className="image-task-card__preview-failure">
          {language === 'zh'
            ? '预览加载失败，仍可操作原件。'
            : 'Preview failed to load. Original actions remain available.'}
        </output>
      ) : null}
    </figure>
  )
}
