import type { InterfaceLanguage } from '@hoodmagic/storage'
import { getCopy } from '../../i18n'
import { imageDownloadFeedback } from '../../image/imageTaskPresentation'
import type { ImageTaskCardProps } from './ImageTaskCardContracts'

type DownloadActionOptions = Readonly<{
  artifactId: string
  language: InterfaceLanguage
  onDownloadArtifact: ImageTaskCardProps['onDownloadArtifact']
  onToast: ImageTaskCardProps['onToast']
  onError: ImageTaskCardProps['onError']
}>

type StageReferenceActionOptions = Readonly<{
  artifactId: string
  language: InterfaceLanguage
  onStageArtifactReference: ImageTaskCardProps['onStageArtifactReference']
  onToast: ImageTaskCardProps['onToast']
  onError: ImageTaskCardProps['onError']
}>

export type ImageTaskCardActionController = Readonly<{
  cancel: (taskId: string, onCancel: ImageTaskCardProps['onCancel']) => Promise<void>
  delete: (taskId: string, onDelete: NonNullable<ImageTaskCardProps['onDelete']>) => Promise<void>
  download: (options: DownloadActionOptions) => Promise<void>
  stageReference: (options: StageReferenceActionOptions) => Promise<void>
}>

export const createImageTaskCardActionController = (
  onPendingChange: (actionKey: string, pending: boolean) => void = () => undefined,
): ImageTaskCardActionController => {
  const pendingActions = new Set<string>()

  const run = async (actionKey: string, action: () => Promise<void>): Promise<void> => {
    if (pendingActions.has(actionKey)) return
    pendingActions.add(actionKey)
    onPendingChange(actionKey, true)

    try {
      await action()
    } finally {
      pendingActions.delete(actionKey)
      onPendingChange(actionKey, false)
    }
  }

  return {
    cancel: async (taskId, onCancel) => run(`cancel:${taskId}`, async () => onCancel(taskId)),
    delete: async (taskId, onDelete) => run(`delete:${taskId}`, async () => onDelete(taskId)),
    download: async ({ artifactId, language, onDownloadArtifact, onToast, onError }) =>
      run(`download:${artifactId}`, async () => {
        try {
          const result = await onDownloadArtifact(artifactId)
          onToast(imageDownloadFeedback(result, language), undefined, result.cancelled ? 'info' : 'success')
        } catch {
          onError(getCopy(language).generate.image.downloadFailed)
        }
      }),
    stageReference: async ({ artifactId, language, onStageArtifactReference, onToast, onError }) =>
      run(`reference:${artifactId}`, async () => {
        try {
          await onStageArtifactReference(artifactId)
          onToast(getCopy(language).generate.image.referenceAdded, undefined, 'success')
        } catch {
          onError(getCopy(language).generate.image.referenceStageFailed)
        }
      }),
  }
}
