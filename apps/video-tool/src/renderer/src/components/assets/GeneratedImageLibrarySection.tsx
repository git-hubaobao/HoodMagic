import { ImageLayerPreview } from '../image/ImageLayerPreview'
import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Download, ImagePlus } from 'lucide-react'
import type { JSX } from 'react'

import type { DownloadImageArtifactResult } from '../../../../shared/video'
import { formatFileSize, formatMessage, formatNumber, getCopy } from '../../i18n'
import { imageDownloadFeedback, isControlledImageArtifact } from '../../image/imageTaskPresentation'
import { compareCodePointStrings } from '../../views/assetLibraryViewModel'

export type GeneratedImageLibraryInput = Readonly<{
  imageTasks: readonly ImageTask[]
  imageArtifacts: readonly ImageArtifactPublicDto[]
  onDownloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
  onUseImageArtifactAsReference: (artifactId: string, capturedChatWorkspaceItemId: string) => Promise<void>
}>

const artifactTimestamp = (artifact: ImageArtifactPublicDto): number => Date.parse(artifact.createdAt)

export const selectGeneratedImageArtifacts = (
  artifacts: readonly ImageArtifactPublicDto[],
): ImageArtifactPublicDto[] => {
  const sorted = artifacts.slice().sort((left, right) => {
    const leftTimestamp = artifactTimestamp(left)
    const rightTimestamp = artifactTimestamp(right)
    const leftValid = Number.isFinite(leftTimestamp)
    const rightValid = Number.isFinite(rightTimestamp)

    if (leftValid !== rightValid) return leftValid ? -1 : 1
    if (leftValid && rightValid && leftTimestamp !== rightTimestamp) return rightTimestamp - leftTimestamp
    const outputIndexDifference = left.outputIndex - right.outputIndex
    return outputIndexDifference !== 0 ? outputIndexDifference : compareCodePointStrings(left.id, right.id)
  })
  const seen = new Set<string>()
  return sorted.filter((artifact) => {
    if (seen.has(artifact.id)) return false
    seen.add(artifact.id)
    return true
  })
}

export type GeneratedImageActionController = Readonly<{
  download: (artifactId: string) => Promise<void>
  reference: (artifactId: string, capturedChatWorkspaceItemId?: string) => Promise<void>
}>

export const createGeneratedImageActionController = ({
  language,
  onDownloadImageArtifact,
  onUseImageArtifactAsReference,
  onToast,
  onError,
}: Readonly<{
  language: InterfaceLanguage
  onDownloadImageArtifact: GeneratedImageLibraryInput['onDownloadImageArtifact']
  onUseImageArtifactAsReference: GeneratedImageLibraryInput['onUseImageArtifactAsReference']
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
}>): GeneratedImageActionController => ({
  download: async (artifactId) => {
    try {
      const result = await onDownloadImageArtifact(artifactId)
      onToast(imageDownloadFeedback(result, language), undefined, result.cancelled ? 'info' : 'success')
    } catch {
      onError(getCopy(language).generate.image.downloadFailed)
    }
  },
  reference: async (artifactId, capturedChatWorkspaceItemId) => {
    if (!capturedChatWorkspaceItemId) return
    try {
      await onUseImageArtifactAsReference(artifactId, capturedChatWorkspaceItemId)
      onToast(getCopy(language).generate.image.referenceAdded, undefined, 'success')
    } catch {
      onError(getCopy(language).generate.image.referenceStageFailed)
    }
  },
})

export type GeneratedImageSectionProps = Readonly<{
  artifacts: readonly ImageArtifactPublicDto[]
  imageTasks: readonly ImageTask[]
  activeChatWorkspaceItemId?: string
  language: InterfaceLanguage
  actions: GeneratedImageActionController
}>

export function GeneratedImageSection({
  artifacts,
  imageTasks,
  activeChatWorkspaceItemId,
  language,
  actions,
}: GeneratedImageSectionProps): JSX.Element | null {
  if (artifacts.length === 0) return null

  const t = getCopy(language).assets
  const imageCopy = getCopy(language).generate.image
  const commonCopy = getCopy(language).common
  const taskCopy = getCopy(language).tasks
  const imageTasksById = new Map(imageTasks.map((task) => [task.id, task]))

  return (
    <section aria-label={taskCopy.mediaKind.image} className="generated-image-section">
      <h3>{taskCopy.mediaKind.image}</h3>
      {[...new Set(artifacts.filter(artifact => artifact.layer).map(artifact => artifact.taskId))].map(taskId => <ImageLayerPreview key={taskId} artifacts={artifacts.filter(artifact => artifact.taskId === taskId)} chinese={language === 'zh'} />) }
      <ul className="asset-grid compact-asset-grid">
        {artifacts.map((artifact, index) => {
          const task = imageTasksById.get(artifact.taskId)
          const controlled = isControlledImageArtifact(artifact)
          const label = formatMessage(t.generatedImage.label, {
            index: formatNumber(index + 1, language),
          })
          const referenceLabel = activeChatWorkspaceItemId
            ? t.generatedImage.useAsReference
            : t.generatedImage.chatRequired
          const metadata = formatMessage(imageCopy.referenceMetadata, {
            mimeType: artifact.mimeType,
            width: artifact.width === undefined ? commonCopy.unavailable : formatNumber(artifact.width, language),
            height: artifact.height === undefined ? commonCopy.unavailable : formatNumber(artifact.height, language),
            size: formatFileSize(artifact.sizeBytes, language),
          })

          return (
            <li aria-label={label} className="asset-card compact-asset-card generated-image-card" key={artifact.id}>
              <div className="asset-preview-frame">
                {controlled ? (
                  <img alt={label} className="asset-thumb" decoding="async" loading="lazy" src={artifact.fileUrl} />
                ) : (
                  <output className="asset-thumb asset-thumb-file">
                    <ImagePlus aria-hidden="true" size={30} />
                    <span>{t.generatedImage.unavailable}</span>
                  </output>
                )}
              </div>
              <div className="asset-card-meta">
                <strong>{label}</strong>
                <small>{metadata}</small>
                {artifact.layer ? <small>{artifact.layer.zIndex}: {artifact.layer.name} ? {artifact.layer.description}</small> : null}
                {artifact.revisedPrompt !== undefined ? <small>{artifact.revisedPrompt}</small> : null}
                {task ? (
                  <>
                    <small>{task.request.prompt}</small>
                    <small>{task.request.upstreamModelSnapshot}</small>
                    <small>{task.request.providerProfileId}</small>
                    <small>{task.request.modelConfigId}</small>
                  </>
                ) : (
                  <small>{t.generatedImage.unavailable}</small>
                )}
              </div>
              {controlled ? (
                <div className="row-actions asset-card-actions">
                  <button
                    className="secondary-button"
                    onClick={() => void actions.download(artifact.id)}
                    title={imageCopy.download}
                    type="button"
                  >
                    <Download aria-hidden="true" size={14} />
                    <span>{imageCopy.download}</span>
                  </button>
                  <button
                    aria-label={referenceLabel}
                    className="secondary-button"
                    disabled={!activeChatWorkspaceItemId}
                    onClick={() => {
                      const capturedChatId = activeChatWorkspaceItemId
                      if (capturedChatId) {
                        void actions.reference(artifact.id, capturedChatId)
                      }
                    }}
                    title={referenceLabel}
                    type="button"
                  >
                    <ImagePlus aria-hidden="true" size={14} />
                    <span>{imageCopy.useAsReference}</span>
                  </button>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
