import { ImageAdvancedOptionsControls, imageAdvancedOutputCountLimit } from '../../components/generation/ImageAdvancedOptionsControls'
import type { CreateImageTaskRequest, ImageAdvancedOptions } from '@hoodmagic/image-core'
import { chatMediaKindChoice } from './chatModeChoices'
import { type JSX, type ReactNode, useRef } from 'react'
import type { RuntimeImageModel } from '../../app/AppImageState'
import { ImageSecondaryOptions } from '../../components/generation/ImageSecondaryOptions'
import { ComposerPrompt, ComposerSubmit, MediaComposer } from '../../components/generation/MediaComposer'
import { ReferenceImageTray, type ReferenceImageTrayController } from '../../components/image/ReferenceImageTray'
import { ImageParameterPicker } from '../../image/ImageParameterPicker'
import { imageReferenceClipboardFiles, stageFileImageReferences, stagePickedImageReferences } from '../../image/imageReferenceModel'
import {
  FIXED_IMAGE_FORMATS,
  FIXED_IMAGE_QUALITIES,
  type GenerateViewController,
  imageParameterLabelsByLanguage,
} from './useGenerateViewController'

export const imageComposerParameterOptions = (model: RuntimeImageModel | undefined, advancedOptions?: ImageAdvancedOptions) => ({
  qualities: FIXED_IMAGE_QUALITIES.filter((value) => model?.supportedQualities.includes(value)),
  formats: FIXED_IMAGE_FORMATS.filter((value) => model?.supportedFormats.includes(value)),
  counts: Array.from({ length: model ? Math.min(16, Math.max(1, imageAdvancedOutputCountLimit(model, advancedOptions))) : 0 }, (_, index) => index + 1),
})

export function ImageGenerationComposer({
  controller,
  secondaryActions,
}: Readonly<{ controller: GenerateViewController; secondaryActions?: ReactNode }>): JSX.Element {
  const {
    imageSubmitting,
    imageReferences,
    language,
    maxReferenceImages,
    replaceImageReferences,
    stageImageReferenceReplacement,
    api,
    releaseImageReferences,
    text,
    setImagePrompt,
    setImageValidationError,
    handleImageKeyDown,
    imagePromptRef,
    imagePrompt,
    imageModelOptions,
    selectImageModel,
    imageModelSelectOptions,
    imageModelSelectionValue,
    aspectRatio,
    imageSize,
    resolutionTier,
    setImageSizing,
    selectedImageModel,
    setImageQuality,
    imageQuality,
    setImageOutputFormat,
    imageOutputFormat,
    setImageOutputCount,
    imageOutputCount,
    canSubmitImage,
    submitImage,
  } = controller
  const parameterOptions = imageComposerParameterOptions(selectedImageModel, controller.imageAdvancedOptions)
  const trayRef = useRef<ReferenceImageTrayController>(null)

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Receives bubbled file paste/drop from the prompt; not a separate focus target.
    <div className="chat-composer-material-scope"
      onPaste={(event) => {
        if (event.defaultPrevented) return
        const files = imageReferenceClipboardFiles(event.clipboardData)
        if (files.length) { event.preventDefault(); void trayRef.current?.stageFiles(files) }
      }}
      onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault() }}
      onDrop={(event) => {
        if (event.defaultPrevented) return
        const files = Array.from(event.dataTransfer.files)
        if (files.length) { event.preventDefault(); void trayRef.current?.stageFiles(files) }
      }}>
    <MediaComposer
      variant="chat"
      toolbarExtras={secondaryActions}
      hasReferences={maxReferenceImages > 0 || imageReferences.length > 0}
      references={
        <ReferenceImageTray
          ref={trayRef}
          contextKey={`${controller.workspaceItemId}:image:${imageModelSelectionValue}`}
          disabled={imageSubmitting}
          items={imageReferences}
          language={language}
          maxReferenceImages={maxReferenceImages}
          onChange={replaceImageReferences}
          onPickReferences={() => stageImageReferenceReplacement(() => stagePickedImageReferences(api))}
          onReleaseReferences={releaseImageReferences}
          onStageFiles={(files) => stageImageReferenceReplacement(() => stageFileImageReferences(files, api))}
        />
      }
      prompt={
        <ComposerPrompt
          aria-label={text.image.composer.prompt}
          onChange={(event) => {
            setImagePrompt(event.target.value)
            setImageValidationError(undefined)
          }}
          onKeyDown={handleImageKeyDown}
          placeholder={text.image.composer.promptPlaceholder}
          ref={imagePromptRef}
          value={imagePrompt}
        />
      }
      mode={chatMediaKindChoice('image', language === 'zh', controller.setMediaKind)}
      model={{
        label: text.image.composer.model,
        value: imageModelSelectionValue,
        options: imageModelSelectOptions,
        onChange: selectImageModel,
        disabled: imageSubmitting || imageModelOptions.length === 0,
      }}
      parameters={
        <ImageParameterPicker
          sourceDefinedOutput={selectedImageModel?.sourceDefinedOutput || controller.imageAdvancedOptions?.layerDecomposition}
          promptRequirement={selectedImageModel?.promptRequirement}
          secondaryContent={
            <ImageSecondaryOptions
              quality={imageQuality}
              format={imageOutputFormat}
              count={imageOutputCount}
              qualities={parameterOptions.qualities}
              formats={parameterOptions.formats}
              maxCount={parameterOptions.counts.length}
              chinese={language === 'zh'}
              disabled={imageSubmitting}
              onQuality={(value) => {
                setImageQuality(value as CreateImageTaskRequest['quality'])
                setImageValidationError(undefined)
              }}
              onFormat={(value) => {
                setImageOutputFormat(value as CreateImageTaskRequest['outputFormat'])
                setImageValidationError(undefined)
              }}
              children={<ImageAdvancedOptionsControls api={api} modelConfigId={selectedImageModel?.id} fields={imageReferences.length ? selectedImageModel?.advancedOptions?.reference : selectedImageModel?.advancedOptions?.generation} value={controller.imageAdvancedOptions} onChange={controller.setImageAdvancedOptions} chinese={language === 'zh'} disabled={imageSubmitting} />}
              onCount={(value) => {
                setImageOutputCount(value)
                setImageValidationError(undefined)
              }}
            />
          }
          aspectRatio={aspectRatio}
          currentSize={imageSize}
          {...(selectedImageModel?.defaultSize2k === undefined
            ? {}
            : { defaultSize2k: selectedImageModel.defaultSize2k })}
          {...(selectedImageModel?.defaultSize4k === undefined
            ? {}
            : { defaultSize4k: selectedImageModel.defaultSize4k })}
          disabled={imageSubmitting}
          labels={imageParameterLabelsByLanguage[language]}
          onChange={({ aspectRatio: nextAspectRatio, resolutionTier: nextResolutionTier, size }) => {
            setImageSizing({ size, aspectRatio: nextAspectRatio, resolutionTier: nextResolutionTier })
            setImageValidationError(undefined)
          }}
          resolutionTier={resolutionTier}
          supportedSizes={selectedImageModel?.supportedSizes ?? []}
          sizeSelections={selectedImageModel?.sizeSelections}
        />
      }
      submit={
        <ComposerSubmit
          label={text.image.composer.submit}
          disabled={!canSubmitImage}
          onClick={() => void submitImage()}
          status={imageSubmitting ? 'busy' : 'run'}
        />
      }
    />
    </div>
  )
}
