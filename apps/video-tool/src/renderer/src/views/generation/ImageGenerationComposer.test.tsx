import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { RuntimeImageModel } from '../../app/AppImageState'
import { ImageGenerationComposer, imageComposerParameterOptions } from './ImageGenerationComposer'
import type { GenerateViewController } from './useGenerateViewController'

const composerText = {
  image: {
    composer: {
      prompt: 'Prompt',
      promptPlaceholder: 'Describe an image',
      model: 'Model',
      size: 'Size',
      quality: 'Quality',
      outputFormat: 'Output format',
      outputCount: 'Output count',
      submit: 'Generate',
    },
  },
}

const imageModel = (
  supportedQualities: RuntimeImageModel['supportedQualities'],
  supportedFormats: RuntimeImageModel['supportedFormats'],
): RuntimeImageModel => ({
  id: 'image-model',
  label: 'Image model',
  capabilities: {
    textToImage: true,
    referenceImage: false,
    maskedEdit: false,
  },
  supportedSizes: ['1024x1024'],
  defaultSize2k: '1024x1024',
  supportedQualities,
  supportedFormats,
  maxOutputCount: 1,
  maxReferenceImages: 0,
})

const renderComposer = (selectedImageModel: RuntimeImageModel): string => {
  const controller = {
    imageSubmitting: false,
    imageReferences: [],
    language: 'en',
    maxReferenceImages: 0,
    replaceImageReferences: () => undefined,
    stageImageReferenceReplacement: () => undefined,
    api: {},
    releaseImageReferences: () => undefined,
    text: composerText,
    setImagePrompt: () => undefined,
    setImageValidationError: () => undefined,
    handleImageKeyDown: () => undefined,
    imagePromptRef: { current: null },
    imagePrompt: 'A lighthouse',
    imageModelOptions: [selectedImageModel],
    selectImageModel: () => undefined,
    imageModelSelectOptions: [{ value: selectedImageModel.id, label: selectedImageModel.label }],
    imageModelSelectionValue: selectedImageModel.id,
    aspectRatio: 'smart',
    imageSize: '1024x1024',
    resolutionTier: '2k',
    setImageSize: () => undefined,
    setAspectRatio: () => undefined,
    setResolutionTier: () => undefined,
    selectedImageModel,
    setImageQuality: () => undefined,
    imageQuality: 'high',
    setImageOutputFormat: () => undefined,
    imageOutputFormat: 'webp',
    setImageOutputCount: () => undefined,
    imageOutputCount: 1,
    canSubmitImage: true,
    submitImage: async () => undefined,
  } as unknown as GenerateViewController

  return renderToStaticMarkup(createElement(ImageGenerationComposer, { controller }))
}

describe('ImageGenerationComposer capability-aware controls', () => {
  it('limits all public menus to the selected model capability subset', () => {
    expect(imageComposerParameterOptions(imageModel(['high'], ['png']))).toEqual({
      qualities: ['high'],
      formats: ['png'],
      counts: [1],
    })
    expect(
      imageComposerParameterOptions({
        ...imageModel(['auto', 'low', 'medium', 'high'], ['png', 'jpeg', 'webp']),
        maxOutputCount: 2,
      }),
    ).toEqual({ qualities: ['auto', 'low', 'medium', 'high'], formats: ['png', 'jpeg', 'webp'], counts: [1, 2] })
    expect(imageComposerParameterOptions(undefined)).toEqual({ qualities: [], formats: [], counts: [] })
  })

  it('omits native quality and output-format menus when the selected model has no selectable capabilities', () => {
    const markup = renderComposer(imageModel([], []))

    expect(markup).not.toContain('aria-label="Quality"')
    expect(markup).not.toContain('aria-label="Output format"')
    expect(markup).not.toContain('aria-label="Output count"')
  })

  it('keeps selectable quality and output format out of the closed primary toolbar', () => {
    const markup = renderComposer(imageModel(['auto', 'low', 'medium', 'high'], ['png', 'jpeg', 'webp']))

    expect(markup).not.toContain('aria-label="Quality"')
    expect(markup).not.toContain('aria-label="Output format"')
  })
})
