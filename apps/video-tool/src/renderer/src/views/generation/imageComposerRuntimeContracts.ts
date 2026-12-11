import type { getCopy } from '../../i18n'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import type { flattenReadyRuntimeCatalogModels } from '../../media/mediaCatalogModel'
import type { GenerateViewProps } from './generateViewContracts'
import type { useImageComposerState } from './useImageComposerState'
import type { useVideoComposerState } from './useVideoComposerState'

export type ImageComposerRuntimeDependencies = Pick<
  GenerateViewProps,
  'api' | 'language' | 'onError' | 'onImageTaskCreated' | 'onToast'
> &
  Readonly<{
    pendingImageReferences: readonly StagedReferenceTrayItem[]
    onConsumePendingImageReferences: NonNullable<GenerateViewProps['onConsumePendingImageReferences']>
    onRejectPendingImageReferences: NonNullable<GenerateViewProps['onRejectPendingImageReferences']>
  }> &
  ReturnType<typeof useImageComposerState> &
  ReturnType<typeof useVideoComposerState> &
  Readonly<{
    runtimeVideoModels: ReturnType<typeof flattenReadyRuntimeCatalogModels>
    text: ReturnType<typeof getCopy>['generate']
  }>
