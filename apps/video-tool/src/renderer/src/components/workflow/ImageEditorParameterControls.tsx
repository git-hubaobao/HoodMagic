import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { type ReactNode, type SetStateAction, useState } from 'react'

import { getCopy } from '../../i18n'
import {
  getImageAspectRatioOptions,
  getImageResolutionOptions,
  type ImageAspectRatioOption,
  type ImageResolutionOption,
  inferImageParameterSelection,
  resolveImageSizeForSelection,
} from '../../image/imageGenerationParameters'
import type { ImageEditParameterDraft } from '../generation/imageMaskEditorContracts'
import { type WorkflowCompactOption, WorkflowCompactOptionMenu } from './WorkflowNodeControls'
import {
  ratioIconForValue,
  WorkflowParameterOptionGroup,
  WorkflowParameterPanel,
  type WorkflowParameterPanelOption,
} from './WorkflowParameterControls'
import type { WorkflowNodeActions } from './workflowNodeActions'
import type { WorkflowImageModelOption } from './workflowNodeModels'

export type WorkflowNodeOverlay = 'upload' | 'model' | 'parameters' | null

export type ImageEditorParameterControls = Readonly<{
  editSizeOverride: string | undefined
  imageEditParameters: ImageEditParameterDraft
  imageEditParameterControls: ReactNode
  resetImageEditParameters: () => void
}>

const imageEditParametersFor = (data: WorkflowImageGenerationNode['data']): ImageEditParameterDraft => ({
  providerProfileId: data.providerProfileId,
  modelConfigId: data.modelConfigId,
  size: data.size,
  quality: data.quality,
  outputFormat: data.outputFormat,
  ...(data.aspectRatio ? { aspectRatio: data.aspectRatio } : {}),
  ...(data.resolutionTier ? { resolutionTier: data.resolutionTier } : {}),
})

export const compileImageEditParameterDraft = (
  parameters: ImageEditParameterDraft,
  ratio: ImageAspectRatioOption | 'original',
  resolution: ImageResolutionOption,
  sizeOverride: string | undefined,
): ImageEditParameterDraft => {
  const { editSizeOverride: _previousOverride, ...base } = parameters
  if (ratio === 'original') return base
  return {
    ...base,
    // An unavailable explicit choice remains invalid, never becomes original.
    size: sizeOverride ?? '',
    aspectRatio: ratio,
    resolutionTier: resolution,
    ...(sizeOverride ? { editSizeOverride: sizeOverride } : {}),
  }
}

export const useImageEditorParameterControls = ({
  data,
  actions,
  activeOverlay,
  setActiveOverlay,
}: Readonly<{
  data: WorkflowImageGenerationNode['data']
  actions: WorkflowNodeActions
  activeOverlay: WorkflowNodeOverlay
  setActiveOverlay: (value: SetStateAction<WorkflowNodeOverlay>) => void
}>): ImageEditorParameterControls => {
  const [editRatio, setEditRatio] = useState<ImageAspectRatioOption | 'original'>('original')
  const [editResolution, setEditResolution] = useState<ImageResolutionOption>(
    () => data.resolutionTier ?? inferImageParameterSelection(data.size).resolution,
  )
  const [imageEditParameters, setImageEditParameters] = useState<ImageEditParameterDraft>(() =>
    imageEditParametersFor(data),
  )
  const t = getCopy(actions.language).canvas
  const imageModelOptions = actions.imageModelOptions ?? []
  const fallbackModel: WorkflowImageModelOption = {
    id: data.modelConfigId,
    label: data.modelConfigId,
    providerProfileId: data.providerProfileId,
    supportedSizes: [data.size],
    supportedQualities: [data.quality],
    maxOutputCount: Math.max(1, data.count),
  }
  const editModel =
    imageModelOptions.find((candidate) => candidate.id === imageEditParameters.modelConfigId) ?? fallbackModel
  const imageModelMenuOptions: readonly WorkflowCompactOption[] = imageModelOptions.map((option) => ({
    value: option.id,
    label: option.label,
  }))
  const editRatioMenuOptions: readonly WorkflowParameterPanelOption[] = [
    { value: 'original', label: t.originalImageLabel, icon: ratioIconForValue('adaptive') },
    ...getImageAspectRatioOptions()
      .filter((option) => option.value !== 'smart')
      .map((option) => ({
        value: option.value,
        label: option.label,
        disabled: !resolveImageSizeForSelection({
          ratio: option.value,
          resolution: editResolution,
          supportedSizes: editModel.supportedSizes,
          sizeSelections: editModel.sizeSelections,
        }),
        icon: ratioIconForValue(option.value),
      })),
  ]
  const editResolutionMenuOptions = getImageResolutionOptions().map((option) => ({
    value: option.value,
    label: option.value.toUpperCase(),
    disabled:
      editRatio === 'original' ||
      !resolveImageSizeForSelection({
        ratio: editRatio,
        resolution: option.value,
        supportedSizes: editModel.supportedSizes,
        sizeSelections: editModel.sizeSelections,
      }),
  }))
  const editSizeOverride =
    editRatio === 'original'
      ? undefined
      : resolveImageSizeForSelection({
          ratio: editRatio,
          resolution: editResolution,
          supportedSizes: editModel.supportedSizes,
          sizeSelections: editModel.sizeSelections,
        }) || undefined
  const qualityOptions = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
  const editQualityOptions: readonly WorkflowParameterPanelOption[] = qualityOptions.map((quality) => ({
    value: quality,
    label:
      quality === 'auto'
        ? t.qualityAuto
        : quality === 'low'
          ? t.qualityLow
          : quality === 'medium'
            ? t.qualityMedium
            : quality === 'high' ? t.qualityHigh : quality === 'xhigh' ? (actions.language === 'zh' ? '超高' : 'Extra high') : (actions.language === 'zh' ? '最高' : 'Maximum'),
    disabled: !editModel.supportedQualities.includes(quality),
  }))
  const selectEditModel = (modelId: string): void => {
    const option = imageModelOptions.find((candidate) => candidate.id === modelId)
    if (!option) return
    setImageEditParameters((current) => ({
      ...current,
      modelConfigId: option.id,
      providerProfileId: option.providerProfileId,
      quality: option.supportedQualities.includes(current.quality)
        ? current.quality
        : (option.supportedQualities[0] ?? 'auto'),
      outputFormat: option.supportedFormats?.includes(current.outputFormat)
        ? current.outputFormat
        : (option.supportedFormats?.[0] ?? current.outputFormat),
    }))
  }
  const imageEditParameterDraft = compileImageEditParameterDraft(
    imageEditParameters,
    editRatio,
    editResolution,
    editSizeOverride,
  )
  const editSelectedQualityLabel =
    editQualityOptions.find((option) => option.value === imageEditParameters.quality)?.label ??
    imageEditParameters.quality
  const editParameterSummary =
    editRatio === 'original'
      ? `${editSelectedQualityLabel} · ${t.originalImageLabel}`
      : `${editSelectedQualityLabel} · ${editRatio} · ${editResolution.toUpperCase()}`
  const imageEditParameterControls = (
    <>
      <WorkflowCompactOptionMenu
        disabled={actions.mutationsDisabled}
        emptyLabel={t.noModel}
        label={t.modelLabel}
        onOpenChange={(open) => setActiveOverlay(open ? 'model' : null)}
        onSelect={selectEditModel}
        open={activeOverlay === 'model'}
        options={imageModelMenuOptions}
        value={imageEditParameters.modelConfigId}
        wide
      />
      <WorkflowParameterPanel
        disabled={actions.mutationsDisabled || !editModel}
        label={`${t.qualityLabel} / ${t.ratioLabel} / ${t.resolutionLabel}`}
        onOpenChange={(open) => setActiveOverlay(open ? 'parameters' : null)}
        open={activeOverlay === 'parameters'}
        summary={editParameterSummary}
        variant="image"
      >
        <WorkflowParameterOptionGroup
          label={t.qualityLabel}
          onSelect={(value) =>
            setImageEditParameters((current) => ({
              ...current,
              quality: value as WorkflowImageGenerationNode['data']['quality'],
            }))
          }
          options={editQualityOptions}
          value={imageEditParameters.quality}
        />
        <WorkflowParameterOptionGroup
          label={t.ratioLabel}
          layout="ratio"
          onSelect={(value) => setEditRatio(value as ImageAspectRatioOption | 'original')}
          options={editRatioMenuOptions}
          value={editRatio}
        />
        <WorkflowParameterOptionGroup
          label={t.resolutionLabel}
          layout="resolution"
          onSelect={(value) => setEditResolution(value as ImageResolutionOption)}
          options={editResolutionMenuOptions}
          value={editResolution}
        />
      </WorkflowParameterPanel>
    </>
  )
  return {
    editSizeOverride,
    imageEditParameters: imageEditParameterDraft,
    imageEditParameterControls,
    resetImageEditParameters: () => {
      setEditRatio('original')
      setEditResolution(data.resolutionTier ?? inferImageParameterSelection(data.size).resolution)
      setImageEditParameters(imageEditParametersFor(data))
      setActiveOverlay(null)
    },
  }
}
