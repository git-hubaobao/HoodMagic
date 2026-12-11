import { getVideoToolApi } from '../../api'
import { ImageAdvancedOptionsControls, imageAdvancedOutputCountLimit } from '../generation/ImageAdvancedOptionsControls'
import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import type { JSX, ReactNode, SetStateAction } from 'react'
import { getCopy } from '../../i18n'
import {
  getImageAspectRatioOptions,
  getImageResolutionOptions,
  type ImageAspectRatioOption,
  type ImageResolutionOption,
  inferImageParameterSelection,
  resolveImageSizeForSelection,
} from '../../image/imageGenerationParameters'
import {
  type ImageEditorParameterControls,
  useImageEditorParameterControls,
  type WorkflowNodeOverlay,
} from './ImageEditorParameterControls'
import { type WorkflowCompactOption, WorkflowCompactOptionMenu } from './WorkflowNodeControls'
import {
  ratioIconForValue,
  WorkflowParameterOptionGroup,
  WorkflowParameterPanel,
  type WorkflowParameterPanelOption,
} from './WorkflowParameterControls'
import type { WorkflowNodeActions } from './workflowNodeActions'
import type { WorkflowImageModelOption } from './workflowNodeModels'

export type { WorkflowNodeOverlay } from './ImageEditorParameterControls'

type Controls = Readonly<
  ImageEditorParameterControls & {
    imageParameterControls: ReactNode
  }
>

const withDefaultSize = (defaultSize: string | undefined): Readonly<{ defaultSize?: string }> =>
  defaultSize === undefined ? {} : { defaultSize }

export const useImageGenerationParameterControls = ({
  id,
  data,
  actions,
  activeOverlay,
  setActiveOverlay,
  disabled = actions.mutationsDisabled,
  disabledReason,
}: Readonly<{
  id: string
  data: WorkflowImageGenerationNode['data']
  actions: WorkflowNodeActions
  activeOverlay: WorkflowNodeOverlay
  setActiveOverlay: (value: SetStateAction<WorkflowNodeOverlay>) => void
  disabled?: boolean
  disabledReason?: string
}>): Controls => {
  const t = getCopy(actions.language).canvas
  const catalogModelOptions = actions.imageModelOptions ?? []
  const catalogModel = catalogModelOptions.find((option) => option.id === data.modelConfigId)
  const parameterDisabledReason =
    disabledReason ??
    (disabled ? t.parameterCanvasLocked : !catalogModel ? t.parameterConfigurationNotReady : undefined)
  const fallbackModel: WorkflowImageModelOption = {
    id: data.modelConfigId,
    label: data.modelConfigId,
    providerProfileId: data.providerProfileId,
    supportedSizes: [data.size],
    supportedQualities: [data.quality],
    maxOutputCount: Math.max(1, data.count),
  }
  const currentModel = catalogModel ?? fallbackModel
  const sourceDefinedOutput = currentModel.sourceDefinedOutput || data.advancedOptions?.layerDecomposition === true
  const hasReferenceImages = Boolean(data.sourceAsset || data.imageReferenceAssets?.length || data.invocationInputs?.length || data.functionMode === 'image_editor' || actions.workflow.edges.some(edge => edge.targetNodeId === id && edge.targetHandle === 'referenceImages'))
  const showQualityControl = currentModel.supportedQualities.length > 0
  const imageModelOptions = catalogModelOptions
  const qualityOptions = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
  const qualityMenuOptions: readonly WorkflowParameterPanelOption[] = qualityOptions.map((quality) => ({
    value: quality,
    label:
      quality === 'auto'
        ? t.qualityAuto
        : quality === 'low'
          ? t.qualityLow
          : quality === 'medium'
            ? t.qualityMedium
            : quality === 'high' ? t.qualityHigh : quality === 'xhigh' ? (actions.language === 'zh' ? '超高' : 'Extra high') : (actions.language === 'zh' ? '最高' : 'Maximum'),
    disabled: !currentModel.supportedQualities.includes(quality),
  }))
  const inferredImageSelection = inferImageParameterSelection(data.size, currentModel.sizeSelections)
  const imageSelection = {
    ratio: data.aspectRatio ?? inferredImageSelection.ratio,
    resolution: data.resolutionTier ?? inferredImageSelection.resolution,
  }
  const imageModelMenuOptions: readonly WorkflowCompactOption[] = imageModelOptions.map((option) => ({
    value: option.id,
    label: option.label,
    disabled: option.supportedSizes.length === 0,
  }))
  const resolveCurrentModelSize = (ratio: ImageAspectRatioOption, resolution: ImageResolutionOption): string =>
    resolveImageSizeForSelection({
      ratio,
      resolution,
      supportedSizes: currentModel.supportedSizes,
      sizeSelections: currentModel.sizeSelections,
      ...withDefaultSize(resolution === '2k' ? currentModel.defaultSize2k : currentModel.defaultSize4k),
    })
  const unsupportedSelectionReason = (ratio: ImageAspectRatioOption): string =>
    ratio === 'smart' ? t.imageSmartDefaultUnavailable : t.imageExactSelectionUnsupported
  const ratioMenuOptions: readonly WorkflowParameterPanelOption[] = getImageAspectRatioOptions().map((option) => {
    const supported = Boolean(resolveCurrentModelSize(option.value, imageSelection.resolution))
    return {
      value: option.value,
      label: option.value === 'smart' ? t.adaptiveLabel : option.label,
      disabled: !supported,
      ...(!supported ? { disabledReason: unsupportedSelectionReason(option.value) } : {}),
      icon: ratioIconForValue(option.value === 'smart' ? 'adaptive' : option.value),
    }
  })
  const imageResolutionMenuOptions: readonly WorkflowParameterPanelOption[] = getImageResolutionOptions().map(
    (option) => {
      const supported = Boolean(resolveCurrentModelSize(imageSelection.ratio, option.value))
      return {
        value: option.value,
        label: option.value.toUpperCase(),
        disabled: !supported,
        ...(!supported ? { disabledReason: unsupportedSelectionReason(imageSelection.ratio) } : {}),
      }
    },
  )
  const countMenuOptions: readonly WorkflowParameterPanelOption[] = Array.from(
    { length: Math.max(1, imageAdvancedOutputCountLimit(currentModel, data.advancedOptions)) },
    (_, index) => ({
      value: String(index + 1),
      label: actions.language === 'zh' ? `${index + 1} 张` : `${index + 1}`,
    }),
  )
  const updateImageSelection = (nextRatio: ImageAspectRatioOption, nextResolution: ImageResolutionOption): void => {
    const size = resolveCurrentModelSize(nextRatio, nextResolution)
    if (size) {
      actions.onUpdateImage?.(id, {
        size,
        aspectRatio: nextRatio,
        resolutionTier: nextResolution,
      })
    }
  }
  const selectedQualityLabel = qualityMenuOptions.find((option) => option.value === data.quality)?.label ?? data.quality
  const selectedRatioLabel =
    ratioMenuOptions.find((option) => option.value === imageSelection.ratio)?.label ?? imageSelection.ratio
  const imageParameterLabel = [
    ...(showQualityControl ? [t.qualityLabel] : []),
    ...(!sourceDefinedOutput ? [t.ratioLabel, t.resolutionLabel] : []),
    t.countLabel,
  ].join(' / ')
  const imageParameterSummary = [
    ...(showQualityControl ? [selectedQualityLabel] : []),
    ...(!sourceDefinedOutput ? [selectedRatioLabel, imageSelection.resolution.toUpperCase()] : []),
    String(data.count),
  ].join(' · ')
  const selectModel = (modelId: string): void => {
    const option = imageModelOptions.find((candidate) => candidate.id === modelId)
    if (!option || option.supportedSizes.length === 0) return
    actions.onUpdateImage?.(id, {
      modelConfigId: option.id,
    })
  }
  const modelControl = (): JSX.Element => (
    <WorkflowCompactOptionMenu
      disabled={disabled}
      {...(disabled && parameterDisabledReason ? { disabledReason: parameterDisabledReason } : {})}
      emptyLabel={t.noModel}
      label={t.modelLabel}
      onOpenChange={(open) => setActiveOverlay(open ? 'model' : null)}
      onSelect={selectModel}
      open={activeOverlay === 'model'}
      options={imageModelMenuOptions}
      value={catalogModel?.id ?? ''}
      wide
    />
  )
  const imageParameterControls = (
    <>
      {modelControl()}
      <WorkflowParameterPanel
        disabled={disabled || !catalogModel}
        {...(disabled
          ? parameterDisabledReason
            ? { disabledReason: parameterDisabledReason }
            : {}
          : !catalogModel
            ? { disabledReason: t.parameterConfigurationNotReady }
            : {})}
        label={imageParameterLabel}
        onOpenChange={(open) => setActiveOverlay(open ? 'parameters' : null)}
        open={activeOverlay === 'parameters'}
        summary={imageParameterSummary}
        variant="image"
      >
        {showQualityControl ? (
          <WorkflowParameterOptionGroup
            label={t.qualityLabel}
            onSelect={(value) =>
              actions.onUpdateImage?.(id, { quality: value as WorkflowImageGenerationNode['data']['quality'] })
            }
            options={qualityMenuOptions}
            value={data.quality}
          />
        ) : null}
        {sourceDefinedOutput ? <p>{actions.language === 'zh' ? '输出尺寸由来源与操作决定。' : 'Output dimensions follow the source and operation.'}{currentModel.promptRequirement === 'none' ? (actions.language === 'zh' ? ' 此服务不接受提示词。' : ' This service does not accept a prompt.') : ''}</p> : <>
        <WorkflowParameterOptionGroup
          label={t.ratioLabel}
          layout="ratio"
          onSelect={(value) => updateImageSelection(value as ImageAspectRatioOption, imageSelection.resolution)}
          options={ratioMenuOptions}
          value={imageSelection.ratio}
        />
        <WorkflowParameterOptionGroup
          label={t.resolutionLabel}
          layout="resolution"
          onSelect={(value) => updateImageSelection(imageSelection.ratio, value as ImageResolutionOption)}
          options={imageResolutionMenuOptions}
          value={imageSelection.resolution}
        />
        </>}
        <WorkflowParameterOptionGroup
          label={t.countLabel}
          layout="count"
          onSelect={(value) => actions.onUpdateImage?.(id, { count: Number(value) })}
          options={countMenuOptions}
          value={String(data.count)}
        />
        <ImageAdvancedOptionsControls api={typeof window === 'undefined' ? undefined : getVideoToolApi()} modelConfigId={data.modelConfigId} fields={hasReferenceImages ? currentModel.advancedOptions?.reference : currentModel.advancedOptions?.generation} value={data.advancedOptions} onChange={advancedOptions => actions.onUpdateImage?.(id, { advancedOptions })} chinese={actions.language === 'zh'} disabled={disabled} />
      </WorkflowParameterPanel>
    </>
  )
  const editorControls = useImageEditorParameterControls({ data, actions, activeOverlay, setActiveOverlay })
  return {
    imageParameterControls,
    ...editorControls,
  }
}
