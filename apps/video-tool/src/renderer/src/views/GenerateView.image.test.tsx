import { readFileSync } from 'node:fs'
import type { CreateImageTaskRequest, ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../shared/video'
import type { RuntimeImageProfile } from '../app/AppImageState'
import type { ImageComposerState } from '../image/imageComposerModel'
import type { StagedReferenceTrayItem } from '../image/imageReferenceModel'
import * as generateModule from './GenerateView'
import { GenerateView } from './GenerateView'
import { createImageComposerActionController } from './generation/imageComposerActions'
import { resolveImageDraftForProfiles } from './generation/imageGenerationModel'

const generationSourceFiles = [
  './GenerateView.tsx',
  './generation/GenerateViewLayout.tsx',
  './generation/GenerationComposerDock.tsx',
  './generation/GenerationTimelinePane.tsx',
  './generation/ImageGenerationComposer.tsx',
  './generation/VideoGenerationComposer.tsx',
  './generation/AssetReferenceDialog.tsx',
  './generation/useGenerateViewController.tsx',
  './generation/useGenerationTimeline.ts',
  './generation/imageComposerRuntimeContracts.ts',
  './generation/useImageComposerRuntime.ts',
  './generation/useImageComposerRuntimeEffects.ts',
  './generation/useImageComposerRuntimeSelection.ts',
  './generation/useImageComposerState.ts',
  './generation/useVideoComposerState.ts',
  './generation/generationDerivedState.ts',
  './generation/generationInputActions.ts',
  './generation/imageComposerActions.ts',
  './generation/imageGenerationActions.ts',
  './generation/imageGenerationModel.ts',
  './generation/imageSubmitLifecycle.ts',
  './generation/videoGenerationActions.ts',
  './generation/videoGenerationModel.ts',
  './generation/generateViewContracts.ts',
] as const
const source = generationSourceFiles.map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
const mediaModeControlSource = readFileSync(new URL('./generation/GenerationComposerDock.tsx', import.meta.url), 'utf8')
const imageComposerStateSource = readFileSync(new URL('./generation/useImageComposerState.ts', import.meta.url), 'utf8')
const imageComposerRuntimeSource = [
  './generation/useImageComposerRuntime.ts',
  './generation/useImageComposerRuntimeEffects.ts',
  './generation/useImageComposerRuntimeSelection.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const imageSubmitLifecycleSource = readFileSync(
  new URL('./generation/imageSubmitLifecycle.ts', import.meta.url),
  'utf8',
)
const asyncNoop = async (): Promise<void> => undefined
const noop = (): void => undefined
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const runtimeProfile: RuntimeImageProfile = {
  id: 'profile-image',
  name: 'Safe image provider',
  enabled: true,
  models: [
    {
      id: 'model-image',
      label: 'Image model',
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      defaultSize2k: '1024x1024',
      supportedQualities: ['auto', 'low', 'medium', 'high'],
      supportedFormats: ['png', 'jpeg', 'webp'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    },
  ],
}

const providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'model-image',
      mediaKind: 'image',
      display: { groupLabel: runtimeProfile.name, modelLabel: 'Image model' },
      capabilities: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: false,
        maxReferenceImages: 1,
        supportedSizes: ['1024x1024'],
        defaultSize2k: '1024x1024',
        supportedQualities: ['auto', 'low', 'medium', 'high'],
        supportedFormats: ['png', 'jpeg', 'webp'],
        maxOutputCount: 1,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { image: 'model-image' },
}

const stagedReference: StagedReferenceTrayItem = {
  source: 'staged_file',
  referenceId: 'reference-1',
  name: 'reference.png',
  mimeType: 'image/png',
  size: 128,
  width: 32,
  height: 32,
  expiresAt: '2099-01-01T00:00:00.000Z',
}

const imageTask = (overrides: Partial<ImageTask> = {}): ImageTask => ({
  id: 'image-task-1',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: 'missing-profile-snapshot',
    modelConfigId: 'missing-model-snapshot',
    upstreamModelSnapshot: 'historical-upstream',
    configurationFingerprint: 'fingerprint',
    prompt: 'stored image prompt',
    size: '1536x1024',
    quality: 'medium',
    outputFormat: 'webp',
    count: 3,
    origin: { kind: 'chat', workspaceItemId: 'chat-a' },
  },
  createdAt: '2026-07-16T02:00:00.000Z',
  updatedAt: '2026-07-16T02:00:00.000Z',
  result: { artifactIds: ['artifact-1'] },
  ...overrides,
})

const artifact: ImageArtifactPublicDto = {
  id: 'artifact-1',
  taskId: 'image-task-1',
  outputId: 'output-1',
  outputIndex: 0,
  fileUrl: 'hoodmagic-image://artifact/artifact-1',
  mimeType: 'image/png',
  sizeBytes: 256,
  source: 'provider_url',
  contentHash: 'hash-1',
  contentIdentity: 'identity-1',
  promotions: [],
  createdAt: '2026-07-16T02:01:00.000Z',
}

const composerState = (references: readonly StagedReferenceTrayItem[] = []): ImageComposerState => ({
  prompt: 'draw a lighthouse',
  providerProfileId: runtimeProfile.id,
  modelConfigId: 'model-image',
  size: '1024x1024',
  quality: 'high',
  outputFormat: 'png',
  count: 1,
  referenceImages: references,
  providerProfiles: [runtimeProfile] as unknown as ImageComposerState['providerProfiles'],
})

const renderGenerate = (initialGenerationMode?: 'image' | 'video'): string =>
  renderToStaticMarkup(
    createElement(GenerateView, {
      api: {} as VideoToolApi,
      workspaceItemId: 'chat-a',
      ...(initialGenerationMode ? { initialGenerationMode } : {}),
      language: 'en',
      tasks: [],
      imageTasks: [],
      imageArtifacts: [],
      providerRuntimeCatalog,
      pendingImageReferences: [],
      assets: [],
      groups: [],
      onRefreshTasks: asyncNoop,
      onRefreshAssets: asyncNoop,
      onToast: noop,
      onError: noop,
      onCopy: asyncNoop,
      onDownloadTask: asyncNoop,
      onCancelTask: asyncNoop,
      onDeleteTask: asyncNoop,
      onImageTaskCreated: noop,
      onCancelImageTask: asyncNoop,
      onDeleteImageTask: asyncNoop,
      onDownloadImageArtifact: async () => ({ cancelled: false }),
      onAddImageArtifactToCanvas: noop,
      onConsumePendingImageReferences: noop,
      onRejectPendingImageReferences: asyncNoop,
    }),
  )

type PendingReferenceAcceptance =
  | Readonly<{ status: 'empty' | 'deferred' }>
  | Readonly<{ status: 'accepted' | 'rejected'; referenceIds: readonly string[] }>

type ImageComposerActionController = Readonly<{
  syncReferences(items: readonly StagedReferenceTrayItem[]): void
  beginReferenceReplacement(): Readonly<{
    replace(
      items: readonly StagedReferenceTrayItem[],
    ): Promise<Readonly<{ ok: true }> | Readonly<{ ok: false; code: 'reference_limit' }>>
  }>
  acceptPendingReferences(items: readonly StagedReferenceTrayItem[]): PendingReferenceAcceptance
  replaceReferences(items: readonly StagedReferenceTrayItem[]): Promise<void>
  releaseReferences(referenceIds: readonly string[]): Promise<void>
  submit(
    options: Readonly<{
      state: ImageComposerState
      workspaceItemId: string
    }>,
  ): Promise<unknown>
  stageArtifact(artifactId: string): Promise<void>
  dispose(): Promise<void>
}>

type ImageSubmitLifecycleResult =
  | undefined
  | Readonly<{ ok: false; code: string }>
  | Readonly<{ ok: true; task: ImageTask }>

type ImageSubmitLifecycleController = Readonly<{
  submit(
    options: Readonly<{
      state: ImageComposerState
      workspaceItemId: string
    }>,
  ): Promise<void>
  dispose(): void
}>

type ImageSubmitLifecycleControllerDependencies = Readonly<{
  submit(
    options: Readonly<{
      state: ImageComposerState
      workspaceItemId: string
    }>,
  ): Promise<ImageSubmitLifecycleResult>
  onValidationError(code: string): void
  onResetReferences(): void
  onToast(): void
  onError(error: unknown): void
}>

type ImageComposerCallbackGenerationGuard = Readonly<{
  activate(): number
  invalidate(): void
  current(): number
  isCurrent(generation: number): boolean
}>

type ImageComposerActionControllerDependencies = Readonly<{
  createImageTask(request: CreateImageTaskRequest): Promise<ImageTask>
  stageArtifactReference(artifactId: string): Promise<StagedReferenceTrayItem>
  releaseReferences(referenceIds: readonly string[]): Promise<void>
  getMaxReferenceImages(): number
  getCallbackGeneration?(): number
  isCallbackGenerationCurrent?(generation: number): boolean
  runIfCallbackGenerationCurrent?(generation: number, callback: () => void): void
  onReferencesChange(items: readonly StagedReferenceTrayItem[]): void
  onPromptChange(prompt: string): void
  onTaskCreated(task: ImageTask): void
  onSubmittingChange(submitting: boolean): void
}>

const createComposerActionController = (
  dependencies: ImageComposerActionControllerDependencies,
): ImageComposerActionController => {
  const factory = (
    generateModule as unknown as {
      createImageComposerActionController?: (
        dependencies: ImageComposerActionControllerDependencies,
      ) => ImageComposerActionController
    }
  ).createImageComposerActionController
  expect(factory).toBeTypeOf('function')
  if (!factory) throw new Error('createImageComposerActionController is unavailable')
  return factory(dependencies)
}

const createSubmitLifecycleController = (
  dependencies: ImageSubmitLifecycleControllerDependencies,
): ImageSubmitLifecycleController => {
  const factory = (
    generateModule as unknown as {
      createImageSubmitLifecycleController?: (
        dependencies: ImageSubmitLifecycleControllerDependencies,
      ) => ImageSubmitLifecycleController
    }
  ).createImageSubmitLifecycleController
  expect(factory).toBeTypeOf('function')
  if (!factory) throw new Error('createImageSubmitLifecycleController is unavailable')
  return factory(dependencies)
}

const createCallbackGenerationGuard = (): ImageComposerCallbackGenerationGuard => {
  const factory = (
    generateModule as unknown as {
      createImageComposerCallbackGenerationGuard?: () => ImageComposerCallbackGenerationGuard
    }
  ).createImageComposerCallbackGenerationGuard
  expect(factory).toBeTypeOf('function')
  if (!factory) throw new Error('createImageComposerCallbackGenerationGuard is unavailable')
  return factory()
}

const composerActionDependencies = (
  overrides: Partial<ImageComposerActionControllerDependencies> = {},
): ImageComposerActionControllerDependencies => ({
  createImageTask: async () => imageTask({ status: 'queued' }),
  stageArtifactReference: async () => stagedReference,
  releaseReferences: asyncNoop,
  getMaxReferenceImages: () => 2,
  onReferencesChange: noop,
  onPromptChange: noop,
  onTaskCreated: noop,
  onSubmittingChange: noop,
  ...overrides,
})

describe('GenerateView image integration', () => {
  it('hydrates an image draft when provider metadata arrives after the empty initial snapshot', () => {
    const resolveDraft = (
      generateModule as unknown as {
        resolveImageDraftForProfiles?: (
          current: Record<string, unknown>,
          profiles: readonly RuntimeImageProfile[],
          defaultModelConfigId?: string,
        ) => Record<string, unknown>
      }
    ).resolveImageDraftForProfiles
    expect(resolveDraft).toBeTypeOf('function')
    if (!resolveDraft) throw new Error('resolveImageDraftForProfiles is unavailable')

    expect(
      resolveDraft(
        {
          providerProfileId: '',
          modelConfigId: '',
          size: '',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
        [runtimeProfile],
        'model-image',
      ),
    ).toMatchObject({
      providerProfileId: runtimeProfile.id,
      modelConfigId: 'model-image',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    })
  })

  it('normalizes unsupported controls atomically when selected model capabilities change', () => {
    const resolveDraft = (
      generateModule as unknown as {
        resolveImageDraftForProfiles?: (
          current: Record<string, unknown>,
          profiles: readonly RuntimeImageProfile[],
        ) => Record<string, unknown>
      }
    ).resolveImageDraftForProfiles
    expect(resolveDraft).toBeTypeOf('function')
    if (!resolveDraft) throw new Error('resolveImageDraftForProfiles is unavailable')

    const current = {
      providerProfileId: runtimeProfile.id,
      modelConfigId: 'model-image',
      size: '1536x1024',
      quality: 'high',
      outputFormat: 'webp',
      count: 4,
    }
    const runtimeImageModel = runtimeProfile.models[0]
    if (!runtimeImageModel) throw new Error('Expected the runtime image model.')
    const narrowerProfile: RuntimeImageProfile = {
      ...runtimeProfile,
      models: [
        {
          ...runtimeImageModel,
          supportedSizes: ['1024x1024'],
          supportedQualities: ['auto'],
          supportedFormats: ['png'],
          maxOutputCount: 1,
        },
      ],
    }

    expect(resolveDraft(current, [narrowerProfile])).toMatchObject({
      ...current,
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    })
  })

  it('keeps the user-selected image draft when the selected profile remains valid', () => {
    const resolveDraft = (
      generateModule as unknown as {
        resolveImageDraftForProfiles?: (
          current: Record<string, unknown>,
          profiles: readonly RuntimeImageProfile[],
        ) => Record<string, unknown>
      }
    ).resolveImageDraftForProfiles
    expect(resolveDraft).toBeTypeOf('function')
    if (!resolveDraft) throw new Error('resolveImageDraftForProfiles is unavailable')

    const current = {
      providerProfileId: runtimeProfile.id,
      modelConfigId: 'model-image',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
    }
    expect(resolveDraft(current, [runtimeProfile])).toEqual(current)
  })

  it('defers pending reference acceptance until the image catalog has loaded', () => {
    const shouldDefer = (
      generateModule as unknown as {
        shouldDeferPendingImageReferenceAcceptance?: (
          pendingReferences: readonly StagedReferenceTrayItem[],
          profiles: readonly RuntimeImageProfile[],
        ) => boolean
      }
    ).shouldDeferPendingImageReferenceAcceptance
    expect(shouldDefer).toBeTypeOf('function')
    if (!shouldDefer) throw new Error('shouldDeferPendingImageReferenceAcceptance is unavailable')

    expect(shouldDefer([stagedReference], [])).toBe(true)
    expect(shouldDefer([], [])).toBe(false)
    expect(shouldDefer([stagedReference], [runtimeProfile])).toBe(false)
  })

  it('renders the reference parameter picker contract in image mode', () => {
    expect(source).toContain('ImageParameterPicker')
    expect(source).toContain('aspectRatio')
    expect(source).toContain('resolutionTier')
    expect(source).toContain('智能')
    expect(source).toContain('高清 2K')
    expect(source).toContain('超清 4K')
  })

  it('keeps image model and fixed parameter controls visible without configuration feedback', () => {
    const fixedOptions = generateModule as unknown as {
      FIXED_IMAGE_QUALITIES?: readonly string[]
      FIXED_IMAGE_FORMATS?: readonly string[]
      FIXED_IMAGE_COUNTS?: readonly number[]
    }
    expect(source).toContain('imageModelOptions.length === 0')
    expect(fixedOptions.FIXED_IMAGE_QUALITIES).toEqual(['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(fixedOptions.FIXED_IMAGE_FORMATS).toEqual(['png', 'jpeg', 'webp'])
    expect(fixedOptions.FIXED_IMAGE_COUNTS).toEqual([1, 2, 3, 4])
    expect(source).not.toContain('text.image.composer.noProviders')
    expect(source).not.toContain('text.image.composer.noModels')
    expect(source).not.toContain('imageSettings.invalidSelection')
    expect(source).not.toContain('onOpenSettings')
    expect(source).toContain('const imageModelSelectionValue')
    expect(source).not.toContain('label: imageModelConfigId')
  })

  it('initializes fixed video parameters without reading legacy provider settings', () => {
    const initialVideoParameters = source.slice(
      source.indexOf('const [resolution, setResolution]'),
      source.indexOf('const [generateAudio, setGenerateAudio]'),
    )
    expect(initialVideoParameters).toContain('initialVideoDraft.resolution')
    expect(initialVideoParameters).toContain('initialVideoDraft.ratio')
    expect(initialVideoParameters).toContain('initialVideoDraft.duration')
    expect(initialVideoParameters).not.toContain('settings.providers')
  })

  it('replaces incompatible parameters when a removed image selection falls back to the configured default', () => {
    const profiles = [
      {
        ...runtimeProfile,
        models: runtimeProfile.models.map((model) => ({
          ...model,
          supportedQualities: ['auto'] as const,
          supportedFormats: ['png'] as const,
        })),
      },
    ]
    expect(
      resolveImageDraftForProfiles(
        { modelConfigId: 'removed', size: '4096x2048', quality: 'high', outputFormat: 'webp', count: 4 },
        profiles,
        'model-image',
      ),
    ).toMatchObject({
      modelConfigId: 'model-image',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    })
  })

  it('defaults to video and exposes one labelled shared generation-mode select', () => {
    const markup = renderGenerate()
    expect(markup.match(/aria-label="Generation mode"/gu)).toHaveLength(1)
    expect(markup).toContain('aria-haspopup="listbox"')
    expect(markup).toContain('class="media-composer video-composer-surface nodrag nopan nowheel"')
    expect(markup).toContain('aria-label="Video model"')
    const parameterControls = markup.match(/<button(?=[^>]*aria-label="Video parameters(?:: [^"]+)?")(?=[^>]*aria-expanded="false")[^>]*>/gu)
    expect(parameterControls).toHaveLength(1)
    // This fixture has image models only; video parameter accessibility must
    // retain the configuration summary instead of pretending a model is ready.
    expect(parameterControls?.[0]).toMatch(/aria-label="Video parameters: [^"]+"/u)
    expect(markup).not.toContain('aria-label="Generation type"')
    expect(markup).not.toContain('generation-mode-select')
    expect(source).toContain('onAddArtifactToCanvas={onAddImageArtifactToCanvas}')
  })

  it('restores each chat mode before rendering its composer and keeps the legacy default for a new chat', () => {
    expect(renderGenerate('image')).toContain('aria-label="Image prompt"')
    expect(renderGenerate('image')).toContain('<span>Image generation</span>')
    for (const markup of [renderGenerate('video'), renderGenerate()]) {
      expect(markup).toContain('aria-label="Video model"')
      expect(markup).not.toContain('aria-label="Image prompt"')
      expect(markup.match(/aria-label="Generation mode"/gu)).toHaveLength(1)
    }
  })

  it('keeps separate drafts and makes mode changes a state-only operation', () => {
    expect(imageComposerStateSource).toContain("useRevisionedDraftState(initialComposerDraft?.videoPrompt ?? '', videoPromptRevisionRef)")
    expect(imageComposerStateSource).toContain("useRevisionedDraftState(initialComposerDraft?.imagePrompt ?? '', imageDraftRevisionRef)")
    const mediaModeControl = mediaModeControlSource
    expect(mediaModeControl).not.toMatch(/api\.|submit|onRefresh|onCancel|onDownload|onImageTaskCreated/iu)
  })

  it('builds the video payload with the catalog model ID and workspaceItemId as conversationId', () => {
    const build = (
      generateModule as unknown as {
        buildVideoGenerationRequest?: (options: Record<string, unknown>) => unknown
      }
    ).buildVideoGenerationRequest
    expect(build).toBeTypeOf('function')
    expect(
      build?.({
        workspaceItemId: 'chat-a',
        modelConfigId: 'video-config-id',
        model: 'video-model',
        prompt: 'video prompt',
        videoGenerationMode: 'reference',
        selectedMedia: [
          {
            id: 'asset-1',
            name: 'reference.png',
            url: 'asset://reference',
            type: 'Image',
            role: 'reference_image',
          },
        ],
        resolution: '1080p',
        ratio: '16:9',
        duration: '5',
        generateAudio: true,
        seed: '42',
        watermark: true,
        returnLastFrame: true,
        useWebSearch: true,
      }),
    ).toEqual({
      modelConfigId: 'video-config-id',
      conversationId: 'chat-a',
      model: 'video-model',
      prompt: 'video prompt',
      mode: 'reference',
      content: [
        { type: 'text', text: 'video prompt' },
        {
          type: 'image_url',
          image_url: { url: 'asset://reference' },
          role: 'reference_image',
          name: 'reference.png',
        },
      ],
      resolution: '1080p',
      ratio: '16:9',
      duration: 5,
      generateAudio: true,
      seed: 42,
      watermark: true,
      returnLastFrame: true,
      tools: [{ type: 'web_search' }],
    })
  })

  it('submits exact text/reference image requests once and blocks same-tick double activation', async () => {
    const pendingCreate = deferred<ImageTask>()
    const createImageTask = vi.fn((_request: CreateImageTaskRequest) => pendingCreate.promise)
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask,
      }),
    )
    controller.syncReferences([stagedReference])

    const first = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    const second = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    expect(createImageTask).toHaveBeenCalledOnce()
    expect(createImageTask).toHaveBeenCalledWith({
      providerProfileId: 'profile-image',
      modelConfigId: 'model-image',
      prompt: 'draw a lighthouse',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
      origin: { kind: 'chat', workspaceItemId: 'chat-a' },
      referenceImages: [{ source: 'staged_file', referenceId: 'reference-1' }],
      editMode: 'reference',
    })
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    const [, secondResult] = await Promise.all([first, second])
    expect(secondResult).toBeUndefined()
  })

  it('preserves the user ratio and tier alongside the exact pixel size in Chat submission', async () => {
    const createImageTask = vi.fn(async () => imageTask({ status: 'queued' }))
    const controller = createImageComposerActionController(composerActionDependencies({ createImageTask }))
    const state = {
      ...composerState(),
      size: '1536x2048',
      parameterSelection: { aspectRatio: '3:4' as const, resolutionTier: '2k' as const },
      providerProfiles: [
        {
          ...runtimeProfile,
          models: runtimeProfile.models.map((model) => ({ ...model, supportedSizes: ['1536x2048'] })),
        },
      ],
    }
    await controller.submit({ state, workspaceItemId: 'chat-a' })
    expect(createImageTask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        size: '1536x2048',
        parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
      }),
    )
  })

  it('keeps the component action controller as the only image submit controller', () => {
    expect(source).not.toContain('export type ImageSubmissionController')
    expect(source).not.toContain('createImageSubmissionController')
  })

  it('returns Task-1 validation without a paid call and preserves snapshot IDs on refill', async () => {
    const module = generateModule as unknown as {
      imageComposerDraftFromTask?: (task: ImageTask) => Record<string, unknown>
    }
    const createImageTask = vi.fn<(request: CreateImageTaskRequest) => Promise<ImageTask>>()
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask,
      }),
    )
    const result = await controller.submit({
      state: { ...composerState(), prompt: '' },
      workspaceItemId: 'chat-a',
    })
    expect(result).toEqual({ ok: false, code: 'prompt_required' })
    expect(createImageTask).not.toHaveBeenCalled()

    expect(module.imageComposerDraftFromTask?.(imageTask())).toMatchObject({
      prompt: 'stored image prompt',
      providerProfileId: 'missing-profile-snapshot',
      modelConfigId: 'missing-model-snapshot',
      size: '1536x1024',
      quality: 'medium',
      outputFormat: 'webp',
      count: 3,
      referencesMustBeStagedAgain: false,
    })
  })

  it('uses the mixed timeline and Task-1 staging while keeping downloads pathless', () => {
    expect(source).toContain('mergeGenerationTimeline(')
    expect(source).toContain('<ImageTaskCard')
    expect(source).toContain('stageArtifactImageReference(')
    expect(source).toContain('downloadImageArtifact')
    expect(source).not.toMatch(/filePath|destinationPath|upstreamUrl/u)
    expect(artifact.fileUrl).toBe('hoodmagic-image://artifact/artifact-1')
  })

  it('transfers accepted references to the task without releasing them and preserves later tray additions', async () => {
    const pendingCreate = deferred<ImageTask>()
    const createImageTask = vi.fn(() => pendingCreate.promise)
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const onPromptChange = vi.fn()
    const onTaskCreated = vi.fn()
    const laterReference = {
      ...stagedReference,
      referenceId: 'reference-later',
      name: 'later.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask,
        releaseReferences,
        onReferencesChange,
        onPromptChange,
        onTaskCreated,
      }),
    )
    controller.syncReferences([stagedReference])

    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    await controller.replaceReferences([stagedReference, laterReference])
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit

    expect(createImageTask).toHaveBeenCalledOnce()
    expect(createImageTask).toHaveBeenCalledWith({
      providerProfileId: 'profile-image',
      modelConfigId: 'model-image',
      prompt: 'draw a lighthouse',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
      origin: { kind: 'chat', workspaceItemId: 'chat-a' },
      referenceImages: [{ source: 'staged_file', referenceId: 'reference-1' }],
      editMode: 'reference',
    })
    expect(releaseReferences).not.toHaveBeenCalled()
    expect(onReferencesChange).toHaveBeenLastCalledWith([laterReference])
    expect(onPromptChange).toHaveBeenCalledWith('')
    expect(onTaskCreated).toHaveBeenCalledWith(imageTask({ status: 'queued' }))
  })

  it('accepts pending handoff references at the selected non-default model capacity without re-trimming on Settings reload', () => {
    let maxReferenceImages = 3
    const onReferencesChange = vi.fn()
    const controller = createComposerActionController(
      composerActionDependencies({
        getMaxReferenceImages: () => maxReferenceImages,
        onReferencesChange,
      }),
    )
    const pending = [
      stagedReference,
      { ...stagedReference, referenceId: 'reference-2', name: 'second.png' },
      { ...stagedReference, referenceId: 'reference-3', name: 'third.png' },
    ]

    expect(controller.acceptPendingReferences(pending)).toEqual({
      status: 'accepted',
      referenceIds: ['reference-1', 'reference-2', 'reference-3'],
    })
    expect(onReferencesChange).toHaveBeenLastCalledWith(pending)

    maxReferenceImages = 1
    expect(controller.acceptPendingReferences([])).toEqual({ status: 'empty' })
    expect(onReferencesChange).toHaveBeenCalledOnce()
    expect(imageComposerRuntimeSource).toContain('modelConfigId: imageModelConfigId')
    expect(imageComposerRuntimeSource).toContain('maxReferenceImages,')
    expect(imageComposerRuntimeSource).toMatch(/acceptPendingReferences\(\s*pendingImageReferences,?\s*\)/u)
    expect(mediaModeControlSource).toMatch(/imageValidationError === ['"]reference_limit['"]/u)
    expect(mediaModeControlSource).toContain('text.image.referenceLimit')
    expect(imageComposerRuntimeSource).toMatch(
      /setImageValidationError\(['"]reference_limit['"]\);?\s*void onRejectPendingImageReferences/u,
    )
  })

  it.each([
    ['success', { ok: true, task: imageTask({ status: 'queued' }) }],
    ['validation', { ok: false, code: 'prompt_required' }],
    ['failure', new Error('late create failure')],
  ] as const)('suppresses outer image submit %s callbacks after keyed disposal', async (scenario, outcome) => {
    const pendingSubmit = deferred<ImageSubmitLifecycleResult>()
    const onValidationError = vi.fn()
    const onResetReferences = vi.fn()
    const onToast = vi.fn()
    const onError = vi.fn()
    const lifecycle = createSubmitLifecycleController({
      submit: () => pendingSubmit.promise,
      onValidationError,
      onResetReferences,
      onToast,
      onError,
    })

    const action = lifecycle.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    lifecycle.dispose()
    if (scenario === 'failure') pendingSubmit.reject(outcome)
    else pendingSubmit.resolve(outcome)

    await expect(action).resolves.toBeUndefined()
    expect(onValidationError).not.toHaveBeenCalled()
    expect(onResetReferences).not.toHaveBeenCalled()
    expect(onToast).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('suppresses all stale action callbacks while preserving Main lease settlement', async () => {
    const guard = createCallbackGenerationGuard()
    const pendingCreate = deferred<ImageTask>()
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const onPromptChange = vi.fn()
    const onTaskCreated = vi.fn()
    const onSubmittingChange = vi.fn()
    const retainedReference = {
      ...stagedReference,
      referenceId: 'reference-retained-after-callback-invalidation',
      name: 'retained-after-callback-invalidation.png',
    }
    const guardedDependencies: ImageComposerActionControllerDependencies = {
      ...composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        releaseReferences,
      }),
      getCallbackGeneration: () => guard.current(),
      isCallbackGenerationCurrent: (generation) => guard.isCurrent(generation),
      runIfCallbackGenerationCurrent: (generation, callback) => {
        if (!guard.isCurrent(generation)) return
        callback()
      },
      onReferencesChange,
      onPromptChange,
      onTaskCreated,
      onSubmittingChange,
    }
    guard.activate()
    const controller = createComposerActionController(guardedDependencies)
    controller.syncReferences([stagedReference, retainedReference])

    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    expect(onSubmittingChange).toHaveBeenCalledWith(true)
    onReferencesChange.mockClear()
    onPromptChange.mockClear()
    onTaskCreated.mockClear()
    onSubmittingChange.mockClear()
    guard.invalidate()
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit
    await controller.dispose()

    expect(onReferencesChange).not.toHaveBeenCalled()
    expect(onPromptChange).not.toHaveBeenCalled()
    expect(onTaskCreated).not.toHaveBeenCalled()
    expect(onSubmittingChange).not.toHaveBeenCalled()
    expect(releaseReferences.mock.calls).toEqual([[['reference-retained-after-callback-invalidation']]])
  })

  it('wires every action callback through the synchronous component generation guard', () => {
    expect(imageComposerRuntimeSource).toContain('runIfCallbackGenerationCurrent: (callbackGeneration, callback) => {')
    expect(imageComposerRuntimeSource).toMatch(
      /if \(!imageComposerCallbackGuard\.isCurrent\(callbackGeneration\)\) return;?/u,
    )
    expect(imageComposerRuntimeSource).toMatch(/callback\(\);?/u)
    expect(imageComposerRuntimeSource).toMatch(
      /return \(\) => \{\s*callbackGuard\.invalidate\(\);?\s*lifecycleController\.dispose\(\);?/u,
    )
    expect(imageSubmitLifecycleSource).toContain('createImageComposerCallbackGenerationGuard')
  })

  it('retains the prompt and latest reference tray when create rejects', async () => {
    const createError = new Error('provider rejected request')
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const onPromptChange = vi.fn()
    const onTaskCreated = vi.fn()
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(async () => {
          throw createError
        }),
        releaseReferences,
        onReferencesChange,
        onPromptChange,
        onTaskCreated,
      }),
    )
    controller.syncReferences([stagedReference])

    await expect(
      controller.submit({
        state: composerState([stagedReference]),
        workspaceItemId: 'chat-a',
      }),
    ).rejects.toBe(createError)

    expect(releaseReferences).not.toHaveBeenCalled()
    expect(onReferencesChange).not.toHaveBeenCalled()
    expect(onPromptChange).not.toHaveBeenCalled()
    expect(onTaskCreated).not.toHaveBeenCalled()
  })

  it('releases only unsubmitted retained references when create succeeds after dispose', async () => {
    const pendingCreate = deferred<ImageTask>()
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const onPromptChange = vi.fn()
    const onTaskCreated = vi.fn()
    const onSubmittingChange = vi.fn()
    const laterReference = {
      ...stagedReference,
      referenceId: 'reference-after-submit',
      name: 'after-submit.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        releaseReferences,
        onReferencesChange,
        onPromptChange,
        onTaskCreated,
        onSubmittingChange,
      }),
    )
    controller.syncReferences([stagedReference])

    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    await controller.replaceReferences([stagedReference, laterReference])
    onReferencesChange.mockClear()
    const disposal = controller.dispose()
    expect(releaseReferences).not.toHaveBeenCalled()
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit
    await disposal

    expect(onReferencesChange).not.toHaveBeenCalled()
    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-after-submit'])
    expect(releaseReferences).not.toHaveBeenCalledWith(['reference-1'])
    expect(onPromptChange).not.toHaveBeenCalled()
    expect(onTaskCreated).not.toHaveBeenCalled()
    expect(onSubmittingChange).toHaveBeenCalledOnce()
    expect(onSubmittingChange).toHaveBeenCalledWith(true)
  })

  it('retains managed references for a persisted Chat draft on keyed unmount', async () => {
    const releaseReferences = vi.fn(asyncNoop)
    const controller = createImageComposerActionController({ ...composerActionDependencies({ releaseReferences }), preserveDraftReferencesOnDispose: true })
    controller.syncReferences([stagedReference])
    await controller.dispose()
    expect(releaseReferences).not.toHaveBeenCalled()
  })

  it('releases an unsubmitted accepted tray exactly once on keyed unmount', async () => {
    const releaseReferences = vi.fn(asyncNoop)
    const controller = createComposerActionController(
      composerActionDependencies({
        releaseReferences,
      }),
    )
    const laterReference = {
      ...stagedReference,
      referenceId: 'reference-unsubmitted',
      name: 'unsubmitted.png',
    }
    controller.syncReferences([stagedReference, laterReference])

    const firstDispose = controller.dispose()
    const secondDispose = controller.dispose()
    await Promise.all([firstDispose, secondDispose])

    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-1', 'reference-unsubmitted'])
  })

  it('releases only newly staged picker or file references that resolve after keyed unmount', async () => {
    const releaseReferences = vi.fn(asyncNoop)
    const controller = createComposerActionController(
      composerActionDependencies({
        releaseReferences,
      }),
    )
    const lateReference = {
      ...stagedReference,
      referenceId: 'reference-late-picker',
      name: 'late-picker.png',
    }
    controller.syncReferences([stagedReference])

    await controller.dispose()
    await controller.replaceReferences([stagedReference, lateReference])

    expect(releaseReferences.mock.calls).toEqual([[['reference-1']], [['reference-late-picker']]])
  })

  it('shares an in-flight tray removal release with keyed-unmount cleanup', async () => {
    const pendingRelease = deferred<void>()
    const releaseReferences = vi.fn(() => pendingRelease.promise)
    const controller = createComposerActionController(
      composerActionDependencies({
        releaseReferences,
      }),
    )
    controller.syncReferences([stagedReference])

    const removal = controller.releaseReferences(['reference-1'])
    const disposal = controller.dispose()
    pendingRelease.resolve()
    await Promise.all([removal, disposal])
    await controller.replaceReferences([])

    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-1'])
  })

  it('blocks submit while a visible reference release is in flight', async () => {
    const pendingRelease = deferred<void>()
    const createImageTask = vi.fn(async () => imageTask({ status: 'queued' }))
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask,
        releaseReferences: vi.fn(() => pendingRelease.promise),
      }),
    )
    controller.syncReferences([stagedReference])

    const removal = controller.releaseReferences(['reference-1'])
    const submitResult = await controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    pendingRelease.resolve()
    await removal

    expect(submitResult).toBeUndefined()
    expect(createImageTask).not.toHaveBeenCalled()
  })

  it('does not release a submitted reference while create is in flight or after success', async () => {
    const pendingCreate = deferred<ImageTask>()
    const releaseReferences = vi.fn(asyncNoop)
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        releaseReferences,
      }),
    )
    controller.syncReferences([stagedReference])

    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    const releaseAttempt = controller.releaseReferences(['reference-1']).then(
      () => undefined,
      () => undefined,
    )
    await Promise.resolve()
    const releaseCallsBeforeSettle = releaseReferences.mock.calls.length
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await Promise.all([submit, releaseAttempt])

    expect(releaseCallsBeforeSettle).toBe(0)
    expect(releaseReferences).not.toHaveBeenCalled()
  })

  it('releases a late picker or file replacement when submit changes its captured epoch', async () => {
    const pendingCreate = deferred<ImageTask>()
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const lateReference = {
      ...stagedReference,
      referenceId: 'reference-after-submit-epoch',
      name: 'after-submit-epoch.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        releaseReferences,
        onReferencesChange,
      }),
    )
    controller.syncReferences([stagedReference])
    const replacement = controller.beginReferenceReplacement()

    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit
    onReferencesChange.mockClear()
    await replacement.replace([lateReference])

    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-after-submit-epoch'])
    expect(onReferencesChange).not.toHaveBeenCalled()
  })

  it('merges same-epoch picker or file incoming IDs into the latest Generate-owned tray', async () => {
    const onReferencesChange = vi.fn()
    const releaseReferences = vi.fn(asyncNoop)
    const concurrentReference = {
      ...stagedReference,
      referenceId: 'reference-concurrent-owned',
      name: 'concurrent-owned.png',
    }
    const incomingReference = {
      ...stagedReference,
      referenceId: 'reference-same-epoch-incoming',
      name: 'same-epoch-incoming.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        getMaxReferenceImages: () => 3,
        onReferencesChange,
        releaseReferences,
      }),
    )
    controller.syncReferences([stagedReference])
    const replacement = controller.beginReferenceReplacement()

    expect(controller.acceptPendingReferences([concurrentReference])).toEqual({
      status: 'accepted',
      referenceIds: ['reference-concurrent-owned'],
    })
    await replacement.replace([stagedReference, incomingReference])

    expect(onReferencesChange).toHaveBeenLastCalledWith([stagedReference, concurrentReference, incomingReference])
    expect(releaseReferences).not.toHaveBeenCalled()
  })

  it('keeps the latest tray and releases only stale same-epoch incoming IDs on overflow', async () => {
    const onReferencesChange = vi.fn()
    const releaseReferences = vi.fn(asyncNoop)
    const concurrentReference = {
      ...stagedReference,
      referenceId: 'reference-capacity-owned',
      name: 'capacity-owned.png',
    }
    const incomingReference = {
      ...stagedReference,
      referenceId: 'reference-capacity-incoming',
      name: 'capacity-incoming.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        getMaxReferenceImages: () => 2,
        onReferencesChange,
        releaseReferences,
      }),
    )
    controller.syncReferences([stagedReference])
    const replacement = controller.beginReferenceReplacement()
    expect(controller.acceptPendingReferences([concurrentReference])).toEqual({
      status: 'accepted',
      referenceIds: ['reference-capacity-owned'],
    })
    onReferencesChange.mockClear()

    await expect(replacement.replace([stagedReference, incomingReference])).resolves.toEqual({
      ok: false,
      code: 'reference_limit',
    })

    expect(onReferencesChange).not.toHaveBeenCalled()
    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-capacity-incoming'])
  })

  it('handles picker or file replacement feedback without an unhandled rejection', () => {
    expect(source).toContain('const replacementResult = await pendingReplacement.replacement.replace(items)')
    expect(source).toContain('setImageValidationError(replacementResult.code)')
    expect(source).toContain('imageSubmitLifecycleControllerRef.current !== activeLifecycleController')
    expect(source).toContain('current.onError(current.releaseFailedMessage)')
  })

  it('never retries a failed disposed release when a late tray callback repeats the old ID', async () => {
    const releaseError = new Error('release failed during dispose')
    const incomingReference = {
      ...stagedReference,
      referenceId: 'reference-after-failed-dispose',
      name: 'after-failed-dispose.png',
    }
    const releaseReferences = vi.fn(async (referenceIds: readonly string[]) => {
      if (referenceIds.includes('reference-1')) throw releaseError
    })
    const controller = createComposerActionController(
      composerActionDependencies({
        releaseReferences,
      }),
    )
    controller.syncReferences([stagedReference])

    const startedRelease = controller.releaseReferences(['reference-1'])
    const disposal = controller.dispose()
    await expect(Promise.all([startedRelease, disposal])).rejects.toBe(releaseError)
    await expect(controller.replaceReferences([stagedReference, incomingReference])).resolves.toBeUndefined()

    expect(releaseReferences.mock.calls).toEqual([[['reference-1']], [['reference-after-failed-dispose']]])
  })

  it('releases every still-owned reference when create rejects after dispose', async () => {
    const pendingCreate = deferred<ImageTask>()
    const createError = new Error('provider rejected after unmount')
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const laterReference = {
      ...stagedReference,
      referenceId: 'reference-failure-later',
      name: 'failure-later.png',
    }
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        releaseReferences,
        onReferencesChange,
      }),
    )
    controller.syncReferences([stagedReference])
    const submit = controller.submit({
      state: composerState([stagedReference]),
      workspaceItemId: 'chat-a',
    })
    await controller.replaceReferences([stagedReference, laterReference])
    onReferencesChange.mockClear()

    const disposal = controller.dispose()
    pendingCreate.reject(createError)
    await expect(submit).rejects.toBe(createError)
    await disposal

    expect(onReferencesChange).not.toHaveBeenCalled()
    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-1', 'reference-failure-later'])
  })

  it('merges concurrent deferred artifact stages against the latest reference tray', async () => {
    const firstStage = deferred<StagedReferenceTrayItem>()
    const secondStage = deferred<StagedReferenceTrayItem>()
    const stageArtifactReference = vi
      .fn()
      .mockReturnValueOnce(firstStage.promise)
      .mockReturnValueOnce(secondStage.promise)
    const onReferencesChange = vi.fn()
    const controller = createComposerActionController(
      composerActionDependencies({
        stageArtifactReference,
        onReferencesChange,
      }),
    )
    controller.syncReferences([])

    const first = controller.stageArtifact('artifact-a')
    const second = controller.stageArtifact('artifact-b')
    firstStage.resolve({ ...stagedReference, referenceId: 'reference-a', name: 'a.png' })
    await first
    secondStage.resolve({ ...stagedReference, referenceId: 'reference-b', name: 'b.png' })
    await second

    expect(stageArtifactReference).toHaveBeenNthCalledWith(1, 'artifact-a')
    expect(stageArtifactReference).toHaveBeenNthCalledWith(2, 'artifact-b')
    expect(onReferencesChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ referenceId: 'reference-a' }),
      expect.objectContaining({ referenceId: 'reference-b' }),
    ])
  })

  it('releases a deferred stage result when submit starts before it resolves', async () => {
    const pendingStage = deferred<StagedReferenceTrayItem>()
    const pendingCreate = deferred<ImageTask>()
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        stageArtifactReference: vi.fn(() => pendingStage.promise),
        releaseReferences,
        onReferencesChange,
      }),
    )
    controller.syncReferences([])

    const stage = controller.stageArtifact('artifact-late')
    const submit = controller.submit({ state: composerState(), workspaceItemId: 'chat-a' })
    pendingStage.resolve({ ...stagedReference, referenceId: 'reference-late' })
    await stage

    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-late'])
    expect(onReferencesChange).not.toHaveBeenCalled()
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit
  })

  it('blocks artifact staging before the bridge call while submit is active', async () => {
    const pendingCreate = deferred<ImageTask>()
    const stageArtifactReference = vi.fn(async () => stagedReference)
    const controller = createComposerActionController(
      composerActionDependencies({
        createImageTask: vi.fn(() => pendingCreate.promise),
        stageArtifactReference,
      }),
    )

    const submit = controller.submit({ state: composerState(), workspaceItemId: 'chat-a' })
    await controller.stageArtifact('artifact-blocked')

    expect(stageArtifactReference).not.toHaveBeenCalled()
    pendingCreate.resolve(imageTask({ status: 'queued' }))
    await submit
  })

  it('releases a pending stage result after dispose without mutating the tray', async () => {
    const pendingStage = deferred<StagedReferenceTrayItem>()
    const releaseReferences = vi.fn(asyncNoop)
    const onReferencesChange = vi.fn()
    const controller = createComposerActionController(
      composerActionDependencies({
        stageArtifactReference: vi.fn(() => pendingStage.promise),
        releaseReferences,
        onReferencesChange,
      }),
    )

    const stage = controller.stageArtifact('artifact-after-unmount')
    const disposal = controller.dispose()
    pendingStage.resolve({ ...stagedReference, referenceId: 'reference-after-unmount' })
    await Promise.all([stage, disposal])

    expect(releaseReferences).toHaveBeenCalledOnce()
    expect(releaseReferences).toHaveBeenCalledWith(['reference-after-unmount'])
    expect(onReferencesChange).not.toHaveBeenCalled()
  })

  it('uses the approved expired-reference reminder copy for edited historical tasks', () => {
    expect(source).toContain('{text.image.validation.reference_expired}')
    expect(source).not.toContain('{text.image.referenceInstructions}')
  })
})
