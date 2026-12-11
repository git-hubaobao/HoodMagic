import type { WorkflowImageGenerationNode, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { Children, createElement, isValidElement, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { getCopy } from '../../i18n'
import { useImageGenerationParameterControls } from './ImageGenerationParameterControls'
import { buildVideoGenerationParameterControls } from './VideoGenerationParameterControls'
import type { WorkflowNodeActions } from './workflowNodeActions'
import type { WorkflowImageModelOption, WorkflowVideoModelOption } from './workflowNodeModels'

const data = {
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
} satisfies WorkflowImageGenerationNode['data']

const imageModel = (
  supportedQualities: WorkflowImageModelOption['supportedQualities'],
  supportedFormats: NonNullable<WorkflowImageModelOption['supportedFormats']>,
  overrides: Partial<WorkflowImageModelOption> = {},
): WorkflowImageModelOption => ({
  id: data.modelConfigId,
  label: 'Image model',
  providerProfileId: data.providerProfileId,
  supportedSizes: [data.size],
  defaultSize2k: data.size,
  supportedQualities,
  supportedFormats,
  maxOutputCount: 1,
  ...overrides,
})

const renderImageParameters = (
  model: WorkflowImageModelOption,
  nodeData: WorkflowImageGenerationNode['data'] = data,
  activeOverlay: 'model' | 'parameters' | null = 'parameters',
  disabled = false,
  disabledReason?: string,
  availableModels: readonly WorkflowImageModelOption[] = [model],
): string => {
  const actions = {
    language: 'en',
    mutationsDisabled: false,
    workflow: { nodes: [], edges: [] },
    imageModelOptions: availableModels,
    onUpdateImage: () => undefined,
  } as unknown as WorkflowNodeActions

  const Harness = (): JSX.Element => {
    const { imageParameterControls } = useImageGenerationParameterControls({
      id: 'node-image',
      data: nodeData,
      actions,
      activeOverlay,
      setActiveOverlay: () => undefined,
      disabled,
      ...(disabledReason === undefined ? {} : { disabledReason }),
    })
    return <>{imageParameterControls}</>
  }

  return renderToStaticMarkup(createElement(Harness))
}

const imageModelSelection = (
  nodeData: WorkflowImageGenerationNode['data'],
  models: readonly WorkflowImageModelOption[],
): Readonly<{
  selectModel: (modelId: string) => void
  updates: Array<Readonly<{ id: string; patch: Partial<WorkflowImageGenerationNode['data']> }>>
}> => {
  const updates: Array<Readonly<{ id: string; patch: Partial<WorkflowImageGenerationNode['data']> }>> = []
  let selectModel: ((modelId: string) => void) | undefined
  const actions = {
    language: 'en',
    mutationsDisabled: false,
    workflow: { nodes: [], edges: [] },
    imageModelOptions: models,
    onUpdateImage: (id: string, patch: Partial<WorkflowImageGenerationNode['data']>) => {
      updates.push({ id, patch })
    },
  } as unknown as WorkflowNodeActions

  const Harness = (): JSX.Element => {
    const { imageParameterControls } = useImageGenerationParameterControls({
      id: 'node-image',
      data: nodeData,
      actions,
      activeOverlay: null,
      setActiveOverlay: () => undefined,
    })
    if (!isValidElement<{ children: ReactNode }>(imageParameterControls)) {
      throw new Error('Expected image parameter controls to be a React element.')
    }
    const [modelControl] = Children.toArray(imageParameterControls.props.children)
    if (!isValidElement<{ onSelect?: (modelId: string) => void }>(modelControl) || !modelControl.props.onSelect) {
      throw new Error('Expected image parameter controls to expose the model selector callback.')
    }
    selectModel = modelControl.props.onSelect
    return <>{imageParameterControls}</>
  }

  renderToStaticMarkup(createElement(Harness))
  if (!selectModel) throw new Error('Expected image parameter model selector to render.')
  return { selectModel, updates }
}

const fastVideoData = {
  label: 'Video',
  prompt: 'A lighthouse in the rain',
  provider: 'hoodmagic',
  modelConfigId: 'seedance-fast',
  model: 'doubao-seedance-2-0-fast-260128',
  resolution: '720p',
  ratio: 'adaptive',
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
  generationMode: 'text_only',
} satisfies WorkflowVideoGenerationNode['data']

const seedanceFastModel = (overrides: Partial<WorkflowVideoModelOption> = {}): WorkflowVideoModelOption => ({
  id: fastVideoData.modelConfigId ?? 'seedance-fast',
  label: 'Custom Fast model label',
  model: 'doubao-seedance-2-0-fast-260128',
  provider: 'hoodmagic',
  supportedResolutions: ['480p', '720p'],
  supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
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

const renderVideoParameters = (model: WorkflowVideoModelOption): string => {
  const actions = {
    language: 'en',
    mutationsDisabled: false,
    workflow: { nodes: [], edges: [] },
    videoModelOptions: [model],
    onUpdateVideo: () => undefined,
  } as unknown as WorkflowNodeActions
  return renderToStaticMarkup(
    createElement(
      'div',
      null,
      buildVideoGenerationParameterControls({
        id: 'node-video',
        data: { ...fastVideoData, modelConfigId: model.id, model: model.model },
        actions,
        activeOverlay: 'parameters',
        setActiveOverlay: () => undefined,
      }),
    ),
  )
}

describe('useImageGenerationParameterControls capability-aware projection', () => {
  it('exposes square 4K from the Main projection and keeps pixels internal', () => {
    const model = imageModel(['auto', 'high'], ['png'], {
      supportedSizes: ['1920x1920', '2160x2160'],
      sizeSelections: [
        { aspectRatio: '1:1', resolutionTier: '2k', size: '1920x1920', available: true, experimental: false },
        { aspectRatio: '1:1', resolutionTier: '4k', size: '2160x2160', available: true, experimental: true },
      ],
    })
    const markup = renderImageParameters(model, {
      ...data,
      size: '2160x2160',
      aspectRatio: '1:1',
      resolutionTier: '4k',
      outputFormat: 'png',
    })
    expect(markup).not.toContain('2160 × 2160')
    expect(markup).not.toContain('高分辨率实验')
    expect(markup).not.toMatch(/<button[^>]*aria-label="1:1"[^>]*disabled/)
    expect(markup).not.toContain('Output format')
  })

  it('omits the Canvas quality group and its label/summary segment when quality is not provider-controllable', () => {
    const copy = getCopy('en').canvas
    const markup = renderImageParameters(imageModel([], []))

    expect(markup).not.toContain(`<strong>${copy.qualityLabel}</strong>`)
    expect(markup).not.toContain(`${copy.qualityLabel} / ${copy.ratioLabel}`)
    expect(markup).toContain(`${copy.ratioLabel} / ${copy.resolutionLabel} / ${copy.countLabel}`)
    expect(markup).not.toContain('High ·')
    expect(markup).toContain('<strong>Ratio</strong>')
    expect(markup).toContain('<strong>Resolution</strong>')
    expect(markup).toContain('<strong>Count</strong>')
  })

  it('keeps the existing OpenAI quality group and panel label when quality is provider-controllable', () => {
    const copy = getCopy('en').canvas
    const markup = renderImageParameters(imageModel(['auto', 'low', 'medium', 'high'], ['png', 'jpeg', 'webp']))

    expect(markup).toContain(`<strong>${copy.qualityLabel}</strong>`)
    expect(markup).toContain(`${copy.qualityLabel} / ${copy.ratioLabel} / ${copy.resolutionLabel} / ${copy.countLabel}`)
    expect(markup).toContain('High ·')
  })

  it('delegates model changes to the single atomic state entry', () => {
    const explicitData = {
      ...data,
      size: '1536x2048',
      aspectRatio: '3:4',
      resolutionTier: '2k',
    } satisfies WorkflowImageGenerationNode['data']
    const sourceModel = imageModel(['auto', 'low', 'medium', 'high'], ['png', 'jpeg', 'webp'], {
      supportedSizes: ['1536x2048'],
      defaultSize2k: '1536x2048',
    })
    const incompatibleModel = {
      id: 'square-only-model',
      label: 'Square only',
      providerProfileId: 'profile-square-only',
      supportedSizes: ['4096x4096'],
      defaultSize4k: '4096x4096',
      supportedQualities: ['auto', 'low', 'medium', 'high'],
      supportedFormats: ['png', 'jpeg', 'webp'],
      maxOutputCount: 1,
    } satisfies WorkflowImageModelOption
    const interaction = imageModelSelection(explicitData, [sourceModel, incompatibleModel])

    interaction.selectModel(incompatibleModel.id)

    expect(interaction.updates).toEqual([
      {
        id: 'node-image',
        patch: expect.objectContaining({
          modelConfigId: incompatibleModel.id,
        }),
      },
    ])
  })

  it('explains unsupported parameter choices while allowing a model switch to its legal default', () => {
    const copy = getCopy('en').canvas
    const incompatibleModel = imageModel(['auto'], ['png'], {
      id: 'square-only-model',
      label: 'Square only',
      providerProfileId: 'profile-square-only',
      supportedSizes: ['1024x1024'],
      defaultSize2k: '1024x1024',
    })
    const parameterMarkup = renderImageParameters(incompatibleModel, {
      ...data,
      modelConfigId: incompatibleModel.id,
      providerProfileId: incompatibleModel.providerProfileId,
      size: '1536x2048',
      aspectRatio: '3:4',
      resolutionTier: '2k',
    })
    const modelMarkup = renderImageParameters(
      incompatibleModel,
      {
        ...data,
        modelConfigId: incompatibleModel.id,
        providerProfileId: incompatibleModel.providerProfileId,
        size: '1536x2048',
        aspectRatio: '3:4',
        resolutionTier: '2k',
      },
      'model',
      false,
      undefined,
    )

    expect(parameterMarkup).toContain(`aria-label="3:4. ${copy.imageExactSelectionUnsupported}"`)
    expect(parameterMarkup).toContain(`aria-label="2K. ${copy.imageExactSelectionUnsupported}"`)
    expect(modelMarkup).toContain('aria-label="Square only"')
    expect(modelMarkup).not.toContain(copy.parameterModelCannotPreserveSelection)
  })

  it('keeps model selection available while showing not-ready on the parameter panel', () => {
    const model = imageModel(['auto'], ['png'])
    const markup = renderImageParameters(model, { ...data, modelConfigId: 'missing-model' }, null)

    expect(markup).toMatch(
      /<button[^>]*class="select-menu-button [^"]*"[^>]*aria-label="Model: No model"[^>]*>/u,
    )
    expect(markup).not.toMatch(
      /<button[^>]*aria-label="Model: No model"[^>]*class="workflow-compact-control__trigger"[^>]*disabled=""/u,
    )
    expect(markup).toContain(
      `aria-label="Quality / Ratio / Resolution / Count: High · Adaptive · 2K · 1. ${getCopy('en').canvas.parameterConfigurationNotReady}"`,
    )
  })

  it.each([
    ['saving', getCopy('en').canvas.parameterCanvasSaving],
    ['running', getCopy('en').canvas.parameterNodeRunning],
  ] as const)('exposes the %s disable reason on image controls', (_state, reason) => {
    const markup = renderImageParameters(imageModel(['auto'], ['png']), data, null, true, reason)

    expect(markup).toContain(`data-disabled-reason="${reason}"`)
    expect(markup).toContain(reason)
  })

  it('keeps the image parameter overlay as a labelled, focusable dialog for laptop-sized workspaces', () => {
    const markup = renderImageParameters(imageModel(['auto'], ['png']), data, 'parameters')
    const trigger = markup.match(
      /<button[^>]*aria-controls="([^"]+)"[^>]*aria-expanded="true"[^>]*aria-haspopup="dialog"[^>]*>/u,
    )
    const panel = markup.match(
      /<div[^>]*id="([^"]+)"[^>]*role="dialog"[^>]*aria-label="Quality \/ Ratio \/ Resolution \/ Count"[^>]*tabindex="-1"[^>]*>/u,
    )

    expect(trigger?.[1]).toBeDefined()
    expect(panel?.[1]).toBe(trigger?.[1])
    expect(markup).toContain('aria-label="Ratio"')
    expect(markup).toContain('aria-label="Resolution"')
    expect(markup).toContain('aria-label="Count"')
  })
})

describe('buildVideoGenerationParameterControls Seedance Fast projection', () => {
  it('separates mode choices from the common video parameter summary', () => {
    const markup = renderVideoParameters(seedanceFastModel())
    expect(markup).toContain('aria-label="Video parameters"')
    expect(markup).toContain('Auto · 720P · 5s')
    expect(markup).toContain('aria-label="Generation mode"')
    expect(markup).not.toContain('Video format')
    expect(markup).toContain('role="dialog"')
  })

  it('does not infer the Fast notice solely from a user-visible label', () => {
    const markup = renderVideoParameters(
      seedanceFastModel({
        label: 'Seedance 2.0 Fast',
        model: 'custom-video-model',
      }),
    )

    expect(markup).not.toContain('Seedance 2.0 Fast supports 480p and 720p.')
  })

  it('uses one shared parameter picker for standard SD2 capabilities', () => {
    const markup = renderVideoParameters(seedanceFastModel({ supportedResolutions: ['480p', '720p', '1080p', '4k'] }))
    expect(markup.match(/aria-label="Video parameters"/g)).toHaveLength(1)
    expect(markup).toContain('Auto · 720P · 5s')
  })
})

it('hides size choices for a native source-defined image service in the secondary Canvas panel', () => {
  const markup = renderImageParameters(imageModel([], [], { sourceDefinedOutput: true, promptRequirement: 'none' }))
  expect(markup).toContain('Output dimensions follow the source and operation.')
  expect(markup).toContain('does not accept a prompt')
  expect(markup).not.toContain('layout="ratio"')
  expect(markup).not.toContain('Resolution')
})
