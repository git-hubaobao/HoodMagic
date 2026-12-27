import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import type { ReactFlowState } from '@xyflow/react'
import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../shared/video'

const harness = vi.hoisted(() => ({
  runLoaderEffect: true,
  capturedActions: undefined as Record<string, unknown> | undefined,
  capturedAudioActions: undefined as Record<string, unknown> | undefined,
  audioAvailable: true,
  imageArtifacts: [
    {
      id: 'image-artifact-delivered',
      taskId: 'image-task-delivered',
      outputId: 'image-output-delivered',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/image-artifact-delivered',
      mimeType: 'image/png',
      sizeBytes: 4,
      source: 'provider_base64',
      contentHash: 'b'.repeat(64),
      contentIdentity: 'image-content-delivered',
      promotions: [],
      createdAt: '2026-07-27T00:00:00.000Z',
    },
  ],
}))

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useEffect: (effect: () => void | (() => void)) => {
      if (!harness.runLoaderEffect) return
      harness.runLoaderEffect = false
      effect()
    },
  }
})

vi.mock('@xyflow/react', async () => {
  const { createElement: createMockElement } = await import('react')
  const Passthrough = ({ children }: { children?: ReactNode }) => children ?? null
  return {
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    ConnectionLineType: { Bezier: 'default' },
    ConnectionMode: { Strict: 'strict' },
    Controls: () => null,
    Handle: (props: Record<string, unknown>) => createMockElement('span', props),
    PanOnScrollMode: { Vertical: 'vertical' },
    Position: { Left: 'left', Right: 'right' },
    ReactFlow: ({ children }: { children?: ReactNode }) => createMockElement('div', null, children),
    ReactFlowProvider: Passthrough,
    SelectionMode: { Partial: 'partial' },
    useReactFlow: () => ({
      fitView: vi.fn(),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      screenToFlowPosition: (point: { x: number; y: number }) => point,
      setViewport: vi.fn(async () => true),
    }),
    useNodesInitialized: () => true,
    useStore: <T,>(select: (state: Pick<ReactFlowState, 'nodeLookup'>) => T) => select({ nodeLookup: new Map() }),
    useUpdateNodeInternals: () => () => undefined,
    useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  }
})

vi.mock('../components/workflow/WorkflowNodeComponents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/workflow/WorkflowNodeComponents')>()
  const DummyNode = () => null
  const audioModelOptions = [
    {
      id: 'speech-model-1',
      label: 'TTS 1',
      providerId: 'speech-provider-1',
      model: 'tts-1',
      voices: ['alloy'],
      formats: ['mp3'],
      supportsSpeed: false,
      speedMin: 1,
      speedMax: 1,
      maxInputChars: 4096,
    },
  ]
  return {
    ...actual,
    AudioAssetWorkflowNode: DummyNode,
    AudioGenerationWorkflowNode: DummyNode,
    AudioResultWorkflowNode: DummyNode,
    AudioWorkflowNodeActionsProvider: ({
      children,
      value,
    }: {
      children?: ReactNode
      value: Record<string, unknown>
    }) => {
      harness.capturedAudioActions = value
      return children ?? null
    },
    applyAudioGenerationNodePatch: (data: unknown) => data,
    audioRunDisabledCode: () => undefined,
    CanvasWorkflowNodeActionsProvider: ({
      children,
      value,
    }: {
      children?: ReactNode
      value: Parameters<typeof actual.CanvasWorkflowNodeActionsProvider>[0]['value']
    }) => {
      harness.capturedAudioActions = value.audio as unknown as Record<string, unknown>
      harness.capturedActions = value.workflow as unknown as Record<string, unknown>
      // The upload guard consumes the production action contexts even when no
      // node preview is mounted. Observe wiring without removing its providers.
      return createElement(actual.CanvasWorkflowNodeActionsProvider, { value }, children)
    },
    createAudioWorkflowNodeActions: (
      state: {
        availability: { available: boolean }
        views: ReadonlyMap<string, unknown>
        modelOptions: readonly unknown[]
      },
      onUpdate: unknown,
      actions: Record<string, unknown>,
    ) => ({
      views: state.views,
      enabled: state.availability.available && state.modelOptions.length > 0,
      modelOptions: state.modelOptions,
      onUpdate,
      ...actions,
    }),
    audioGenerationMutationsDisabled: (
      mutationsDisabled: boolean,
      availability: { available: boolean; runtimeV2Enabled: boolean },
      view?: { runtimeV2Enabled: boolean },
    ) =>
      mutationsDisabled ||
      !availability.available ||
      !availability.runtimeV2Enabled ||
      view?.runtimeV2Enabled === false,
    generatedAudioReferencesFor: () => new Map(),
    useGeneratedAudioReferences: () => new Map(),
    hasActiveAudioGenerationRun: () => false,
    ImageAssetWorkflowNode: DummyNode,
    ImageGenerationWorkflowNode: DummyNode,
    ImageResultWorkflowNode: DummyNode,
    PromptWorkflowNode: DummyNode,
    TextGenerationWorkflowNode: DummyNode,
    VideoAssetWorkflowNode: DummyNode,
    VideoGenerationWorkflowNode: DummyNode,
    VideoResultWorkflowNode: DummyNode,
    useAudioGenerationState: () => ({
      availability: {
        available: harness.audioAvailable,
        runtimeV2Enabled: true,
        reason: 'available',
      },
      load: vi.fn(async () => undefined),
      modelOptions: audioModelOptions,
      start: vi.fn(),
      views: new Map(),
    }),
    useAudioGenerationActions: () => ({
      cancelNode: vi.fn(),
      cancelRun: vi.fn(),
      pin: vi.fn(),
      resume: vi.fn(),
      retryNode: vi.fn(),
      retryRun: vi.fn(),
    }),
    useAudioResultNodeCreation: () => vi.fn(),
    WorkflowNodeActionsProvider: ({ children, value }: { children?: ReactNode; value: Record<string, unknown> }) => {
      harness.capturedActions = value
      return children ?? null
    },
  }
})

vi.mock('../workflow/canvasCommandDelivery', () => ({
  useCanvasCommandDelivery: () => ({
    acknowledgeDelivery: vi.fn(),
    imageArtifacts: harness.imageArtifacts,
    pendingDelivery: undefined,
  }),
}))

vi.mock('../workflow/canvasWorkflowLoader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workflow/canvasWorkflowLoader')>()),
  loadCanvasWorkflow: ({ api, itemId }: { api: Pick<VideoToolApi, 'getWorkflowForCanvasItem'>; itemId: string }) =>
    api.getWorkflowForCanvasItem(itemId),
  useCanvasWorkflowRuntimeViews: ({ workflowId }: { workflowId: string }) => ({
    runtimeState: {
      workflowId,
      status: 'idle',
      runIds: [],
      runsById: {},
      artifactIds: [],
      artifactsById: {},
      selectionIds: [],
      selectionsById: {},
      selectionIdByNodeId: {},
      lastSequence: 0,
      resyncCount: 0,
    },
    projectLoadedTextViews: (_nodeIds: readonly string[], entries: readonly (readonly [string, unknown])[]) =>
      new Map(entries),
    projectLoadedImageViews: (_nodeIds: readonly string[], entries: readonly (readonly [string, unknown])[]) =>
      new Map(entries),
  }),
  readCanvasViewState: (workflowId: string, viewport: unknown) => ({
    version: 2,
    workflowId,
    viewport,
    panelWidths: {},
    sharedView: { enabled: false, revision: 0 },
    migration: { source: 'workflow-document-viewport' },
    updatedAt: '1970-01-01T00:00:00.000Z',
  }),
  writeCanvasViewState: (state: {
    workflowId: string
    viewport: unknown
    selectedNodeId?: string
    panelWidths?: unknown
    sharedView?: unknown
    migration?: unknown
  }) => ({
    version: 2,
    ...state,
    panelWidths: state.panelWidths ?? {},
    sharedView: state.sharedView ?? { enabled: false, revision: 0 },
    updatedAt: '2026-07-29T00:00:00.000Z',
  }),
}))

import { CanvasWorkbench } from './CanvasWorkbench'

const providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [],
  retiredModels: [],
  defaults: {},
}

const workflowWithGenerationNodes = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('g0-canvas-wiring', '2026-07-27T00:00:00.000Z')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id: 'image-generation-1',
        type: 'image_generation',
        position: { x: 760, y: 120 },
        data: {
          label: 'Generated image',
          providerProfileId: 'image-provider-1',
          modelConfigId: 'image-model-1',
          size: '1024x1024',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
        },
      },
      {
        id: 'audio-generation-1',
        type: 'audio_generation',
        position: { x: 760, y: 420 },
        data: {
          label: 'Generated speech',
          prompt: 'Read this aloud',
          providerId: 'speech-provider-1',
          model: 'tts-1',
          voice: 'alloy',
          responseFormat: 'mp3',
        },
      },
    ],
  }
}

const renderCanvas = (workflow: WorkflowDocument): void => {
  const api = {
    getWorkflowForCanvasItem: () => ({
      then: (onFulfilled: (value: WorkflowDocument) => void) => {
        onFulfilled(workflow)
        return Promise.resolve(workflow)
      },
    }),
  } as unknown as VideoToolApi
  const settings = createDefaultLegacyVideoToolSettings()

  renderToStaticMarkup(
    createElement(CanvasWorkbench, {
      api,
      itemId: 'canvas-item-g0',
      assets: [],
      settings,
      providerRuntimeCatalog,
      onRefreshAssets: async () => undefined,
      onDownloadTask: async () => undefined,
      onToast: vi.fn(),
      onError: vi.fn(),
    }),
  )
}

beforeEach(() => {
  harness.runLoaderEffect = true
  harness.capturedActions = undefined
  harness.capturedAudioActions = undefined
  harness.audioAvailable = true
})

describe('G0 CanvasWorkbench generation wiring', () => {
  it('delivers the current image artifact collection to workflow node actions', () => {
    renderCanvas(workflowWithGenerationNodes())

    expect(harness.capturedActions?.imageArtifacts).toBe(harness.imageArtifacts)
  })

  it('does not unconditionally disable a configured audio generation node', () => {
    renderCanvas(workflowWithGenerationNodes())

    const getRunDisabledReason = harness.capturedActions?.getRunDisabledReason
    expect(getRunDisabledReason).toBeTypeOf('function')
    expect(harness.capturedAudioActions?.enabled).toBe(true)
    expect(harness.capturedAudioActions?.modelOptions).toEqual([
      expect.objectContaining({
        id: 'speech-model-1',
        providerId: 'speech-provider-1',
        model: 'tts-1',
        voices: ['alloy'],
        formats: ['mp3'],
        supportsSpeed: false,
        maxInputChars: 4096,
      }),
    ])
    expect((getRunDisabledReason as (nodeId: string) => string | undefined)('audio-generation-1')).toBeUndefined()
  })

  it('hides audio generation controls when the global rollback gate is disabled', () => {
    harness.audioAvailable = false
    renderCanvas(workflowWithGenerationNodes())

    expect(harness.capturedAudioActions?.enabled).toBe(false)
  })
})
