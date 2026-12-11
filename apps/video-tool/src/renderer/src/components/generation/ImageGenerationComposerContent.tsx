import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import type { ReactNode } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { WorkflowImageModelOption } from '../workflow/workflowNodeModels'
import { ImageAdvancedOptionsControls, imageAdvancedOutputCountLimit } from './ImageAdvancedOptionsControls'
import { ImageSecondaryOptions } from './ImageSecondaryOptions'
import { type ComposerChoice, MediaComposer } from './MediaComposer'
import { ImageParameterPicker } from '../../image/ImageParameterPicker'
import { inferImageParameterSelection } from '../../image/imageGenerationParameters'

export type ImageComposerValue = Pick<WorkflowImageGenerationNode['data'],
  'modelConfigId' | 'size' | 'aspectRatio' | 'resolutionTier' | 'quality' | 'outputFormat' | 'count' | 'advancedOptions' | 'transferRecipe'>
export type ImageComposerModel = Omit<WorkflowImageModelOption, 'providerProfileId'> & { disabled?: boolean; disabledReason?: string }

/** Visible image-generation content, controlled by its host without Canvas state or actions. */
export function ImageGenerationComposerContent({
  value, models, language, disabled, prompt, submit, references, toolbarExtras,
  hasImageReferences = false, editing = false, mode, action, api, onChange,
}: {
  value: ImageComposerValue
  models: readonly ImageComposerModel[]
  language: 'zh' | 'en'
  disabled: boolean
  prompt: ReactNode
  submit: ReactNode
  references: ReactNode
  toolbarExtras?: ReactNode
  hasImageReferences?: boolean
  editing?: boolean
  mode?: ComposerChoice
  action?: ReactNode
  api?: VideoToolApi | undefined
  onChange(value: Partial<ImageComposerValue>): void
}) {
  const zh = language === 'zh'
  const model = models.find(model => model.id === value.modelConfigId)
  const inferred = inferImageParameterSelection(value.size, model?.sizeSelections)
  return (
    <MediaComposer
      variant="canvas"
      toolbarExtras={toolbarExtras}
      prompt={prompt}
      submit={submit}
      hasReferences={true}
      references={references}
      {...(mode ? { mode } : {})}
      model={{
        label: !model ? (zh ? '选择模型' : 'Select model') : zh ? '模型' : 'Model',
        value: model?.id ?? '',
        disabled,
        options: (models).map((model) => ({
          value: model.id,
          label: model.label,
          ...(model.menuLabel ? { menuLabel: model.menuLabel } : {}),
          disabled: model.disabled || model.supportedSizes.length === 0,
          ...(model.disabledReason ? { disabledReason: model.disabledReason } : {}),
        })),
        onChange: (modelConfigId) => onChange({ modelConfigId }),
      }}
      parameters={
        <ImageParameterPicker
          sourceDefinedOutput={model?.sourceDefinedOutput || value.advancedOptions?.layerDecomposition}
          promptRequirement={model?.promptRequirement}
          chinese={zh}
          missingFields={value.transferRecipe?.missingFields ?? []}
          needsConfiguration={Boolean(
            value.transferRecipe?.missingFields.some(
              (field) =>
                !['prompt', 'model', 'modelConfigId', 'provider', 'providerProfileId', 'providerId'].includes(field),
            ),
          )}
          aspectRatio={value.aspectRatio ?? inferred.ratio}
          resolutionTier={value.resolutionTier ?? inferred.resolution}
          disabled={disabled || !model}
          supportedSizes={model?.supportedSizes ?? []}
          sizeSelections={model?.sizeSelections}
          {...(model?.defaultSize2k ? { defaultSize2k: model.defaultSize2k } : {})}
          {...(model?.defaultSize4k ? { defaultSize4k: model.defaultSize4k } : {})}
          currentSize={value.size}
          onChange={(change) =>
            onChange({
              aspectRatio: change.aspectRatio,
              resolutionTier: change.resolutionTier,
              size: change.size,
            })
          }
          secondaryContent={
            <ImageSecondaryOptions
              missingFields={value.transferRecipe?.missingFields ?? []}
              quality={value.quality}
              format={value.outputFormat}
              count={value.count}
              qualities={model?.supportedQualities ?? []}
              formats={model?.supportedFormats ?? []}
              maxCount={imageAdvancedOutputCountLimit(model, value.advancedOptions)}
              chinese={zh}
              disabled={disabled}
              onQuality={(quality) =>
                onChange({ quality: quality as typeof value.quality })
              }
              onFormat={(outputFormat) =>
                onChange({ outputFormat: outputFormat as typeof value.outputFormat })
              }
              onCount={(count) => onChange({ count })}
              children={<ImageAdvancedOptionsControls api={api} modelConfigId={value.modelConfigId} fields={hasImageReferences || editing ? model?.advancedOptions?.reference : model?.advancedOptions?.generation} value={value.advancedOptions} onChange={advancedOptions => onChange({ advancedOptions })} chinese={zh} disabled={disabled} />}
            />
          }
        />
      }
      action={action}
    />
  )
}
