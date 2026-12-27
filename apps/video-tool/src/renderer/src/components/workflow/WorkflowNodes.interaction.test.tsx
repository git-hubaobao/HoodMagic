import { readFileSync } from 'node:fs'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import type {
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowImageResultNode,
  WorkflowNodeRun,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { Children, type ComponentType, createElement, isValidElement, type JSX, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ImageGenerationNodeViewDto } from '../../../../shared/video'
import {
  getImageAspectRatioOptions,
  getImageResolutionOptions,
  inferImageParameterSelection,
  resolveImageSizeForSelection,
} from '../../image/imageGenerationParameters'
import { videoOperationLabel } from '../generation/videoOperationModel'

vi.mock('@xyflow/react', async () => {
  const { createElement: createMockElement } = await import('react')
  return {
    Handle: ({ position, type, ...props }: Record<string, unknown>) =>
      createMockElement('span', {
        ...props,
        'data-position': position,
        'data-type': type,
      }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => undefined,
  }
})

import { CanvasGenerationComposerControls } from './CanvasGenerationConfigurationEditor'
import { useImageGenerationParameterControls } from './ImageGenerationParameterControls'
import { TextGenerationWorkflowNode } from './TextGenerationWorkflowNode'
import { buildVideoGenerationParameterControls } from './VideoGenerationParameterControls'
import {
  ImageGenerationWorkflowNode,
  ImageResultWorkflowNode,
  inferVideoGenerationMode,
  isVideoGenerationModeSupported,
  isWorkflowNodeEditorVisible,
  isWorkflowNodeGenerationActive,
  normalizeVideoGenerationModeForModel,
  VideoGenerationWorkflowNode,
  videoGenerationModePatchForSelection,
  type WorkflowNodeActions,
  WorkflowNodeActionsProvider,
} from './WorkflowNodes'
import type { WorkflowImageModelOption } from './workflowNodeModels'

const source = [
  './WorkflowNodes.tsx',
  './WorkflowNodeControls.tsx',
  './WorkflowParameterControls.tsx',
  './WorkflowNodeMediaControls.tsx',
  './VideoGenerationParameterControls.tsx',
  './ImageGenerationParameterControls.tsx',
  './ImageEditorParameterControls.tsx',
  './ImageGenerationWorkflowNode.tsx',
  './TextGenerationWorkflowNode.tsx',
  './VideoGenerationWorkflowNode.tsx',
  './AudioWorkflowNodes.tsx',
  '../generation/VideoParameterPicker.tsx',
  '../generation/VideoDurationPicker.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const canvasCss = readFileSync(new URL('../../canvas.css', import.meta.url), 'utf8')
const polishCss = readFileSync(new URL('../../polish.css', import.meta.url), 'utf8')
const imageMaskEditorSource = readFileSync(new URL('../generation/ImageMaskEditorSurface.tsx', import.meta.url), 'utf8')
const imageMaskComposerSource = readFileSync(new URL('../generation/ImageMaskEditorComposer.tsx', import.meta.url), 'utf8')
const imageMaskEditorCss = readFileSync(new URL('../generation/ImageMaskEditor.css', import.meta.url), 'utf8')
const canvasMediaWindowSource = readFileSync(new URL('../../features/canvasMediaWindow/CanvasMediaWindowApp.tsx', import.meta.url), 'utf8')
const mediaWindowPresentationSource = readFileSync(new URL('../../features/mediaWindow/MediaWindowPresentation.tsx', import.meta.url), 'utf8')
const canvasNodeComposerLayerSource = readFileSync(
  new URL('../../features/canvas/components/CanvasNodeComposer.tsx', import.meta.url),
  'utf8',
)
const canvasNodeTopToolsSource = readFileSync(
  new URL('../../features/canvas/components/CanvasNodeTopTools.tsx', import.meta.url),
  'utf8',
)
const imageGenerationNodeSource = readFileSync(new URL('./ImageGenerationWorkflowNode.tsx', import.meta.url), 'utf8')
const completeImage2Sizes = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '2016x864',
  '2048x1152',
  '2016x1344',
  '2048x1536',
  '1920x1920',
  '1536x2048',
  '1344x2016',
  '1152x2048',
  '3808x1632',
  '3840x2160',
  '3216x2144',
  '2880x2160',
  '2160x2160',
  '2160x2880',
  '2144x3216',
  '2160x3840',
] as const

const renderNode = (
  workflow: WorkflowDocument,
  nodeId: string,
  Node: ComponentType<any>,
  data:
    | WorkflowImageGenerationNode['data']
    | WorkflowImageResultNode['data']
    | WorkflowTextGenerationNode['data']
    | WorkflowVideoGenerationNode['data'],
  overrides: Partial<WorkflowNodeActions>,
): string => {
  const actions = {
    language: 'en',
    workflow,
    mutationsDisabled: false,
    runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
    ...overrides,
  } satisfies WorkflowNodeActions

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      // biome-ignore lint/correctness/noChildrenProp: React's createElement typing requires this component's required children prop.
      children: createElement(Node, { id: nodeId, data, selected: true }),
    }),
  )
}

const renderImageComposerControls = (
  disabled: boolean,
  disabledReason: string | undefined,
  imageModelOptions: WorkflowNodeActions['imageModelOptions'] | undefined,
): string => {
  const workflow = createPrimaryWorkflow('image-parameter-disabled', '2026-09-08T00:00:00.000Z')
  const node: WorkflowImageGenerationNode = {
    id: 'image-parameter-disabled',
    type: 'image_generation',
    position: { x: 100, y: 100 },
    data: {
      label: 'Image',
      prompt: 'A lighthouse',
      providerProfileId: 'image-provider',
      modelConfigId: 'image-model',
      size: '1024x1024',
      aspectRatio: 'smart',
      resolutionTier: '2k',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const actions = {
    language: 'en',
    workflow,
    mutationsDisabled: false,
    runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
    ...(imageModelOptions === undefined ? {} : { imageModelOptions }),
  } satisfies WorkflowNodeActions

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      // biome-ignore lint/correctness/noChildrenProp: React's createElement typing requires this component's required children prop.
      children: createElement(CanvasGenerationComposerControls, {
        audioActions: {
          modelOptions: [],
          onUpdate: () => undefined,
        },
        disabled,
        ...(disabledReason === undefined ? {} : { disabledReason }),
        node,
      }),
    }),
  )
}

const imageModelSelection = (
  nodeData: WorkflowImageGenerationNode['data'],
  imageModelOptions: readonly WorkflowImageModelOption[],
): Readonly<{
  selectModel: (modelId: string) => void
  updates: Array<Readonly<{ id: string; patch: Partial<WorkflowImageGenerationNode['data']> }>>
}> => {
  const updates: Array<Readonly<{ id: string; patch: Partial<WorkflowImageGenerationNode['data']> }>> = []
  let selectModel: ((modelId: string) => void) | undefined
  const actions = {
    language: 'en',
    mutationsDisabled: false,
    workflow: createPrimaryWorkflow('image-model-switch'),
    imageModelOptions,
    onUpdateImage: (id: string, patch: Partial<WorkflowImageGenerationNode['data']>) => {
      updates.push({ id, patch })
    },
  } as unknown as WorkflowNodeActions

  const Harness = (): JSX.Element => {
    const { imageParameterControls } = useImageGenerationParameterControls({
      id: 'image-model-switch',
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

const createActiveImageRun = (
  workflowId: string,
  node: WorkflowImageGenerationNode,
  status: WorkflowNodeRun['status'],
): WorkflowNodeRun => ({
  mediaKind: 'image',
  id: `${node.id}-${status}`,
  commandId: `command-${node.id}-${status}`,
  workflowId,
  nodeId: node.id,
  status,
  inputSnapshot: {
    promptNodeId: node.id,
    prompt: node.data.prompt ?? '',
    references: [],
    providerProfileId: node.data.providerProfileId,
    modelConfigId: node.data.modelConfigId,
    size: node.data.size,
    quality: node.data.quality,
    outputFormat: node.data.outputFormat,
    count: node.data.count,
  },
  inputFingerprint: `fingerprint-${node.id}-${status}`,
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:00.000Z',
})

const createActiveVideoRun = (
  workflowId: string,
  node: WorkflowVideoGenerationNode,
  status: WorkflowNodeRun['status'],
): WorkflowNodeRun => {
  if (!node.data.provider || !node.data.model) throw new Error('Configured video node required.')
  const provider = node.data.provider
  const model = node.data.model
  return {
    id: `${node.id}-${status}`,
    commandId: `command-${node.id}-${status}`,
    workflowId,
    nodeId: node.id,
    status,
    inputSnapshot: {
      promptNodeId: node.id,
      prompt: node.data.prompt ?? '',
      references: [],
      provider,
      providerProfileFingerprint: '',
      model,
      ...(node.data.generationMode ? { generationMode: node.data.generationMode } : {}),
      ...(node.data.modelConfigId ? { modelConfigId: node.data.modelConfigId } : {}),
      resolution: node.data.resolution,
      ratio: node.data.ratio,
      duration: node.data.duration,
      generateAudio: node.data.generateAudio,
      enableWebSearch: node.data.enableWebSearch,
      watermark: node.data.watermark,
      returnLastFrame: node.data.returnLastFrame,
    },
    inputFingerprint: `fingerprint-${node.id}-${status}`,
    request: {
      provider,
      model,
      prompt: node.data.prompt ?? '',
      mode: node.data.generationMode ?? 'text_only',
      content: [{ type: 'text', text: node.data.prompt ?? '' }],
      resolution: node.data.resolution,
      ratio: node.data.ratio,
      duration: node.data.duration,
      generateAudio: node.data.generateAudio,
    },
    createdAt: '2026-07-27T00:00:00.000Z',
    updatedAt: '2026-07-27T00:00:00.000Z',
  }
}

describe('restored generator interaction contracts', () => {
  it('reserves modified clicks for React Flow multi-selection across compact generator nodes', () => {
    expect(source.match(/event\.ctrlKey/g)).toHaveLength(4)
    expect(source.match(/event\.metaKey/g)).toHaveLength(4)
    expect(source.match(/event\.shiftKey/g)).toHaveLength(4)
  })

  it('keeps stale model configuration out of compact nodes while Composer validates execution', () => {
    const workflow = createPrimaryWorkflow('unconfigured-model-selector', '2026-07-27T00:00:00.000Z')
    const videoNode = workflow.nodes.find(
      (node): node is WorkflowVideoGenerationNode => node.type === 'video_generation',
    )
    expect(videoNode).toBeDefined()
    if (!videoNode) return
    const imageNode: WorkflowImageGenerationNode = {
      id: 'unconfigured-image',
      type: 'image_generation',
      position: { x: 100, y: 100 },
      data: {
        label: 'Image',
        prompt: 'Generate an image',
        providerProfileId: 'stale-image-provider',
        modelConfigId: 'stale-image-model',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    }
    const textNode: WorkflowTextGenerationNode = {
      id: 'unconfigured-text',
      type: 'text_generation',
      position: { x: 200, y: 100 },
      data: {
        label: 'Text',
        providerId: 'stale-text-provider',
        model: 'stale-text-model',
        prompt: 'Generate text',
        temperature: 0.7,
        maxTokens: 1024,
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageNode, textNode],
    }
    const unavailableActions = {
      getRunDisabledReason: () => 'Select an available model.',
    }
    const markup = [
      renderNode(
        nextWorkflow,
        videoNode.id,
        VideoGenerationWorkflowNode as ComponentType<any>,
        videoNode.data,
        unavailableActions,
      ),
      renderNode(
        nextWorkflow,
        imageNode.id,
        ImageGenerationWorkflowNode as ComponentType<any>,
        imageNode.data,
        unavailableActions,
      ),
      renderNode(
        nextWorkflow,
        textNode.id,
        TextGenerationWorkflowNode as ComponentType<any>,
        textNode.data,
        unavailableActions,
      ),
    ]

    for (const nodeMarkup of markup) {
      expect(nodeMarkup).not.toContain('>No model</span>')
      expect(nodeMarkup).not.toContain('workflow-node-configuration')
      expect(nodeMarkup).not.toContain('workflow-compact-control__trigger')
      expect(nodeMarkup).not.toContain('aria-label="Run"')
    }
    expect(markup.join(' ')).not.toContain('stale-text-model')
    expect(markup.join(' ')).not.toContain('stale-image-model')
    const chineseVideoMarkup = renderNode(
      nextWorkflow,
      videoNode.id,
      VideoGenerationWorkflowNode as ComponentType<any>,
      videoNode.data,
      { ...unavailableActions, language: 'zh' },
    )
    expect(chineseVideoMarkup).not.toContain('>\u65e0\u6a21\u578b</span>')
    expect(canvasNodeComposerLayerSource).toMatch(/disabled=\{actions\.mutationsDisabled\s*\|\|/u)
  })

  it('shows node editors only for a settled single-node selection', () => {
    expect(
      isWorkflowNodeEditorVisible(true, {
        selectionGestureActive: false,
        selectedNodeCount: 1,
      }),
    ).toBe(true)
    expect(
      isWorkflowNodeEditorVisible(true, {
        selectionGestureActive: true,
        selectedNodeCount: 1,
      }),
    ).toBe(false)
    expect(
      isWorkflowNodeEditorVisible(true, {
        selectionGestureActive: false,
        selectedNodeCount: 3,
      }),
    ).toBe(false)
    expect(
      isWorkflowNodeEditorVisible(false, {
        selectionGestureActive: false,
        selectedNodeCount: 1,
      }),
    ).toBe(false)
  })

  it('keeps video capability filtering in Composer rather than the static node', () => {
    const workflow = createPrimaryWorkflow('video-option-contract', '2026-07-25T00:00:00.000Z')
    const original = workflow.nodes.find(
      (node): node is WorkflowVideoGenerationNode => node.id === 'video-1' && node.type === 'video_generation',
    )
    expect(original).toBeDefined()
    if (!original) return
    const data: WorkflowVideoGenerationNode['data'] = {
      ...original.data,
      modelConfigId: 'limited-model',
      model: 'limited-model',
      provider: 'volcengine',
      resolution: '720p',
      ratio: '16:9',
      duration: 9,
      generationMode: 'first_last_frame',
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) => (node.id === original.id ? { ...original, data } : node)),
    }
    const markup = renderNode(nextWorkflow, original.id, VideoGenerationWorkflowNode as ComponentType<any>, data, {
      videoModelOptions: [
        {
          id: 'full-model',
          label: 'Full model',
          model: 'full-model',
          provider: 'volcengine',
          supportedResolutions: ['480p', '720p', '1080p'],
          supportedRatios: ['adaptive', '16:9', '9:16'],
          durationMin: 4,
          durationMax: 15,
          allowSmartDuration: true,
          supportsAudio: true,
          supportsWebSearch: true,
          supportsOmniReference: true,
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
        },
        {
          id: 'limited-model',
          label: 'Limited model',
          model: 'limited-model',
          provider: 'volcengine',
          supportedResolutions: ['480p', '720p'],
          supportedRatios: ['adaptive', '16:9'],
          durationMin: 8,
          durationMax: 10,
          allowSmartDuration: false,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsOmniReference: false,
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
        },
      ],
    })

    expect(markup).not.toContain('Limited model')
    expect(markup).not.toContain('16:9 · 720p')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('workflow-compact-control__trigger')
    expect(markup).not.toContain('workflow-parameter-control__trigger')
    expect(markup).not.toContain('class="workflow-parameter-panel"')
    expect(markup).not.toContain('class="workflow-parameter-option"')
  })

  it('enforces video capability choices through the mounted native Composer controls', async () => {
    const { result } = await runElectronRendererAudit<{ unsupportedDisabled: boolean; supportedEnabled: boolean; legalChoice: boolean; disabledDoesNotChoose: boolean; ratiosLimited: boolean; durationBounded: boolean }>({
      label: 'video-capability-controls', graphics: 'warp', width: 1000, height: 700,
      module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoParameterPicker} from '/src/renderer/src/components/generation/VideoParameterPicker.tsx';
import {auditBridge,runRendererAudit,waitForAudit as wait,nextPaint as paint} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:100px';document.body.append(host);const changes=[];
flushSync(()=>createRoot(host).render(h(VideoParameterPicker,{aspectRatio:'16:9',resolution:'720p',duration:9,onChange:value=>changes.push(value),capabilities:{supportedResolutions:['480p','720p'],supportedRatios:['adaptive','16:9'],durationMin:8,durationMax:10,allowSmartDuration:false},chinese:false})));
const click=async element=>{const b=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:b.x+b.width/2,y:b.y+b.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
runRendererAudit(async()=>{await click(host.querySelector('button'));const panel=await wait(()=>document.querySelector('.video-parameter-popover'),'video parameters');const choice=text=>[...panel.querySelectorAll('button')].find(button=>button.textContent.trim()===text);const result={unsupportedDisabled:choice('1080P').disabled&&choice('4K').disabled,supportedEnabled:!choice('480P').disabled&&!choice('720P').disabled,ratiosLimited:!!choice('16:9')&&!choice('9:16'),durationBounded:panel.querySelector('input[type=range]').min==='8'&&panel.querySelector('input[type=range]').max==='10'&&!panel.querySelector('input[type=checkbox]')};await click(choice('1080P'));result.disabledDoesNotChoose=changes.length===0;await click(choice('480P'));result.legalChoice=JSON.stringify(changes)==='[{"resolution":"480p"}]';return result});
`,
    })
    expect(result).toEqual({ unsupportedDisabled: true, supportedEnabled: true, legalChoice: true, disabledDoesNotChoose: true, ratiosLimited: true, durationBounded: true })
  }, 75_000)

  it.each(['seedance-2-0-fast', 'seedance-2-0-mini'])(
    'does not infer fallback %s capabilities from the model name',
    (model) => {
      const workflow = createPrimaryWorkflow('fallback-resolution-contract', '2026-07-25T00:00:00.000Z')
      const original = workflow.nodes.find(
        (node): node is WorkflowVideoGenerationNode => node.id === 'video-1' && node.type === 'video_generation',
      )
      expect(original).toBeDefined()
      if (!original) return
      const data: WorkflowVideoGenerationNode['data'] = {
        ...original.data,
        model,
        resolution: '720p',
      }
      delete data.modelConfigId
      const nextWorkflow: WorkflowDocument = {
        ...workflow,
        nodes: workflow.nodes.map((node) => (node.id === original.id ? { ...original, data } : node)),
      }
      const markup = renderNode(nextWorkflow, original.id, VideoGenerationWorkflowNode as ComponentType<any>, data, {})

      expect(markup).not.toContain('>No model</span>')
      expect(markup).not.toContain('16:9 · 720p')
      expect(markup).not.toContain('workflow-parameter-control__trigger')
      expect(markup).not.toContain('class="workflow-parameter-panel"')
      expect(source).toContain('supportedResolutions: [data.resolution]')
      expect(source).not.toContain("configuredModelName.includes('seedance-2-0-fast')")
      expect(source).not.toContain("configuredModelName.includes('seedance-2-0-mini')")
    },
  )

  it('keeps complete image parameters in Composer rather than the image card', () => {
    const workflow = createPrimaryWorkflow('image-parameter-panel', '2026-07-26T00:00:00.000Z')
    const imageNode: WorkflowImageGenerationNode = {
      id: 'image-parameter-node',
      type: 'image_generation',
      position: { x: 120, y: 100 },
      data: {
        label: 'Image',
        prompt: 'A paper-cut forest',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '3840x2160',
        quality: 'high',
        outputFormat: 'png',
        count: 3,
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageNode],
    }
    const markup = renderNode(
      nextWorkflow,
      imageNode.id,
      ImageGenerationWorkflowNode as ComponentType<any>,
      imageNode.data,
      {
        imageModelOptions: [
          {
            id: 'image-model',
            label: 'Image model',
            providerProfileId: 'image-provider',
            supportedSizes: completeImage2Sizes,
            supportedQualities: ['auto', 'high'],
            maxOutputCount: 4,
          },
        ],
      },
    )

    expect(markup).not.toContain('Image model')
    expect(markup).not.toContain('3840x2160')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('workflow-compact-control__trigger')
    expect(markup).not.toContain('workflow-parameter-control__trigger')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('<select')
    expect(markup).not.toContain('class="workflow-parameter-panel"')
    expect(markup).not.toContain('class="workflow-parameter-option"')
    expect(source).toContain('const showQualityControl = currentModel.supportedQualities.length > 0')
    expect(source).toContain('label={imageParameterLabel}')
    expect(source).toContain('{showQualityControl ? (')
    expect(source).toContain('label={t.qualityLabel}')
    expect(source).toMatch(/<WorkflowParameterOptionGroup\s+label=\{t\.ratioLabel\}\s+layout="ratio"/u)
    expect(source).toMatch(/<WorkflowParameterOptionGroup\s+label=\{t\.resolutionLabel\}\s+layout="resolution"/u)
    expect(source).toMatch(/<WorkflowParameterOptionGroup\s+label=\{t\.countLabel\}\s+layout="count"/u)
    expect(source).toContain('getImageResolutionOptions()')
    expect(source).toContain('option.value.toUpperCase()')
    expect(source).toContain('Math.max(1, imageAdvancedOutputCountLimit(currentModel, data.advancedOptions))')
    expect(source).toContain('disabled: !currentModel.supportedQualities.includes(quality)')
  })

  it('resolves every Image 2 aspect ratio and both 2K/4K tiers', () => {
    expect(getImageAspectRatioOptions().map((option) => option.value)).toEqual([
      'smart',
      '21:9',
      '16:9',
      '3:2',
      '4:3',
      '1:1',
      '3:4',
      '2:3',
      '9:16',
    ])
    expect(getImageResolutionOptions().map((option) => option.value)).toEqual(['512px', '1k', '2k', '4k'])

    const supportedSelections = completeImage2Sizes.map((size) => inferImageParameterSelection(size))
    const supportedRatios = new Set(supportedSelections.map(({ ratio }) => ratio))
    const supportedResolutions = new Set(supportedSelections.map(({ resolution }) => resolution))
    expect(
      getImageAspectRatioOptions()
        .filter(({ value }) => value !== 'smart' && !supportedRatios.has(value))
        .map(({ value }) => value),
    ).toEqual([])
    expect(
      getImageResolutionOptions()
        .filter(({ value }) => (value === '2k' || value === '4k') && !supportedResolutions.has(value))
        .map(({ value }) => value),
    ).toEqual([])
    for (const { value: ratio } of getImageAspectRatioOptions()) {
      for (const { value: resolution } of getImageResolutionOptions().filter(
        ({ value }) => value === '2k' || value === '4k',
      )) {
        expect(
          resolveImageSizeForSelection({
            ratio,
            resolution,
            supportedSizes: completeImage2Sizes,
            ...(resolution === '2k' ? { defaultSize: '1920x1920' } : { defaultSize: '2160x2160' }),
          }),
        ).not.toBe('')
      }
    }
  })

  it('propagates Canvas image-parameter locks and configuration readiness to the accessible controls', () => {
    const activeMarkup = renderImageComposerControls(
      true,
      'This node is running. Parameters can be edited after it finishes.',
      [
        {
          id: 'image-model',
          label: 'Image model',
          providerProfileId: 'image-provider',
          supportedSizes: ['1024x1024'],
          defaultSize2k: '1024x1024',
          supportedQualities: ['auto'],
          maxOutputCount: 1,
        },
      ],
    )
    const unconfiguredMarkup = renderImageComposerControls(false, undefined, undefined)

    expect(activeMarkup).toContain(
      'data-disabled-reason="This node is running. Parameters can be edited after it finishes."',
    )
    expect(activeMarkup).toContain('disabled=""')
    expect(unconfiguredMarkup).toContain('data-disabled-reason="The current model configuration is not ready."')
  })

  it('keeps Composer screen-space dimensions and shared top tools compact without node footers', () => {
    const ruleFor = (selector: string): string => {
      const normalized = canvasCss.replace(/^[ \t]+/gmu, '')
      const start = normalized.indexOf(selector)
      expect(start, `Missing CSS rule: ${selector}`).toBeGreaterThanOrEqual(0)
      return normalized.slice(start, normalized.indexOf('}', start) + 1)
    }
    const lastRuleFor = (selector: string): string => {
      const start = canvasCss.lastIndexOf(selector)
      expect(start).toBeGreaterThanOrEqual(0)
      return canvasCss.slice(start, canvasCss.indexOf('}', start) + 1)
    }
    const composerRule = ruleFor('.canvas-workbench .canvas-node-composer {')
    const nodeToolsRule = ruleFor('.canvas-workbench .canvas-node-top-tools')
    const inputBarRule = ruleFor('.canvas-workbench .canvas-node-composer__input-bar')
    const bottomBarRule = ruleFor('.canvas-workbench .canvas-node-composer__bottom-bar')
    const controlsRule = ruleFor('.canvas-workbench .canvas-node-composer__controls')
    const controlRule = ruleFor('.canvas-workbench .canvas-node-composer__controls .workflow-parameter-control')
    const panelRule = ruleFor('.canvas-workbench .canvas-node-composer__controls .workflow-parameter-panel')
    const actionRule = lastRuleFor('.canvas-workbench .canvas-node-composer__footer button {')

    expect(composerRule).toContain('width: 700px')
    expect(composerRule).toContain('max-width: calc(var(--canvas-node-composer-stage-width, 100%) - 24px)')
    expect(composerRule).toContain('min-height: 0')
    expect(composerRule).toContain('max-height: calc(var(--canvas-node-composer-stage-height, 100%) - 24px)')
    expect(composerRule).toContain('pointer-events: auto')
    // Media modes share the same host geometry. Type-specific rules may lay out
    // inner controls but must not reintroduce different outer Composer sizes.
    for (const nodeType of ['text_generation', 'image_generation', 'video_generation', 'audio_generation']) {
      const selector = `.canvas-workbench .canvas-node-composer[data-node-type="${nodeType}"]`
      const outerRule = [...canvasCss.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find((match) => match[1]?.trim() === selector)
      expect(outerRule?.[2] ?? '').not.toMatch(/(?:^|;)\s*(?:width|height|min-height|max-height)\s*:/u)
    }
    expect(nodeToolsRule).toContain('position: absolute')
    expect(nodeToolsRule).toContain('z-index: 46')
    expect(nodeToolsRule).toContain('pointer-events: auto')
    expect(inputBarRule).toContain('min-height: 38px')
    expect(bottomBarRule).toContain('height: 38px')
    expect(controlsRule).toContain('overflow: visible')
    expect(controlRule).toContain('flex: 0 1 156px')
    expect(panelRule).toContain('max-height: 300px')
    expect(actionRule).toContain('width: 32px')
    expect(actionRule).toContain('height: 32px')
    expect(canvasCss).toContain('@media (max-width: 720px)')
    expect(canvasCss).toContain('max-width: calc(var(--canvas-node-composer-stage-width, 100%) - 16px)')
    expect(canvasNodeComposerLayerSource).toContain('--canvas-node-composer-stage-width')
    expect(canvasNodeComposerLayerSource).not.toContain('canvas-node-composer__node-tools')
    expect(canvasNodeTopToolsSource).toContain('canvas-node-top-tools')
    expect(canvasNodeTopToolsSource).toContain('NodeUploadControl')
    expect(canvasNodeComposerLayerSource).toContain('<ComposerSubmit')
    expect(canvasNodeComposerLayerSource).toContain('copy.canvas.run')
  })

  it('keeps execution in Composer while compact nodes retain active generation feedback', () => {
    const workflow = createPrimaryWorkflow('shared-run-feedback', '2026-07-27T00:00:00.000Z')
    const videoNode = workflow.nodes.find(
      (node): node is WorkflowVideoGenerationNode => node.type === 'video_generation',
    )
    expect(videoNode).toBeDefined()
    if (!videoNode) return
    const configuredVideoNode: WorkflowVideoGenerationNode = {
      ...videoNode,
      data: {
        ...videoNode.data,
        provider: 'hoodmagic',
        model: 'seedance-2-0-fast',
        modelConfigId: 'video-model',
      },
    }
    const imageNode: WorkflowImageGenerationNode = {
      id: 'active-image',
      type: 'image_generation',
      position: { x: 120, y: 100 },
      data: {
        label: 'Image',
        prompt: 'A paper-cut forest',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1920x1920',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    }
    const textNode: WorkflowTextGenerationNode = {
      id: 'active-text',
      type: 'text_generation',
      position: { x: 220, y: 100 },
      data: {
        label: 'Text',
        providerId: 'text-provider',
        model: 'gpt-5.5',
        prompt: 'Write a synopsis',
        temperature: 0.7,
        maxTokens: 1024,
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [
        ...workflow.nodes.map((node) => (node.id === configuredVideoNode.id ? configuredVideoNode : node)),
        imageNode,
        textNode,
      ],
    }
    const imageRun = createActiveImageRun(nextWorkflow.id, imageNode, 'preparing')
    const videoRun = createActiveVideoRun(nextWorkflow.id, configuredVideoNode, 'queued')
    const markups = [
      renderNode(nextWorkflow, textNode.id, TextGenerationWorkflowNode as ComponentType<any>, textNode.data, {
        runningNodeIds: new Set([textNode.id]),
      }),
      renderNode(nextWorkflow, imageNode.id, ImageGenerationWorkflowNode as ComponentType<any>, imageNode.data, {
        runsByNodeId: new Map([[imageNode.id, [imageRun]]]),
      }),
      renderNode(
        nextWorkflow,
        configuredVideoNode.id,
        VideoGenerationWorkflowNode as ComponentType<any>,
        configuredVideoNode.data,
        {
          runsByNodeId: new Map([[configuredVideoNode.id, [videoRun]]]),
        },
      ),
    ]

    for (const markup of markups) {
      expect(markup).not.toContain('workflow-node-bottom-bar')
      expect(markup).not.toContain('workflow-node-run-button')
      expect(markup).not.toContain('aria-label="Run"')
      expect(markup).toContain('class="workflow-node-generation-status"')
      expect(markup).toContain('role="progressbar"')
    }
    expect(markups[0]).toContain('workflow-text-preview__loading-surface')
    expect(markups[0]).not.toContain('Double-click to edit...')
    expect(markups[0]).not.toContain('\u53cc\u51fb\u5f00\u59cb\u7f16\u8f91')
  })

  it('continues active feedback after local submission hands off to a persisted run', () => {
    const nodeId = 'generation-node'
    const activeRun = createActiveImageRun(
      'active-state-workflow',
      {
        id: nodeId,
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Image',
          prompt: 'Generate',
          providerProfileId: 'provider',
          modelConfigId: 'model',
          size: '1920x1920',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
      'running',
    )
    const terminalRun = { ...activeRun, status: 'succeeded' as const }

    expect(isWorkflowNodeGenerationActive(nodeId, new Set([nodeId]), new Map())).toBe(true)
    expect(isWorkflowNodeGenerationActive(nodeId, new Set(), new Map([[nodeId, [activeRun]]]))).toBe(true)
    expect(isWorkflowNodeGenerationActive(nodeId, new Set(), new Map([[nodeId, [terminalRun]]]))).toBe(false)
  })

  it('separates image mask tools from the following integrated generation composer', () => {
    const rowSelector = '.image-mask-editor__control-row'
    const rowStart = imageMaskEditorCss.indexOf(rowSelector)
    const rowRule = imageMaskEditorCss.slice(rowStart, imageMaskEditorCss.indexOf('}', rowStart) + 1)
    const sourceRowStart = imageMaskEditorSource.indexOf('className="image-mask-editor__control-row"')

    expect(sourceRowStart).toBeGreaterThanOrEqual(0)
    expect(imageMaskEditorSource.indexOf('className="image-mask-editor__tools"', sourceRowStart)).toBeGreaterThan(
      sourceRowStart,
    )
    expect(imageMaskEditorSource.indexOf('<ImageMaskEditorComposer', sourceRowStart)).toBeGreaterThan(
      sourceRowStart,
    )
    expect(imageMaskEditorSource).not.toContain('image-mask-editor__parameter-dock')
    expect(imageMaskComposerSource).toContain('<MediaComposer')
    expect(imageMaskComposerSource).toContain('className="image-mask-editor__parameter-controls"')
    expect(rowStart).toBeGreaterThanOrEqual(0)
    expect(rowRule).toContain('display: flex')
    expect(rowRule).toContain('align-items: center')
  })

  it('keeps image-edit sizing on Original by default and excludes output count', () => {
    const workflow = createPrimaryWorkflow('image-edit-parameters', '2026-07-27T00:00:00.000Z')
    const imageNode: WorkflowImageGenerationNode = {
      id: 'image-edit-node',
      type: 'image_generation',
      position: { x: 120, y: 100 },
      data: {
        label: 'Image editor',
        prompt: 'Replace the marked area',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1920x1920',
        quality: 'high',
        outputFormat: 'png',
        count: 4,
        functionMode: 'image_editor',
        sourceAsset: {
          assetId: 'source-image',
          assetUrl: 'https://example.com/source.png',
          name: 'Source image',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageNode],
    }
    const markup = renderNode(
      nextWorkflow,
      imageNode.id,
      ImageGenerationWorkflowNode as ComponentType<any>,
      imageNode.data,
      {
        editingImageNodeId: imageNode.id,
        imageModelOptions: [
          {
            id: 'image-model',
            label: 'Image 2',
            providerProfileId: 'image-provider',
            supportedSizes: completeImage2Sizes,
            supportedQualities: ['auto', 'low', 'medium', 'high'],
            maxOutputCount: 4,
          },
        ],
        onCancelImageMaskEditor: () => undefined,
        onSubmitImageMaskEdit: async () => undefined,
      },
    )
    const editControlsStart = source.indexOf('const imageEditParameterControls =')
    const editControlsEnd = source.indexOf('useEffect(() =>', editControlsStart)
    const editControlsSource = source.slice(editControlsStart, editControlsEnd)

    expect(markup).not.toContain('Original')
    expect(markup).not.toContain('Count')
    expect(editControlsSource).toContain('label={`${t.qualityLabel} / ${t.ratioLabel} / ${t.resolutionLabel}`}')
    expect(editControlsSource).not.toContain('t.countLabel')
    expect(imageGenerationNodeSource).not.toContain('<ImageMaskEditor')
    expect(canvasMediaWindowSource).toContain('<ImageWindowParameters')
    expect(mediaWindowPresentationSource).not.toContain('maxOutputCount')
  })

  it('opens image editing from the centered card action while upload remains outside the React Flow node', () => {
    expect(source).toContain('workflow-image-editor-trigger')
    expect(source).toContain('onPointerDown={(event) => event.stopPropagation()}')
    expect(source).toContain('onPointerUp={(event) => event.stopPropagation()}')
    expect(canvasNodeComposerLayerSource).not.toContain('CanvasNodeComposerImageMaskAction')
    expect(imageGenerationNodeSource).not.toContain('workflow-node-upload')
    expect(imageGenerationNodeSource).toContain("nativeWindow.open(editorEntry, 'edit')")
    expect(imageGenerationNodeSource).not.toContain('actions.onOpenImageMaskEditor?.(id)')
  })

  it('uses compact corner progress only for active image-editor nodes', () => {
    const workflow = createPrimaryWorkflow('image-editor-progress', '2026-08-28T00:00:00.000Z')
    const imageEditorNode: WorkflowImageGenerationNode = {
      id: 'image-editor-progress',
      type: 'image_generation',
      position: { x: 120, y: 100 },
      data: {
        label: 'Image editor',
        prompt: 'Update the image',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1920x1920',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        functionMode: 'image_editor',
      },
    }
    const { functionMode: _imageEditorFunctionMode, ...imageGenerationData } = imageEditorNode.data
    const imageNode: WorkflowImageGenerationNode = {
      ...imageEditorNode,
      id: 'image-generation-progress',
      data: {
        ...imageGenerationData,
        label: 'Image',
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageEditorNode, imageNode],
    }
    const imageEditorMarkup = renderNode(
      nextWorkflow,
      imageEditorNode.id,
      ImageGenerationWorkflowNode,
      imageEditorNode.data,
      {
        runningNodeIds: new Set([imageEditorNode.id]),
      },
    )
    const imageMarkup = renderNode(nextWorkflow, imageNode.id, ImageGenerationWorkflowNode, imageNode.data, {
      runningNodeIds: new Set([imageNode.id]),
    })

    expect(imageEditorMarkup).toContain('data-function-mode="image_editor"')
    expect(imageEditorMarkup).toContain('workflow-image-editor-trigger')
    expect(imageEditorMarkup).toContain('data-generation-progress-ring="true"')
    expect(imageEditorMarkup).toContain('data-generation-progress-placement="image-editor-corner"')
    expect(imageMarkup).toContain('data-function-mode="generate"')
    expect(imageMarkup).toContain('data-generation-progress-ring="true"')
    expect(imageMarkup).toContain('data-generation-progress-placement="center"')
    expect(imageMarkup).not.toContain('workflow-image-editor-trigger')
    expect(canvasCss).toMatch(
      /\.workflow-node-generation-status\[data-generation-progress-placement="image-editor-corner"\]\s*\{[^}]*inset:\s*8px auto auto 8px;[^}]*width:\s*28px;[^}]*height:\s*28px;/su,
    )
    expect(canvasCss).toMatch(
      /\.workflow-node-generation-status\[data-generation-progress-placement="image-editor-corner"\]\s*\.workflow-node-generation-ring\s*\{[^}]*width:\s*28px;[^}]*height:\s*28px;/su,
    )
  })

  it('keeps video duration independently scrollable and preserves full generation-mode labels', () => {
    expect(source).toContain('const WorkflowDurationSelector =')
    expect(source).toContain('className="workflow-duration-selector__scroller"')
    expect(source).toContain('<VideoDurationPicker')
    expect(source).toContain('layout="generation-mode"')
    expect(videoOperationLabel('first_last_frame', true)).toBe('首尾帧参考')
    expect(videoOperationLabel('first_last_frame', false)).toBe('First and last frame references')
    expect(canvasCss).toMatch(
      /\.workflow-duration-selector__scroller\s*\{[^}]*grid-auto-flow:\s*column;[^}]*overflow-x:\s*auto;/su,
    )
    expect(canvasCss).toMatch(
      /\.workflow-parameter-option-grid\[data-layout="generation-mode"\] \.workflow-parameter-option > span\s*\{[^}]*overflow:\s*visible;[^}]*text-overflow:\s*clip;[^}]*white-space:\s*normal;/su,
    )
  })

  it('preserves legacy reference-mode inference without rendering controls in the static node', () => {
    const workflow = createPrimaryWorkflow('legacy-reference-mode', '2026-07-25T00:00:00.000Z')
    const node = workflow.nodes.find(
      (candidate): candidate is WorkflowVideoGenerationNode =>
        candidate.id === 'video-1' && candidate.type === 'video_generation',
    )
    expect(node).toBeDefined()
    if (!node) return
    const referenceCapableModel = {
      id: 'reference-model',
      label: 'Reference model',
      model: 'reference-model',
      provider: 'volcengine' as const,
      supportedResolutions: ['720p'] as const,
      supportedRatios: ['16:9'] as const,
      durationMin: 4,
      durationMax: 15,
      allowSmartDuration: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsOmniReference: true,
      supportsFirstFrame: true,
      supportsFirstLastFrame: true,
    }
    const baseData: WorkflowVideoGenerationNode['data'] = {
      ...node.data,
      modelConfigId: referenceCapableModel.id,
      model: referenceCapableModel.model,
      provider: referenceCapableModel.provider,
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
    }
    delete baseData.generationMode
    const sourceAssetData: WorkflowVideoGenerationNode['data'] = {
      ...baseData,
      sourceAsset: {
        assetId: 'legacy-bound-video',
        assetUrl: 'asset://legacy-bound-video',
        name: 'Legacy bound video',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    const sourceWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((candidate) =>
        candidate.id === node.id ? { ...node, data: sourceAssetData } : candidate,
      ),
    }
    const edgeWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((candidate) => (candidate.id === node.id ? { ...node, data: baseData } : candidate)),
      edges: [
        ...workflow.edges,
        {
          id: 'legacy-reference-edge',
          sourceNodeId: 'image-legacy-reference',
          sourceHandle: 'image',
          targetNodeId: node.id,
          targetHandle: 'referenceImages',
          order: 0,
        },
      ],
    }
    const sourceMarkup = renderNode(
      sourceWorkflow,
      node.id,
      VideoGenerationWorkflowNode as ComponentType<any>,
      sourceAssetData,
      { videoModelOptions: [referenceCapableModel] },
    )
    const edgeMarkup = renderNode(edgeWorkflow, node.id, VideoGenerationWorkflowNode as ComponentType<any>, baseData, {
      videoModelOptions: [referenceCapableModel],
    })

    for (const markup of [sourceMarkup, edgeMarkup]) {
      expect(markup).not.toContain('Reference model')
      expect(markup).not.toContain('16:9 · 720p')
      expect(markup).not.toContain('workflow-parameter-control__trigger')
      expect(markup).not.toContain('class="workflow-parameter-panel"')
    }
    expect(inferVideoGenerationMode(undefined, true)).toBe('reference')
  })

  it('keeps supported generation modes and falls unsupported modes back to text only', () => {
    const firstFrameOnly = {
      supportsFirstFrame: true,
      supportsFirstLastFrame: false,
      supportsOmniReference: false,
    }
    expect(isVideoGenerationModeSupported('text_only', firstFrameOnly)).toBe(true)
    expect(isVideoGenerationModeSupported('first_frame', firstFrameOnly)).toBe(true)
    expect(isVideoGenerationModeSupported('first_last_frame', firstFrameOnly)).toBe(false)
    expect(isVideoGenerationModeSupported('reference', firstFrameOnly)).toBe(false)
    expect(normalizeVideoGenerationModeForModel('first_frame', firstFrameOnly)).toBe('first_frame')
    expect(normalizeVideoGenerationModeForModel('reference', firstFrameOnly)).toBe('text_only')
    expect(inferVideoGenerationMode(undefined, false)).toBe('text_only')
    expect(inferVideoGenerationMode(undefined, true)).toBe('reference')
    expect(inferVideoGenerationMode('first_frame', true)).toBe('first_frame')
    expect(videoGenerationModePatchForSelection('reference', firstFrameOnly)).toBeUndefined()
    expect(videoGenerationModePatchForSelection('first_frame', firstFrameOnly)).toEqual({
      generationMode: 'first_frame',
    })
  })

  it('places the labeled Run action in the shared Composer footer', () => {
    const workflow = createPrimaryWorkflow('run-icon-contract', '2026-07-25T00:00:00.000Z')
    const node = workflow.nodes.find(
      (candidate): candidate is WorkflowVideoGenerationNode =>
        candidate.id === 'video-1' && candidate.type === 'video_generation',
    )
    expect(node).toBeDefined()
    if (!node) return
    const markup = renderNode(workflow, node.id, VideoGenerationWorkflowNode as ComponentType<any>, node.data, {})

    expect(markup).not.toContain('aria-label="Run"')
    expect(markup).not.toContain('workflow-node-bottom-bar')
    expect(canvasNodeComposerLayerSource).toContain('submit={mediaSubmit}')
    expect(canvasNodeComposerLayerSource).toContain('<ComposerSubmit')
  })

  it('disables native image dragging while leaving the preview wrapper as a node drag surface', () => {
    const workflow = createPrimaryWorkflow('image-drag-contract', '2026-07-25T00:00:00.000Z')
    const imageNode: WorkflowImageGenerationNode = {
      id: 'image-drag-node',
      type: 'image_generation',
      position: { x: 100, y: 100 },
      data: {
        label: 'Image',
        prompt: 'A mountain lake',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        functionMode: 'image_editor',
        sourceAsset: {
          assetId: 'uploaded-image',
          assetUrl: 'asset://uploaded-image',
          previewUrl: 'https://example.com/uploaded-image.png',
          name: 'Uploaded image',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageNode],
    }
    const markup = renderNode(
      nextWorkflow,
      imageNode.id,
      ImageGenerationWorkflowNode as ComponentType<any>,
      imageNode.data,
      {},
    )
    const preview = markup.match(
      /<div class="workflow-generator-preview workflow-unified-preview workflow-unified-preview-image[^"]*">[\s\S]*?<\/div>/u,
    )?.[0]

    const previewImage = preview?.match(/<img[^>]*>/u)?.[0]
    expect(previewImage).toMatch(
      /(?=[^>]*draggable="false")(?=[^>]*src="https:\/\/example\.com\/uploaded-image\.png")/u,
    )
    expect(previewImage).not.toContain('nodrag')
  })

  it('renders the V2 active image through ArtifactPreview without static version lifecycle controls', () => {
    const workflow = createPrimaryWorkflow('image-v2-preview', '2026-07-28T00:00:00.000Z')
    const imageNode: WorkflowImageGenerationNode = {
      id: 'image-v2',
      type: 'image_generation',
      position: { x: 100, y: 100 },
      data: {
        label: 'Image V2',
        prompt: 'A mountain lake',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
      },
    }
    const nextWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [...workflow.nodes, imageNode],
    }
    const succeededRun = {
      id: 'run-v2',
      status: 'succeeded',
      acceptedAt: '2026-07-28T00:00:00.000Z',
      outputSummary: { failedOutputCount: 1 },
    }
    const failedRun = {
      id: 'run-failed',
      status: 'failed',
      acceptedAt: '2026-07-27T00:00:00.000Z',
    }
    const artifacts = [0, 1].map((outputIndex) => ({
      id: `artifact-v2-${outputIndex}`,
      runId: succeededRun.id,
      workflowId: nextWorkflow.id,
      nodeId: imageNode.id,
      mediaKind: 'image',
      role: outputIndex === 0 ? 'primary' : 'alternate',
      outputIndex,
      isPrimary: outputIndex === 0,
      availability: 'available',
      locator: {
        kind: 'controlled_local',
        url: `hoodmagic-image://artifact/artifact-v2-${outputIndex}`,
      },
      contentIdentity: `sha256:${outputIndex}`,
      metadata: {},
      createdAt: '2026-07-28T00:01:00.000Z',
    }))
    const imageView = {
      runtimeV2Enabled: true,
      runs: [succeededRun, failedRun],
      artifacts,
      activeArtifact: artifacts[0],
      selection: {
        id: 'selection-v2',
        workflowId: nextWorkflow.id,
        nodeId: imageNode.id,
        policy: 'pinned',
        availability: 'available',
        revision: 2,
        hasNewerVersion: false,
        runId: succeededRun.id,
        artifactId: artifacts[0]?.id,
        updatedAt: '2026-07-28T00:01:00.000Z',
      },
    } as unknown as ImageGenerationNodeViewDto
    const markup = renderNode(nextWorkflow, imageNode.id, ImageGenerationWorkflowNode, imageNode.data, {
      imageGenerationViews: new Map([[imageNode.id, imageView]]),
    })

    expect(markup).toContain('src="hoodmagic-image://artifact/artifact-v2-0"')
    expect(markup).not.toContain('>1/2<')
    expect(markup).not.toContain('aria-label="Automatically selecting the latest successful version"')
    expect(markup).not.toContain('aria-label="Retry"')
    expect(markup).not.toContain('2 successful image(s) were preserved; 1 did not succeed.')
    expect(markup).not.toContain('workflow-node-bottom-bar')
    expect(markup).not.toContain('task-1')
    expect(markup).not.toContain('https://')
  })

  it("restores a pinned V2 result preview from the source node's local artifact view", () => {
    const imageNode: WorkflowImageGenerationNode = {
      id: 'image-source-v2',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image source',
        prompt: 'A durable local image',
        providerProfileId: 'provider-v2',
        modelConfigId: 'model-v2',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    }
    const resultNode: WorkflowImageResultNode = {
      id: 'image-result-v2',
      type: 'image_result',
      position: { x: 400, y: 0 },
      data: {
        name: 'Pinned image',
        binding: {
          mode: 'pinned',
          sourceNodeId: imageNode.id,
          runId: 'run-v2',
          artifactId: 'artifact-v2',
        },
      },
    }
    const baseWorkflow = createPrimaryWorkflow('workflow-result-preview', '2026-07-28T00:00:00.000Z')
    const restoredWorkflow: WorkflowDocument = {
      ...baseWorkflow,
      nodes: [...baseWorkflow.nodes, imageNode, resultNode],
    }
    const localArtifact = {
      id: 'artifact-v2',
      runId: 'run-v2',
      workflowId: restoredWorkflow.id,
      nodeId: imageNode.id,
      mediaKind: 'image',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: {
        kind: 'controlled_local',
        url: 'hoodmagic-image://artifact/artifact-v2',
      },
      contentIdentity: 'sha256:durable',
      metadata: { mimeType: 'image/png' },
      createdAt: '2026-07-28T00:01:00.000Z',
    }
    const restoredView = {
      runtimeV2Enabled: true,
      runs: [],
      artifacts: [localArtifact],
    } as unknown as ImageGenerationNodeViewDto

    const markup = renderNode(restoredWorkflow, resultNode.id, ImageResultWorkflowNode, resultNode.data, {
      imageGenerationViews: new Map([[imageNode.id, restoredView]]),
    })

    expect(markup).toContain('src="hoodmagic-image://artifact/artifact-v2"')
    expect(markup).toContain('image/png')
    expect(markup).not.toContain('https://')
  })

  it('normalizes video parameters without inventing a mode for older nodes', () => {
    const workflow = createPrimaryWorkflow('video-model-switch')
    const node = workflow.nodes.find((item): item is WorkflowVideoGenerationNode => item.type === 'video_generation')
    if (!node) throw new Error('Missing video node')
    const update = vi.fn()
    const actions: WorkflowNodeActions = {
      language: 'en', workflow, mutationsDisabled: false,
      runsByNodeId: new Map(), runningNodeIds: new Set(), modifiedNodeIds: new Set(),
      getMentionCandidates: () => [], hasMentionConsumers: () => false,
      onPromptChange: () => undefined, onPromptMentionSelect: () => false,
      onRunNode: () => undefined, getRunDisabledReason: () => undefined,
      onUpdateVideo: update,
      videoModelOptions: [{
        id: 'source', label: 'Source', model: 'source-model',
        operations: { reference: 'ready', edit: 'ready' },
        supportedResolutions: ['720p'], supportedRatios: ['16:9'],
        durationMin: 2, durationMax: 10, allowSmartDuration: false,
        supportsAudio: true, supportsWebSearch: true, supportsLastFrame: true,
        supportsOmniReference: true, supportsFirstFrame: false, supportsFirstLastFrame: false,
      }, {
        id: 'limited', label: 'Limited', model: 'limited-model',
        operations: { reference: 'ready', edit: 'unsupported' },
        supportedResolutions: ['480p'], supportedRatios: ['adaptive'],
        durationMin: 2, durationMax: 3, allowSmartDuration: false,
        supportsAudio: false, supportsWebSearch: false, supportsLastFrame: false,
        supportsOmniReference: true, supportsFirstFrame: false, supportsFirstLastFrame: false,
      }],
    }
    const controlsFor = (generationMode?: 'reference' | 'edit', modelConfigId = 'source') => {
      const controls = buildVideoGenerationParameterControls({
        id: node.id, actions, activeOverlay: null, setActiveOverlay: () => undefined,
        data: {
          ...node.data, modelConfigId, generateAudio: true, enableWebSearch: true, returnLastFrame: true,
          ...(generationMode ? { generationMode } : {}),
        },
      })
      const children = (element: ReactNode) => {
        if (!isValidElement<{ children: ReactNode }>(element)) throw new Error('Missing video controls')
        return Children.toArray(element.props.children)
      }
      const [model, panel] = children(controls)
      const [mode] = children(panel)
      type Selector = { onSelect: (value: string) => void }
      if (!isValidElement<Selector>(model) || !isValidElement<Selector>(mode)) throw new Error('Missing selectors')
      return { selectModel: model.props.onSelect, selectMode: mode.props.onSelect }
    }
    const expected = {
      modelConfigId: 'limited', model: 'limited-model', resolution: '480p', ratio: 'adaptive', duration: 3,
      generateAudio: false, enableWebSearch: false, returnLastFrame: false,
    }
    controlsFor().selectModel('limited')
    const controls = controlsFor('reference')
    controls.selectModel('limited')
    controls.selectMode('edit')
    controlsFor('reference', 'limited').selectMode('edit')
    controlsFor('edit').selectModel('limited')
    expect(update.mock.calls).toStrictEqual([
      [node.id, expected],
      [node.id, { ...expected, generationMode: 'reference' }],
      [node.id, { generationMode: 'edit' }],
    ])
  })

  it('delegates incompatible image size defaults to the target model configuration', () => {
    const explicitImageData = {
      label: 'Image',
      prompt: 'A lighthouse',
      providerProfileId: 'image-source-provider',
      modelConfigId: 'image-source-model',
      size: '1536x2048',
      aspectRatio: '3:4',
      resolutionTier: '2k',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    } satisfies WorkflowImageGenerationNode['data']
    const sourceImageModel = {
      id: explicitImageData.modelConfigId,
      label: 'Image source',
      providerProfileId: explicitImageData.providerProfileId,
      supportedSizes: ['1536x2048'],
      defaultSize2k: '1536x2048',
      supportedQualities: ['auto'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
    } satisfies WorkflowImageModelOption
    const incompatibleImageModel = {
      id: 'image-square-only-model',
      label: 'Square only',
      providerProfileId: 'image-square-provider',
      supportedSizes: ['4096x4096'],
      defaultSize4k: '4096x4096',
      supportedQualities: ['auto'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
    } satisfies WorkflowImageModelOption
    const imageInteraction = imageModelSelection(explicitImageData, [sourceImageModel, incompatibleImageModel])

    imageInteraction.selectModel(incompatibleImageModel.id)

    expect(imageInteraction.updates).toHaveLength(1)
    expect(imageInteraction.updates[0]?.id).toBe('image-model-switch')
    expect(imageInteraction.updates[0]?.patch).toEqual({ modelConfigId: incompatibleImageModel.id })
  })
})
