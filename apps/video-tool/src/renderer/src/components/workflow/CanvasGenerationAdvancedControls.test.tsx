import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type {
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { getCopy } from '../../i18n'
import {
  ImageGenerationOutputControls,
  TextGenerationAdvancedControls,
  VideoGenerationAdvancedControls,
} from './CanvasGenerationAdvancedControls'
import type { WorkflowNodeActions } from './workflowNodeActions'
import type { WorkflowImageModelOption, WorkflowVideoModelOption } from './workflowNodeModels'

const node = {
  id: 'node-image',
  data: {
    label: 'Image',
    prompt: 'A lighthouse',
    providerProfileId: 'profile-image',
    modelConfigId: 'image-model',
    size: '1024x1024',
    aspectRatio: 'smart',
    resolutionTier: '2k',
    quality: 'high',
    outputFormat: 'webp',
    count: 1,
  },
} as WorkflowImageGenerationNode

const actions = {
  language: 'en',
  workflow: createPrimaryWorkflow('advanced-control-fixture'),
  onUpdateImage: () => undefined,
  onUpdateText: () => undefined,
} as unknown as WorkflowNodeActions

const imageModel = (
  supportedFormats: NonNullable<WorkflowImageModelOption['supportedFormats']>,
): WorkflowImageModelOption =>
  ({
    id: 'image-model',
    label: 'Image model',
    providerProfileId: 'profile-image',
    supportedFormats,
  }) as WorkflowImageModelOption

const videoNode = {
  id: 'node-video',
  data: {
    label: 'Video',
    prompt: 'A lighthouse in the rain',
    provider: 'hoodmagic',
    modelConfigId: 'video-model',
    model: 'doubao-seedance-2-0-fast-260128',
    resolution: '720p',
    ratio: 'adaptive',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'text_only',
  },
} as WorkflowVideoGenerationNode

const textNode = {
  id: 'node-text',
  position: { x: 0, y: 0 },
  type: 'text_generation',
  data: {
    label: 'Text',
    prompt: 'A lighthouse in the rain',
    providerId: 'provider-text',
    providerProfileId: 'profile-text',
    modelConfigId: 'text-model',
    model: 'text-model',
    temperature: 0.7,
    maxTokens: 1024,
  },
} as WorkflowTextGenerationNode

const videoModel = (overrides: Partial<WorkflowVideoModelOption> = {}): WorkflowVideoModelOption => ({
  id: 'video-model',
  label: 'Video model',
  model: 'doubao-seedance-2-0-fast-260128',
  provider: 'hoodmagic',
  supportedResolutions: ['480p', '720p'],
  supportedRatios: ['adaptive', '16:9'],
  durationMin: 4,
  durationMax: 15,
  allowSmartDuration: true,
  supportsAudio: true,
  supportsWebSearch: true,
  supportsLastFrame: true,
  supportsOmniReference: true,
  supportsFirstFrame: true,
  supportsFirstLastFrame: true,
  ...overrides,
})

const renderVideoAdvancedControls = ({
  disabled,
  disabledReason,
  selectedModel,
}: Readonly<{
  disabled: boolean
  disabledReason?: string
  selectedModel?: WorkflowVideoModelOption
}>): string =>
  renderToStaticMarkup(
    createElement(VideoGenerationAdvancedControls, {
      actions,
      disabled,
      ...(disabledReason === undefined ? {} : { disabledReason }),
      node: videoNode,
      selectedModel,
    }),
  )

describe('ImageGenerationOutputControls capability-aware projection', () => {
  it('omits the Canvas output-format control when the selected model exposes no provider-controllable formats', () => {
    const markup = renderToStaticMarkup(
      createElement(ImageGenerationOutputControls, {
        actions,
        disabled: false,
        node,
        selectedModel: imageModel([]),
      }),
    )

    expect(markup).toBe('')
  })

  it('keeps the Canvas output-format control for models with verified format choices', () => {
    const copy = getCopy('en').canvas
    const markup = renderToStaticMarkup(
      createElement(ImageGenerationOutputControls, {
        actions,
        disabled: false,
        node,
        selectedModel: imageModel(['png', 'jpeg']),
      }),
    )

    expect(markup).toContain(`<span>${copy.formatLabel}</span>`)
    expect(markup).toContain('aria-haspopup="listbox"')
    expect(markup).toContain('data-value="webp"') // unsupported historic value must not silently change
  })

  it('keeps a material-required reason in the disabled format selector accessible name', () => {
    const copy = getCopy('en').canvas
    const disabledReason = 'A reference image is required.'
    const markup = renderToStaticMarkup(
      createElement(ImageGenerationOutputControls, {
        actions,
        disabled: true,
        disabledReason,
        node,
        selectedModel: imageModel(['png', 'jpeg']),
      }),
    )

    expect(markup).toContain(`aria-label="${copy.formatLabel}. ${disabledReason}"`)
    expect(markup).toContain(`title="${copy.formatLabel}. ${disabledReason}"`)
    expect(markup).toContain(`data-disabled-reason="${disabledReason}"`)
    expect(markup).toMatch(/<button[^>]+aria-haspopup="listbox"[^>]+disabled=""/)
  })
})

describe('VideoGenerationAdvancedControls disabled reasons', () => {
  it('keeps a model-capability restriction distinct from an unavailable configuration', () => {
    const copy = getCopy('en').canvas
    const unsupportedMarkup = renderVideoAdvancedControls({
      disabled: false,
      selectedModel: videoModel({ supportsLastFrame: false, supportsWebSearch: false }),
    })
    const unconfiguredMarkup = renderVideoAdvancedControls({
      disabled: false,
    })

    expect(unsupportedMarkup).toContain(`Web search. ${copy.parameterUnsupportedByModel}`)
    expect(unsupportedMarkup).toContain(`Return last frame. ${copy.parameterUnsupportedByModel}`)
    expect(unconfiguredMarkup).toContain(`Web search. ${copy.parameterConfigurationNotReady}`)
    expect(unconfiguredMarkup).toContain(`Return last frame. ${copy.parameterConfigurationNotReady}`)
  })

  it.each([
    'A first-frame asset is required.',
    'First- and last-frame assets are required.',
    'A reference asset is required.',
    getCopy('en').canvas.parameterCanvasSaving,
    getCopy('en').canvas.parameterNodeRunning,
    getCopy('en').canvas.parameterCanvasLocked,
  ])(
    'retains the supplied run eligibility reason %s instead of replacing it with a model message',
    (disabledReason) => {
      const markup = renderVideoAdvancedControls({
        disabled: true,
        disabledReason,
        selectedModel: videoModel(),
      })

      expect(markup).toContain(disabledReason)
      expect(markup).not.toContain(getCopy('en').canvas.parameterUnsupportedByModel)
    },
  )
})

describe('TextGenerationAdvancedControls disabled accessibility', () => {
  it.each([getCopy('en').canvas.parameterCanvasSaving, getCopy('en').canvas.parameterNodeRunning])(
    'keeps the supplied %s reason on each disabled numeric control',
    (disabledReason) => {
      const copy = getCopy('en').canvas
      const markup = renderToStaticMarkup(
        createElement(TextGenerationAdvancedControls, {
          actions,
          disabled: true,
          disabledReason,
          node: textNode,
        }),
      )

      for (const label of [copy.temperatureLabel, copy.maxTokensLabel]) {
        expect(markup).toContain(`aria-label="${label}. ${disabledReason}"`)
        expect(markup).toContain(`title="${label}. ${disabledReason}"`)
        expect(markup).toContain(`data-disabled-reason="${disabledReason}"`)
      }
      expect(markup).toMatch(/<input[^>]* disabled=""/u)
    },
  )
})
