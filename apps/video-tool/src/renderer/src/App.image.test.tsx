import { readFileSync } from 'node:fs'
import type {
  ImageArtifactPublicDto,
  ImageTask,
  ImageTaskEvent,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import * as appModule from './App'
import { projectReadyRuntimeImageProfiles } from './app/AppImageState'
import { ImageTaskCard } from './components/image/ImageTaskCard'
import {
  ChatResultCanvasTransferController,
  type CanvasTransferUiApi,
} from './features/canvasTransfer/ChatResultCanvasTransferController'
import type { AddChatResultToCanvasRequest, ChatResultCanvasReceipt } from '../../shared/ipc/chatResultCanvasTransfer'
import { filterImageTasksForChat } from './generation/generationTimeline'
import { reconcileImageTaskEvent } from './image/imageTaskEventModel'

const resultMenus = vi.hoisted(() => [] as Array<{
  label: string
  items: Array<{ id: string; disabled?: boolean | undefined; onSelect(): void }>
}>)
vi.mock('./components/ActionMenu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./components/ActionMenu')>()
  return {
    ...actual,
    ActionMenu: (props: Parameters<typeof actual.ActionMenu>[0]) => {
      resultMenus.push({ label: props.label, items: [...props.items] })
      return <actual.ActionMenu {...props} />
    },
  }
})

const appSourceFiles = [
  './App.tsx',
  './app/AppImageState.ts',
  './app/AppGenerationRuntime.ts',
  './app/AppRuntimeState.ts',
  './app/AppActions.ts',
  './app/AppView.tsx',
  './app/AppWorkspace.tsx',
  './app/AppOverlays.tsx',
] as const
const source = appSourceFiles.map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
const settingsSource = readFileSync(new URL('./views/SettingsView.tsx', import.meta.url), 'utf8')
const historySource = readFileSync(new URL('./features/usage/CanonicalUsagePanel.tsx', import.meta.url), 'utf8')
const generationSourceFiles = [
  './views/GenerateView.tsx',
  './views/generation/GenerateViewLayout.tsx',
  './views/generation/GenerationComposerDock.tsx',
  './views/generation/GenerationTimelinePane.tsx',
  './views/generation/ImageGenerationComposer.tsx',
  './views/generation/VideoGenerationComposer.tsx',
  './views/generation/AssetReferenceDialog.tsx',
  './views/generation/useGenerateViewController.tsx',
  './views/generation/useGenerationTimeline.ts',
  './views/generation/imageComposerRuntimeContracts.ts',
  './views/generation/useImageComposerRuntime.ts',
  './views/generation/useImageComposerRuntimeEffects.ts',
  './views/generation/useImageComposerRuntimeSelection.ts',
  './views/generation/useImageComposerState.ts',
  './views/generation/useVideoComposerState.ts',
  './views/generation/generationDerivedState.ts',
  './views/generation/generationInputActions.ts',
  './views/generation/imageComposerActions.ts',
  './views/generation/imageGenerationActions.ts',
  './views/generation/imageGenerationModel.ts',
  './views/generation/imageSubmitLifecycle.ts',
  './views/generation/videoGenerationActions.ts',
  './views/generation/videoGenerationModel.ts',
  './views/generation/generateViewContracts.ts',
] as const
const generateSource = generationSourceFiles
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

const task = (id: string, workspaceItemId: string, status: ImageTask['status']): ImageTask => ({
  id,
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'snapshot-1',
    configurationFingerprint: 'fingerprint-1',
    prompt: id,
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId },
  },
  createdAt: '2026-07-16T00:00:00.000Z',
  updatedAt: '2026-07-16T00:00:00.000Z',
})

const artifact = (id: string, taskId: string): ImageArtifactPublicDto => ({
  id,
  taskId,
  outputId: `output-${id}`,
  outputIndex: 0,
  fileUrl: `hoodmagic-image://artifact/${id}`,
  mimeType: 'image/png',
  sizeBytes: 1,
  source: 'provider_url',
  contentHash: `hash-${id}`,
  contentIdentity: `identity-${id}`,
  promotions: [],
  createdAt: '2026-07-16T00:01:00.000Z',
})

const reference = (referenceId: string): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 4,
  width: 32,
  height: 24,
  expiresAt: '2026-07-17T12:00:00.000Z',
})

const deferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

type AppImageSnapshot = Readonly<{
  tasks: readonly ImageTask[]
  artifacts: readonly ImageArtifactPublicDto[]
}>

type AppImageStateCoordinator = Readonly<{
  hydrate(snapshot: Promise<AppImageSnapshot>): Promise<void>
  handleEvent(event: ImageTaskEvent): Promise<void>
  upsertTask(nextTask: ImageTask): Promise<void>
  refreshTasks(load: () => Promise<readonly ImageTask[]>): Promise<void>
  refreshGlobal(
    load: () => Promise<
      Readonly<{
        tasks: readonly ImageTask[]
        artifacts: readonly ImageArtifactPublicDto[]
      }>
    >,
  ): Promise<void>
  dispose(): void
}>

type CoordinatorFactory = (
  options: Readonly<{
    setTasks(update: (current: readonly ImageTask[]) => ImageTask[]): void
    setArtifacts(update: (current: readonly ImageArtifactPublicDto[]) => ImageArtifactPublicDto[]): void
    listImageArtifacts(request: Readonly<{ taskId: string }>): Promise<ImageArtifactPublicDto[]>
  }>,
) => AppImageStateCoordinator

type LifecycleFactory = (
  options: Readonly<{
    coordinator: AppImageStateCoordinator
    subscribe(callback: (event: ImageTaskEvent) => void): () => void
    loadSnapshot(): Promise<AppImageSnapshot>
  }>,
) => Readonly<{ ready: Promise<void>; dispose(): void }>

type CapturedChatReferenceHandoff = Readonly<{
  deliver(chatId: string, nextReference: StagedImageReferencePublicDto): boolean
  pendingFor(chatId: string): readonly StagedImageReferencePublicDto[]
  consume(chatId: string, referenceIds: readonly string[]): void
  reject(chatId: string, referenceIds: readonly string[]): Promise<void>
  discardChat(chatId: string): Promise<void>
  dispose(): Promise<void>
}>

type HandoffFactory = (
  options: Readonly<{
    chatExists(chatId: string): boolean
    release(referenceIds: readonly string[]): Promise<void>
    onChange(): void
  }>,
) => CapturedChatReferenceHandoff

type EffectGenerationGuardFactory = () => Readonly<{
  start(): Readonly<{
    isCurrent(): boolean
    dispose(): void
  }>
}>

type RunWorkspaceItemDeletion = (
  options: Readonly<{
    itemId: string
    deleteItem(itemId: string): Promise<unknown>
    commitSession(session: unknown): void
    discardChat(itemId: string): Promise<void>
    refreshTasks(): Promise<void>
    onReferenceCleanupError(): void
    onTaskRefreshError(): void
    onDeleted(): void
  }>,
) => Promise<void>

type StageImageReferenceForCapturedChat = (
  options: Readonly<{
    artifactId: string
    chatId: string
    stage(artifactId: string): Promise<StagedImageReferencePublicDto>
    deliver(chatId: string, nextReference: StagedImageReferencePublicDto): boolean
    release(referenceIds: readonly string[]): Promise<void>
  }>,
) => Promise<void>

const appFactories = appModule as unknown as Readonly<{
  createAppImageStateCoordinator?: CoordinatorFactory
  startAppImageStateLifecycle?: LifecycleFactory
  createCapturedChatReferenceHandoff?: HandoffFactory
  createAppEffectGenerationGuard?: EffectGenerationGuardFactory
  runWorkspaceItemDeletion?: RunWorkspaceItemDeletion
  stageImageReferenceForCapturedChat?: StageImageReferenceForCapturedChat
}>

const createCoordinatorHarness = (
  listImageArtifacts: (request: Readonly<{ taskId: string }>) => Promise<ImageArtifactPublicDto[]> = async () => [],
) => {
  let tasks: readonly ImageTask[] = []
  let artifacts: readonly ImageArtifactPublicDto[] = []
  const setTasks = vi.fn((update: (current: readonly ImageTask[]) => ImageTask[]) => {
    tasks = update(tasks)
  })
  const setArtifacts = vi.fn((update: (current: readonly ImageArtifactPublicDto[]) => ImageArtifactPublicDto[]) => {
    artifacts = update(artifacts)
  })
  const artifactLoader = vi.fn(listImageArtifacts)
  const factory = appFactories.createAppImageStateCoordinator
  expect(factory).toBeTypeOf('function')
  const coordinator = factory?.({
    setTasks,
    setArtifacts,
    listImageArtifacts: artifactLoader,
  })

  return {
    coordinator,
    artifactLoader,
    setTasks,
    setArtifacts,
    get tasks() {
      return tasks
    },
    get artifacts() {
      return artifacts
    },
  }
}

describe('App image state ownership', () => {
  it('projects only ready V5 OpenAI image models and never uses the legacy profile bridge', () => {
    const catalog = {
      schemaVersion: 1 as const,
      models: [
        {
          modelConfigId: 'ready-image',
          mediaKind: 'image' as const,
          display: { groupLabel: 'Ready', modelLabel: 'Ready image' },
          capabilities: {
            textToImage: true,
            referenceImage: false,
            maskedEdit: false,
            maxReferenceImages: 0,
            supportedSizes: ['1024x1024'],
            supportedQualities: ['auto'] as const,
            supportedFormats: ['png'] as const,
            maxOutputCount: 1,
          },
          readiness: 'ready' as const,
          surfaces: { chat: 'ready' as const, canvas: 'ready' as const },
        },
        {
          modelConfigId: 'disabled-image',
          mediaKind: 'image' as const,
          display: { groupLabel: 'Ready', modelLabel: 'Disabled image' },
          capabilities: {
            textToImage: true,
            referenceImage: false,
            maskedEdit: false,
            maxReferenceImages: 0,
            supportedSizes: ['1024x1024'],
            supportedQualities: ['auto'] as const,
            supportedFormats: ['png'] as const,
            maxOutputCount: 1,
          },
          readiness: 'unavailable' as const,
          surfaces: { chat: 'unavailable' as const, canvas: 'unavailable' as const },
        },
        {
          modelConfigId: 'unready-image',
          mediaKind: 'image' as const,
          display: { groupLabel: 'Ready', modelLabel: 'Unready image' },
          capabilities: {
            textToImage: true,
            referenceImage: false,
            maskedEdit: false,
            maxReferenceImages: 0,
            supportedSizes: ['1024x1024'],
            supportedQualities: ['auto'] as const,
            supportedFormats: ['png'] as const,
            maxOutputCount: 1,
          },
          readiness: 'unavailable' as const,
          surfaces: { chat: 'unavailable' as const, canvas: 'unavailable' as const },
        },
      ],
      retiredModels: [],
      defaults: { image: 'ready-image' },
    } as const

    expect(projectReadyRuntimeImageProfiles(catalog)).toEqual([
      expect.objectContaining({
        id: 'ready-image',
        models: [expect.objectContaining({ id: 'ready-image' })],
      }),
    ])
    expect(source).not.toContain('api.listImageProviderProfiles()')
    expect(source).not.toContain('ImageProviderProfilePublicDto')
  })

  it('routes Chat results through the common dialog and Main transfer, not the legacy picker or image command', () => {
    expect(source).toContain('useChatResultCanvasTransfer(api)')
    expect(source).toContain('onAddChatResultToCanvas={chatResultCanvasTransfer.open}')
    expect(generateSource).toContain('onAddChatResultToCanvas={onAddChatResultToCanvas}')
    expect(source).toContain('<AddChatResultToCanvasDialog')
    expect(source).toContain('controller={chatResultCanvasTransfer.controller}')
    expect(source).toContain('<ChatResultCanvasTransferNotice')
    expect(source).toContain('onOpenCanvas={openChatResultCanvas}')
    expect(source).not.toContain('openImageCanvasTargetPicker')
    expect(source).not.toContain('<CanvasTargetPicker')
    expect(source).not.toContain('pendingCanvasDelivery')
    expect(source).not.toContain("type: 'insert_image_artifact'")
    // Existing Canvas callers still receive the image catalog, not a pending Chat insertion.
    expect(source).toContain('<CanvasCommandDeliveryProvider')
  })

  it('sends only the clicked second image’s source and target revision to Main, once, without early navigation', async () => {
    resultMenus.length = 0
    const originalTask = task('four-image-task', 'original-chat', 'succeeded')
    const images = Array.from({ length: 4 }, (_, index) => ({
      ...artifact(`image-${index + 1}`, originalTask.id), outputIndex: index,
    }))
    const imageTask: ImageTask = {
      ...originalTask, request: { ...originalTask.request, count: 4 },
      result: { artifactIds: images.map((image) => image.id), failedOutputCount: 0 },
    }
    const response = deferred<ChatResultCanvasReceipt>()
    const api = {
      listChatResultCanvasTargets: vi.fn(async () => [
        { workspaceItemId: 'target-canvas', workflowId: 'target-workflow', title: 'Canvas', graphRevision: 9 },
      ]),
      addChatResultToCanvas: vi.fn(async (_request: AddChatResultToCanvasRequest) => response.promise),
      getChatResultCanvasTransferReceipt: vi.fn(async (_operationId: string): Promise<ChatResultCanvasReceipt | undefined> => undefined),
      onChatResultCanvasTransferred: vi.fn(() => vi.fn()),
      setActiveWorkspaceItem: vi.fn(),
      createWorkspaceItem: vi.fn(),
      applyCanvasCommand: vi.fn(),
    } satisfies CanvasTransferUiApi & Record<string, unknown>
    const controller = new ChatResultCanvasTransferController({ api, operationId: () => 'second-image-operation' })
    const legacyInsertion = vi.fn(), onError = vi.fn()
    renderToStaticMarkup(
      <ImageTaskCard
        task={imageTask} artifacts={images} language="en"
        onCancel={async () => {}} onUsePromptAgain={vi.fn()} onEditPromptAndResend={vi.fn()}
        onDownloadArtifact={async () => ({ cancelled: false })}
        onStageArtifactReference={async () => {}} onAddArtifactToCanvas={legacyInsertion}
        onAddChatResultToCanvas={(intent) => { void controller.open(intent) }} onToast={vi.fn()} onError={onError}
      />,
    )
    const action = resultMenus.filter((menu) => menu.label === 'More image actions')[1]?.items.find((item) => item.id === 'canvas')
    expect(action?.disabled).toBe(false)
    action?.onSelect()
    await vi.waitFor(() => expect(controller.snapshot().targetsStatus).toBe('ready'))
    expect(controller.snapshot()).toMatchObject({
      open: true, intent: { source: { kind: 'image_artifact', workspaceItemId: 'original-chat', taskId: imageTask.id, artifactId: 'image-2' } },
    })
    expect(api.addChatResultToCanvas).not.toHaveBeenCalled()
    const first = controller.submit(), second = controller.submit()
    expect(api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(api.addChatResultToCanvas).toHaveBeenCalledWith({
      operationId: 'second-image-operation',
      source: { kind: 'image_artifact', workspaceItemId: 'original-chat', taskId: 'four-image-task', artifactId: 'image-2' },
      target: { kind: 'existing', workspaceItemId: 'target-canvas', expectedGraphRevision: 9 },
    })
    expect(controller.snapshot().open).toBe(true)
    const published: ChatResultCanvasReceipt = {
      operationId: 'second-image-operation', state: 'published', targetWorkspaceItemId: 'target-canvas',
      targetTitle: 'Canvas', workflowId: 'target-workflow', nodeId: 'permanent-node',
      runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 10,
    }
    response.resolve(published)
    await Promise.all([first, second])
    expect(controller.snapshot()).toMatchObject({ open: false, status: 'published', receipt: published })
    expect(api.setActiveWorkspaceItem).not.toHaveBeenCalled()
    expect(api.createWorkspaceItem).not.toHaveBeenCalled()
    expect(api.applyCanvasCommand).not.toHaveBeenCalled()
    expect(legacyInsertion).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(imageTask.request.count).toBe(4)
  })

  it('hydrates V5 runtime catalog plus all tasks and the one explicit global artifact restart view', () => {
    expect(source).toContain('api.listProviderRuntimeCatalog()')
    expect(source).toContain('const [imageTasks, setImageTasks]')
    expect(source).toContain('const [imageArtifacts, setImageArtifacts]')
    expect(source).not.toContain('api.listImageProviderProfiles()')
    expect(source).toContain('api.listImageTasks()')
    expect(source).toContain('api.listImageArtifacts({})')
    expect(source).toContain('setImageTasks(')
    expect(source).toContain('setImageArtifacts(')
  })

  it('derives active Chat images only from exact origin.workspaceItemId and keys the composer', () => {
    expect(source).toContain('filterImageTasksForChat(imageTasks, activeItem.id)')
    expect(source).toContain('workspaceItemId={activeItem.id}')
    expect(source).toContain('key={activeItem.id}')
    expect(source).not.toContain('filterQuickGenerateTasks(imageTasks')
  })

  it('subscribes once, unsubscribes exactly, and delegates event ownership to Foundation', () => {
    expect(source.match(/api\.onImageTaskEvent\(/gu) ?? []).toHaveLength(1)
    expect(source).toContain('startAppImageStateLifecycle({')
    expect(source).toMatch(/reconcileImageTaskEvent\(event,\s*\{/u)
    expect(source).toContain('unsubscribeImageTaskEvents()')
    expect(source).toContain('replaceImageArtifactsForTask(')
  })

  it('makes zero artifact calls for running and one exact targeted call for terminal events', async () => {
    const upsertTask = vi.fn()
    const listImageArtifacts = vi.fn(async ({ taskId }: { taskId: string }) => [artifact('result', taskId)])
    const replaceTaskArtifacts = vi.fn()

    await reconcileImageTaskEvent(
      { type: 'updated', task: task('running-a', 'chat-a', 'running') },
      { upsertTask, listImageArtifacts, replaceTaskArtifacts },
    )
    expect(upsertTask).toHaveBeenCalledOnce()
    expect(listImageArtifacts).not.toHaveBeenCalled()

    await reconcileImageTaskEvent(
      { type: 'succeeded', task: task('terminal-a', 'chat-a', 'succeeded') },
      { upsertTask, listImageArtifacts, replaceTaskArtifacts },
    )
    expect(listImageArtifacts).toHaveBeenCalledOnce()
    expect(listImageArtifacts).toHaveBeenCalledWith({ taskId: 'terminal-a' })
    expect(listImageArtifacts).not.toHaveBeenCalledWith({})
  })

  it('isolates artifact failure after task upsert and never leaks a late Chat A result into Chat B', async () => {
    const taskA = task('task-a', 'chat-a', 'succeeded')
    let globalTasks: ImageTask[] = []
    let globalArtifacts: ImageArtifactPublicDto[] = [artifact('keep-b', 'task-b')]
    let resolveArtifacts: ((value: ImageArtifactPublicDto[]) => void) | undefined
    const listImageArtifacts = vi.fn(
      () =>
        new Promise<ImageArtifactPublicDto[]>((resolve) => {
          resolveArtifacts = resolve
        }),
    )
    const event: ImageTaskEvent = { type: 'succeeded', task: taskA }

    const pending = reconcileImageTaskEvent(event, {
      upsertTask: (next) => {
        globalTasks = [...globalTasks.filter(({ id }) => id !== next.id), next]
      },
      listImageArtifacts,
      replaceTaskArtifacts: (taskId, replacements) => {
        globalArtifacts = [...globalArtifacts.filter((candidate) => candidate.taskId !== taskId), ...replacements]
      },
    })
    const activeChatId = 'chat-b'
    await Promise.resolve()
    resolveArtifacts?.([artifact('late-a', 'task-a')])
    await pending

    expect(globalTasks).toContain(taskA)
    expect(globalArtifacts.map(({ id }) => id)).toEqual(['keep-b', 'late-a'])
    expect(
      globalTasks.filter(
        (candidate) =>
          candidate.request.origin.kind === 'chat' && candidate.request.origin.workspaceItemId === activeChatId,
      ),
    ).toEqual([])

    const failureUpsert = vi.fn()
    await reconcileImageTaskEvent(event, {
      upsertTask: failureUpsert,
      listImageArtifacts: async () => {
        throw new Error('artifact refresh failed')
      },
      replaceTaskArtifacts: vi.fn(),
    })
    expect(failureUpsert).toHaveBeenCalledWith(taskA)
  })

  it('buffers image events so a stale hydration snapshot cannot overwrite newer terminal state', async () => {
    type Snapshot = Readonly<{
      tasks: readonly ImageTask[]
      artifacts: readonly ImageArtifactPublicDto[]
    }>
    const factory = (
      appModule as unknown as {
        createAppImageStateCoordinator?: (options: {
          setTasks(update: (current: readonly ImageTask[]) => ImageTask[]): void
          setArtifacts(update: (current: readonly ImageArtifactPublicDto[]) => ImageArtifactPublicDto[]): void
          listImageArtifacts(request: { taskId: string }): Promise<ImageArtifactPublicDto[]>
        }) => {
          hydrate(snapshot: Promise<Snapshot>): Promise<void>
          handleEvent(event: ImageTaskEvent): Promise<void>
          dispose(): void
        }
      }
    ).createAppImageStateCoordinator
    expect(factory).toBeTypeOf('function')
    let tasks: readonly ImageTask[] = []
    let artifacts: readonly ImageArtifactPublicDto[] = []
    let resolveHydration: ((snapshot: Snapshot) => void) | undefined
    const coordinator = factory?.({
      setTasks: (update) => {
        tasks = update(tasks)
      },
      setArtifacts: (update) => {
        artifacts = update(artifacts)
      },
      listImageArtifacts: async ({ taskId }) => [artifact('terminal-result', taskId)],
    })
    const hydration = coordinator?.hydrate(
      new Promise<Snapshot>((resolve) => {
        resolveHydration = resolve
      }),
    )
    const terminal = task('race-task', 'chat-a', 'succeeded')
    const event = coordinator?.handleEvent({ type: 'succeeded', task: terminal })

    resolveHydration?.({
      tasks: [task('race-task', 'chat-a', 'queued')],
      artifacts: [],
    })
    await Promise.all([hydration, event])

    expect(tasks).toEqual([terminal])
    expect(artifacts.map(({ id }) => id)).toEqual(['terminal-result'])
    coordinator?.dispose()
  })

  it('passes the separate global image domains, keyed Chat references, and narrow actions to each reviewed view', () => {
    const generate = source.slice(
      source.indexOf('<GenerateView'),
      source.indexOf('/>', source.indexOf('<GenerateView')),
    )
    expect(generate).toContain('key={activeItem.id}')
    expect(generate).toContain('workspaceItemId={activeItem.id}')
    expect(generate).toContain('imageTasks={visibleImageTasks}')
    expect(generate).toContain('imageArtifacts={imageArtifacts}')
    expect(generate).toContain('providerRuntimeCatalog={providerRuntimeCatalog}')
    expect(generate).not.toContain('mediaCatalog={mediaCatalog}')
    expect(generate).toContain('pendingImageReferences={activePendingImageReferences}')
    expect(generate).toContain('onConsumePendingImageReferences=')
    expect(generate).toContain('onRejectPendingImageReferences=')
    expect(generate).toContain('onImageTaskCreated={upsertCreatedImageTask}')
    expect(generate).toContain('onCancelImageTask={cancelImageTask}')
    expect(generate).toContain('onDeleteImageTask={deleteImageTask}')
    expect(generate).toContain('onDeleteTask={deleteTask}')
    expect(generate).toContain('onDownloadImageArtifact={downloadImageArtifact}')
    expect(generate).not.toContain('onImageReferencesChange=')

    // Canvas receives a nested JSX classification slot. Its actual catalog
    // reference is verified by rendering AppWorkspace in
    // app/AppWorkspace.classification.test.tsx, not by slicing at a nested />.

    const assets = source.slice(
      source.indexOf('<AssetLibraryView'),
      source.indexOf('/>', source.indexOf('<AssetLibraryView')),
    )
    expect(assets).toContain('imageTasks={imageTasks}')
    expect(assets).toContain('imageArtifacts={imageArtifacts}')
    expect(assets).toContain('groupCache={groupCache}')
    expect(assets).toContain('activeChatWorkspaceItemId=')
    expect(assets).toContain('onDownloadImageArtifact={downloadImageArtifact}')
    expect(assets).toContain('onUseImageArtifactAsReference={useImageArtifactAsReference}')

    // Task history has moved into Settings and is projected by Main across all
    // media. Passing the Chat-only task array here would omit Canvas/audio work.
    expect(source).not.toContain('<TaskHistoryView')
    expect(settingsSource).toContain('<CanonicalUsagePanel')
    expect(settingsSource).toMatch(/\(\['tasks'\] as const\)\.map\(\(section\) =>\s*visitedSections\.current\.has\(section\)/u)
    expect(settingsSource).toContain('mode={section}')
    expect(historySource).toMatch(/api\s*\.\s*queryGenerationHistory\(/u)
    expect(historySource).not.toMatch(/filterImageTasksForChat|listImageTasks|listImageArtifacts/u)
    expect(source).toContain('await actions.locateGenerationSource(attemptId)')
  })

  it('keeps Chat task refresh task-only, Assets global, and Settings history on canonical Main queries', () => {
    expect(source).toContain('const refreshChatTasks = useCallback')
    expect(source).toContain('coordinator.refreshTasks(() => api.listImageTasks())')
    expect(source).toContain('const refreshGlobalImages = useCallback')
    expect(source).toContain('coordinator.refreshGlobal(async () => {')
    expect(source).toContain('const refreshHistory = useCallback')
    expect(source).toContain('const refreshAssets = useCallback')
    expect(source.match(/api\.listImageArtifacts\(\{\}\)/gu) ?? []).toHaveLength(2)
    expect(source).toContain('onRefreshTasks={refreshChatTasks}')
    expect(historySource).toMatch(/api\s*\.\s*queryGenerationHistory\(/u)
    expect(historySource).toContain('api.onCanonicalUsageChanged(')
    expect(source).not.toContain('onRefreshTasks={refreshHistory}')
    expect(source).toContain('onRefresh={refreshAssets}')
  })

  it('uses only the matching image bridge for create upsert, cancel, delete, and pathless download', () => {
    expect(source).toContain('const upsertCreatedImageTask = useCallback')
    expect(source).toContain('coordinator.upsertTask(task)')
    expect(source).toContain('await api.cancelImageTask(taskId)')
    expect(source).toContain('await api.deleteImageTask(taskId)')
    expect(source).toContain('return api.downloadImageArtifact(artifactId)')
    expect(source).not.toContain('downloadImageArtifact(artifactId).filePath')
  })

  it('reloads the V5 runtime catalog on settings close and keeps captured Chat reference ownership through delete and cleanup', () => {
    expect(source).toContain('api.listProviderRuntimeCatalog()')
    expect(source).toContain('createCapturedChatReferenceHandoff({')
    expect(source).toContain('stageImageReferenceForCapturedChat({')
    expect(source).toContain('stageArtifactImageReference(artifactId, api)')
    expect(source).toContain('imageReferenceHandoff.deliver(capturedChatWorkspaceItemId, staged)')
    expect(source).toMatch(/imageReferenceHandoff\s*\.reject\(/u)
    expect(source).toContain('runWorkspaceItemDeletion({')
    expect(source).toContain('imageReferenceHandoff.discardChat(workspaceItemId)')
    expect(source).toContain('imageReferenceHandoff.dispose()')
    expect(source).not.toContain('acceptedImageReferenceStore')
    expect(source).not.toContain('defaultImageModel?.maxReferenceImages')
    expect(source).not.toContain('onImageReferencesChange=')
    expect(source).not.toContain('stageArtifactImageReference(artifactId, api).then(() => activeItem')
  })
})

describe('App image callback orchestration', () => {
  it('keeps a successful Workspace deletion successful when reference cleanup fails', async () => {
    const runDeletion = appFactories.runWorkspaceItemDeletion
    expect(runDeletion).toBeTypeOf('function')
    if (!runDeletion) return
    const order: string[] = []
    const cleanupError = vi.fn()
    const refreshError = vi.fn()
    const deleted = vi.fn(() => order.push('deleted'))

    await runDeletion({
      itemId: 'chat-a',
      deleteItem: async (itemId) => {
        order.push(`delete:${itemId}`)
        return { activeWorkspaceItemId: undefined }
      },
      commitSession: () => order.push('commit'),
      discardChat: async (itemId) => {
        order.push(`discard:${itemId}`)
        throw new Error('lease release failed')
      },
      refreshTasks: async () => {
        order.push('refresh')
      },
      onReferenceCleanupError: () => {
        order.push('cleanup-error')
        cleanupError()
      },
      onTaskRefreshError: refreshError,
      onDeleted: deleted,
    })

    expect(order).toEqual(['delete:chat-a', 'commit', 'discard:chat-a', 'cleanup-error', 'refresh', 'deleted'])
    expect(cleanupError).toHaveBeenCalledOnce()
    expect(refreshError).not.toHaveBeenCalled()
    expect(deleted).toHaveBeenCalledOnce()
  })

  it('releases a staged reference and rejects when its captured Chat was deleted', async () => {
    const stageForChat = appFactories.stageImageReferenceForCapturedChat
    expect(stageForChat).toBeTypeOf('function')
    if (!stageForChat) return
    const staged = reference('deleted-chat-reference')
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)

    await expect(
      stageForChat({
        artifactId: 'artifact-a',
        chatId: 'deleted-chat',
        stage: async () => staged,
        deliver: () => false,
        release,
      }),
    ).rejects.toThrow('Captured Chat reference delivery was rejected.')

    expect(release).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledWith(['deleted-chat-reference'])
  })
})

describe('App image coordinator lifecycle', () => {
  it('lets a StrictMode replacement commit only the newest deferred initial-state generation', async () => {
    const factory = appFactories.createAppEffectGenerationGuard
    expect(factory).toBeTypeOf('function')
    if (!factory) return
    const guard = factory()
    const first = guard.start()
    const secondValue = deferred<string>()
    const firstValue = deferred<string>()
    const commits: string[] = []
    const firstCommit = firstValue.promise.then((value) => {
      if (first.isCurrent()) commits.push(value)
    })

    first.dispose()
    const second = guard.start()
    const secondCommit = secondValue.promise.then((value) => {
      if (second.isCurrent()) commits.push(value)
    })
    firstValue.resolve('stale-first')
    secondValue.resolve('current-second')
    await Promise.all([firstCommit, secondCommit])

    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    expect(commits).toEqual(['current-second'])
    second.dispose()
    expect(second.isCurrent()).toBe(false)
  })

  it('subscribes before restart loading and commits the baseline before draining a synchronous terminal event', async () => {
    const order: string[] = []
    const terminal = task('race-task', 'chat-a', 'succeeded')
    const harness = createCoordinatorHarness(async ({ taskId }) => {
      order.push(`target:${taskId}`)
      return [artifact('terminal-result', taskId)]
    })
    const coordinator = harness.coordinator
    const startLifecycle = appFactories.startAppImageStateLifecycle
    expect(startLifecycle).toBeTypeOf('function')
    if (!coordinator || !startLifecycle) return

    const lifecycle = startLifecycle({
      coordinator,
      subscribe: (callback) => {
        order.push('subscribe')
        callback({ type: 'succeeded', task: terminal })
        return vi.fn()
      },
      loadSnapshot: async () => {
        order.push('loadSnapshot')
        return {
          tasks: [task('race-task', 'chat-a', 'queued')],
          artifacts: [artifact('restart-old', 'race-task')],
        }
      },
    })

    expect(order.slice(0, 2)).toEqual(['subscribe', 'loadSnapshot'])
    await lifecycle.ready

    expect(harness.tasks).toEqual([terminal])
    expect(harness.artifacts.map(({ id }) => id)).toEqual(['terminal-result'])
    expect(order).toEqual(['subscribe', 'loadSnapshot', 'target:race-task'])
    lifecycle.dispose()
  })

  it('disposes before exact unsubscribe, unsubscribes once, and ignores pending hydration and later callbacks', async () => {
    const snapshot = deferred<AppImageSnapshot>()
    const harness = createCoordinatorHarness()
    const coordinator = harness.coordinator
    const startLifecycle = appFactories.startAppImageStateLifecycle
    expect(startLifecycle).toBeTypeOf('function')
    if (!coordinator || !startLifecycle) return

    const order: string[] = []
    const unsubscribe = vi.fn(() => {
      order.push('unsubscribe')
    })
    let listener: ((event: ImageTaskEvent) => void) | undefined
    const lifecycle = startLifecycle({
      coordinator: {
        ...coordinator,
        dispose: () => {
          order.push('coordinator.dispose')
          coordinator.dispose()
        },
      },
      subscribe: (callback) => {
        listener = callback
        return unsubscribe
      },
      loadSnapshot: () => snapshot.promise,
    })

    lifecycle.dispose()
    lifecycle.dispose()
    snapshot.resolve({
      tasks: [task('late-task', 'chat-a', 'queued')],
      artifacts: [artifact('late-artifact', 'late-task')],
    })
    await lifecycle.ready
    listener?.({ type: 'succeeded', task: task('post-dispose', 'chat-a', 'succeeded') })
    await flushMicrotasks()

    expect(order).toEqual(['coordinator.dispose', 'unsubscribe'])
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(harness.setTasks).not.toHaveBeenCalled()
    expect(harness.setArtifacts).not.toHaveBeenCalled()
    expect(harness.artifactLoader).not.toHaveBeenCalled()
  })

  it('keeps the terminal task upsert but makes its pending artifact commit a no-op after dispose', async () => {
    const targeted = deferred<ImageArtifactPublicDto[]>()
    const harness = createCoordinatorHarness(() => targeted.promise)
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(Promise.resolve({ tasks: [], artifacts: [] }))
    harness.setTasks.mockClear()
    harness.setArtifacts.mockClear()

    const terminal = task('pending-terminal', 'chat-a', 'succeeded')
    const pending = coordinator.handleEvent({ type: 'succeeded', task: terminal })
    await flushMicrotasks()

    expect(harness.tasks).toEqual([terminal])
    expect(harness.artifactLoader).toHaveBeenCalledWith({ taskId: 'pending-terminal' })
    coordinator.dispose()
    targeted.resolve([artifact('must-not-commit', 'pending-terminal')])
    await pending

    expect(harness.setTasks).toHaveBeenCalledOnce()
    expect(harness.setArtifacts).not.toHaveBeenCalled()
    expect(harness.artifacts).toEqual([])
  })

  it('does not commit any domain array when disposed hydration resolves late', async () => {
    const snapshot = deferred<AppImageSnapshot>()
    const harness = createCoordinatorHarness()
    const coordinator = harness.coordinator
    if (!coordinator) return

    const hydration = coordinator.hydrate(snapshot.promise)
    await flushMicrotasks()
    coordinator.dispose()
    snapshot.resolve({
      tasks: [task('late-task', 'chat-a', 'queued')],
      artifacts: [artifact('late-artifact', 'late-task')],
    })
    await hydration

    expect(harness.setTasks).not.toHaveBeenCalled()
    expect(harness.setArtifacts).not.toHaveBeenCalled()
  })

  it('treats an empty terminal response as exact task-slice replacement', async () => {
    const harness = createCoordinatorHarness(async () => [])
    const coordinator = harness.coordinator
    if (!coordinator) return
    const oldTarget = artifact('old-target', 'target-task')
    const keepOther = artifact('keep-other', 'other-task')
    await coordinator.hydrate(
      Promise.resolve({
        tasks: [task('target-task', 'chat-a', 'running')],
        artifacts: [oldTarget, keepOther],
      }),
    )

    await coordinator.handleEvent({
      type: 'cancelled',
      task: task('target-task', 'chat-a', 'cancelled'),
    })

    expect(harness.artifacts).toEqual([keepOther])
    expect(harness.artifactLoader).toHaveBeenCalledOnce()
    expect(harness.artifactLoader).toHaveBeenCalledWith({ taskId: 'target-task' })
    expect(harness.artifactLoader).not.toHaveBeenCalledWith({})
  })

  it('runs zero artifact loads for running, one targeted load for terminal, and retains the task on artifact failure', async () => {
    const harness = createCoordinatorHarness(async () => {
      throw new Error('targeted artifact refresh failed')
    })
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(Promise.resolve({ tasks: [], artifacts: [] }))

    const running = task('event-task', 'chat-a', 'running')
    await coordinator.handleEvent({ type: 'updated', task: running })
    expect(harness.artifactLoader).not.toHaveBeenCalled()

    const failed = task('event-task', 'chat-a', 'failed')
    await coordinator.handleEvent({ type: 'failed', task: failed })

    expect(harness.tasks).toEqual([failed])
    expect(harness.artifactLoader).toHaveBeenCalledOnce()
    expect(harness.artifactLoader).toHaveBeenCalledWith({ taskId: 'event-task' })
    expect(harness.artifactLoader).not.toHaveBeenCalledWith({})
  })

  it('serializes a started global refresh before a later terminal event so the targeted result wins', async () => {
    const globalSnapshot =
      deferred<
        Readonly<{
          tasks: readonly ImageTask[]
          artifacts: readonly ImageArtifactPublicDto[]
        }>
      >()
    const terminal = task('serial-task', 'chat-a', 'succeeded')
    const harness = createCoordinatorHarness(async ({ taskId }) => [artifact('target-new', taskId)])
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(Promise.resolve({ tasks: [], artifacts: [] }))

    const globalLoader = vi.fn(() => globalSnapshot.promise)
    const refresh = coordinator.refreshGlobal(globalLoader)
    await flushMicrotasks()
    expect(globalLoader).toHaveBeenCalledOnce()

    const event = coordinator.handleEvent({ type: 'succeeded', task: terminal })
    expect(harness.artifactLoader).not.toHaveBeenCalled()
    globalSnapshot.resolve({
      tasks: [task('serial-task', 'chat-a', 'queued')],
      artifacts: [artifact('global-old', 'serial-task')],
    })
    await Promise.all([refresh, event])

    expect(harness.tasks).toEqual([terminal])
    expect(harness.artifacts.map(({ id }) => id)).toEqual(['target-new'])
  })

  it('does not start a refresh loader until an earlier terminal operation finishes', async () => {
    const targeted = deferred<ImageArtifactPublicDto[]>()
    const harness = createCoordinatorHarness(() => targeted.promise)
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(Promise.resolve({ tasks: [], artifacts: [] }))

    const event = coordinator.handleEvent({
      type: 'succeeded',
      task: task('terminal-first', 'chat-a', 'succeeded'),
    })
    await flushMicrotasks()
    expect(harness.artifactLoader).toHaveBeenCalledOnce()

    const globalLoader = vi.fn(async () => ({
      tasks: [task('terminal-first', 'chat-a', 'succeeded')],
      artifacts: [artifact('global-after-event', 'terminal-first')],
    }))
    const refresh = coordinator.refreshGlobal(globalLoader)
    await flushMicrotasks()
    expect(globalLoader).not.toHaveBeenCalled()

    targeted.resolve([artifact('targeted-first', 'terminal-first')])
    await event
    await refresh

    expect(globalLoader).toHaveBeenCalledOnce()
    expect(harness.artifacts.map(({ id }) => id)).toEqual(['global-after-event'])
  })

  it('recovers the queue after a failed loader and keeps task snapshots isolated', async () => {
    const originalTask = task('snapshot-task', 'chat-a', 'succeeded')
    const originalArtifact = artifact('snapshot-artifact', 'snapshot-task')
    const harness = createCoordinatorHarness()
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(
      Promise.resolve({
        tasks: [originalTask],
        artifacts: [originalArtifact],
      }),
    )

    const failure = new Error('task refresh failed')
    await expect(
      coordinator.refreshTasks(async () => {
        throw failure
      }),
    ).rejects.toBe(failure)
    const nextTask = task('after-failure', 'chat-b', 'running')
    await coordinator.handleEvent({ type: 'updated', task: nextTask })
    expect(harness.tasks).toEqual([originalTask, nextTask])

    harness.setTasks.mockClear()
    harness.setArtifacts.mockClear()
    expect(harness.setTasks).not.toHaveBeenCalled()
    expect(harness.setArtifacts).not.toHaveBeenCalled()
    expect(harness.tasks[0]).toBe(originalTask)
    expect(harness.artifacts[0]).toBe(originalArtifact)
  })

  it('keeps a deferred Chat A terminal result global after the visible Chat switches to B', async () => {
    const targeted = deferred<ImageArtifactPublicDto[]>()
    const harness = createCoordinatorHarness(() => targeted.promise)
    const coordinator = harness.coordinator
    if (!coordinator) return
    await coordinator.hydrate(Promise.resolve({ tasks: [], artifacts: [] }))

    const terminalA = task('task-a', 'chat-a', 'succeeded')
    const pending = coordinator.handleEvent({ type: 'succeeded', task: terminalA })
    await flushMicrotasks()
    const activeChatId = 'chat-b'
    targeted.resolve([artifact('late-a', 'task-a')])
    await pending

    expect(filterImageTasksForChat(harness.tasks, activeChatId)).toEqual([])
    expect(filterImageTasksForChat(harness.tasks, 'chat-a')).toEqual([terminalA])
    expect(harness.artifacts.map(({ id }) => id)).toEqual(['late-a'])
  })
})

describe('captured Chat reference handoff', () => {
  it('transfers Generate-accepted references out of the App pending handoff before Settings reload or cleanup', async () => {
    const handoffFactory = appFactories.createCapturedChatReferenceHandoff
    expect(handoffFactory).toBeTypeOf('function')
    if (!handoffFactory) return
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const handoff = handoffFactory({
      chatExists: (chatId) => chatId === 'chat-a',
      release,
      onChange: vi.fn(),
    })
    const pending = [reference('selected-a'), reference('selected-b')]
    pending.forEach((item) => {
      handoff.deliver('chat-a', item)
    })

    handoff.consume(
      'chat-a',
      pending.map((item) => item.referenceId),
    )
    await handoff.dispose()

    expect(handoff.pendingFor('chat-a')).toEqual([])
    expect(release).not.toHaveBeenCalled()
    expect(generateSource).toMatch(/acceptPendingReferences\(\s*pendingImageReferences,?\s*\)/u)
    expect(generateSource).toContain('modelConfigId: imageModelConfigId')
    expect(generateSource).toContain('maxReferenceImages,')
    expect(generateSource).toContain('useRevisionedDraftState<StagedReferenceTrayItem[]>(initialComposerDraft?.image.references ?? [], imageDraftRevisionRef)')
    expect(generateSource).toContain('if (detail?.itemId !== workspaceItemId) return')
  })

  it('does not release Generate-owned submit-in-flight references during App disposal', async () => {
    const handoffFactory = appFactories.createCapturedChatReferenceHandoff
    expect(handoffFactory).toBeTypeOf('function')
    if (!handoffFactory) return
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const handoff = handoffFactory({
      chatExists: (chatId) => chatId === 'chat-a',
      release,
      onChange: vi.fn(),
    })
    const submitted = reference('submitted-in-flight')
    const later = reference('added-later')
    handoff.deliver('chat-a', submitted)
    handoff.deliver('chat-a', later)
    handoff.consume('chat-a', [submitted.referenceId, later.referenceId])

    await handoff.dispose()

    expect(release).not.toHaveBeenCalled()
    expect(source).not.toContain('replaceImageReferencesForChat')
  })

  it('releases each Generate-rejected pending lease exactly once', async () => {
    const factory = appFactories.createCapturedChatReferenceHandoff
    expect(factory).toBeTypeOf('function')
    if (!factory) return
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const handoff = factory({
      chatExists: (chatId) => chatId === 'chat-a',
      release,
      onChange: vi.fn(),
    })
    const references = [reference('keep-first'), reference('overflow-b'), reference('overflow-c')]
    references.forEach((item) => {
      handoff.deliver('chat-a', item)
    })

    handoff.consume('chat-a', ['keep-first'])
    await handoff.reject('chat-a', ['overflow-b', 'overflow-c', 'overflow-b'])

    expect(handoff.pendingFor('chat-a')).toEqual([])
    expect(release).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledWith(['overflow-b', 'overflow-c'])
  })

  it('keeps a staged descriptor keyed to captured Chat A after active navigation changes to B', () => {
    const chats = new Set(['chat-a', 'chat-b'])
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const onChange = vi.fn()
    const factory = appFactories.createCapturedChatReferenceHandoff
    expect(factory).toBeTypeOf('function')
    if (!factory) return
    const handoff = factory({ chatExists: (chatId) => chats.has(chatId), release, onChange })

    let activeChatId = 'chat-a'
    const capturedChatId = activeChatId
    const staged = reference('captured-a')
    activeChatId = 'chat-b'
    expect(handoff.deliver(capturedChatId, staged)).toBe(true)

    expect(activeChatId).toBe('chat-b')
    expect(handoff.pendingFor('chat-a')).toEqual([staged])
    expect(handoff.pendingFor('chat-b')).toEqual([])
    expect(handoff.pendingFor('chat-a')).not.toBe(handoff.pendingFor('chat-a'))
    expect(onChange).toHaveBeenCalledOnce()
    expect(release).not.toHaveBeenCalled()
  })

  it('transfers consumed leases without release and releases rejected or deleted Chat leases once', async () => {
    const chats = new Set(['chat-a'])
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const factory = appFactories.createCapturedChatReferenceHandoff
    expect(factory).toBeTypeOf('function')
    if (!factory) return
    const handoff = factory({ chatExists: (chatId) => chats.has(chatId), release, onChange: vi.fn() })
    const consumed = reference('consumed')
    const rejected = reference('over-limit')
    const deleted = reference('deleted-chat')
    handoff.deliver('chat-a', consumed)
    handoff.deliver('chat-a', rejected)
    handoff.deliver('chat-a', deleted)

    handoff.consume('chat-a', ['consumed', 'consumed'])
    expect(release).not.toHaveBeenCalled()
    await handoff.reject('chat-a', ['over-limit', 'over-limit'])
    await handoff.reject('chat-a', ['over-limit'])
    chats.delete('chat-a')
    await handoff.discardChat('chat-a')

    expect(release.mock.calls).toEqual([[['over-limit']], [['deleted-chat']]])
    expect(handoff.pendingFor('chat-a')).toEqual([])
  })

  it('rejects missing/deleted Chat delivery and disposes every still-owned ID exactly once', async () => {
    const chats = new Set(['chat-a', 'chat-b'])
    const release = vi.fn(async (_referenceIds: readonly string[]) => undefined)
    const factory = appFactories.createCapturedChatReferenceHandoff
    expect(factory).toBeTypeOf('function')
    if (!factory) return
    const handoff = factory({ chatExists: (chatId) => chats.has(chatId), release, onChange: vi.fn() })
    const notOwned = reference('not-owned')
    chats.delete('chat-b')
    expect(handoff.deliver('chat-b', notOwned)).toBe(false)
    if (!handoff.deliver('chat-b', notOwned)) {
      await release([notOwned.referenceId])
    }

    handoff.deliver('chat-a', reference('owned-a'))
    chats.add('chat-b')
    handoff.deliver('chat-b', reference('owned-b'))
    await handoff.dispose()
    await handoff.dispose()

    expect(release.mock.calls).toEqual([[['not-owned']], [['owned-a', 'owned-b']]])
    expect(handoff.deliver('chat-a', reference('after-dispose'))).toBe(false)
    expect(handoff.pendingFor('chat-a')).toEqual([])
    expect(handoff.pendingFor('chat-b')).toEqual([])
  })
})
