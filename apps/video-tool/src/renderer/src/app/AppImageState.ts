import type { ImageArtifactPublicDto, ImageSizeSelectionOption, ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { replaceImageArtifactsForTask, upsertImageTask } from '../generation/generationTimeline'
import { reconcileImageTaskEvent } from '../image/imageTaskEventModel'

export type RuntimeImageModel = Readonly<{
  sourceDefinedOutput?: boolean
  promptRequirement?: 'optional' | 'none'
  advancedOptions?: import('@hoodmagic/image-core').ImageAdvancedOptionAvailability
  id: string
  label: string
  capabilities: Readonly<{
    textToImage: boolean
    referenceImage: boolean
    maskedEdit: boolean
  }>
  supportedSizes: readonly string[]
  sizeSelections?: readonly ImageSizeSelectionOption[]
  defaultSize2k?: string
  defaultSize4k?: string
  supportedQualities: readonly ('auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max')[]
  supportedFormats: readonly ('png' | 'jpeg' | 'webp')[]
  maxOutputCount: number
  maxReferenceImages: number
}>

export type RuntimeImageProfile = Readonly<{
  id: string
  name: string
  enabled: true
  models: readonly RuntimeImageModel[]
}>

/**
 * Renderer-only image selection data. A profile-shaped return value is kept
 * only for the legacy composer component API; its id is the opaque
 * modelConfigId, never a provider identity.
 */
export const projectReadyRuntimeImageProfiles = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
): readonly RuntimeImageProfile[] => {
  if (!catalog) return []
  return catalog.models.flatMap((model) => {
    if (model.mediaKind !== 'image' || model.readiness !== 'ready' || model.surfaces.canvas !== 'ready') {
      return []
    }
    const imageModel: RuntimeImageModel = Object.freeze({
      ...(model.capabilities.sourceDefinedOutput ? { sourceDefinedOutput: true } : {}),
      ...(model.capabilities.promptRequirement ? { promptRequirement: model.capabilities.promptRequirement } : {}),
      ...(model.capabilities.advancedOptions ? { advancedOptions: model.capabilities.advancedOptions } : {}),
      id: model.modelConfigId,
      label: model.display.modelLabel,
      capabilities: Object.freeze({
        textToImage: model.capabilities.textToImage,
        referenceImage: model.capabilities.referenceImage,
        maskedEdit: model.capabilities.maskedEdit,
      }),
      supportedSizes: model.capabilities.supportedSizes,
      ...(model.capabilities.sizeSelections ? { sizeSelections: model.capabilities.sizeSelections } : {}),
      ...(model.capabilities.defaultSize2k === undefined ? {} : { defaultSize2k: model.capabilities.defaultSize2k }),
      ...(model.capabilities.defaultSize4k === undefined ? {} : { defaultSize4k: model.capabilities.defaultSize4k }),
      supportedQualities: model.capabilities.supportedQualities,
      supportedFormats: model.capabilities.supportedFormats,
      maxOutputCount: model.capabilities.maxOutputCount,
      maxReferenceImages: model.capabilities.maxReferenceImages,
    })
    return [
      Object.freeze({
        id: model.modelConfigId,
        name: model.display.groupLabel,
        enabled: true as const,
        models: Object.freeze([imageModel]),
      }),
    ]
  })
}

export const runtimeImageDefaultModelId = (catalog: ProviderRuntimeCatalogPublicDto | undefined): string =>
  catalog?.defaults.image ?? ''

export const findReadyRuntimeImageModel = (
  profiles: readonly RuntimeImageProfile[],
  providerProfileId: string,
  modelConfigId: string,
): RuntimeImageModel | undefined =>
  profiles
    .find((profile) => profile.id === providerProfileId && profile.enabled)
    ?.models.find((model) => model.id === modelConfigId)

export const runtimeImageTaskSupportsMaskedEdit = (
  profiles: readonly RuntimeImageProfile[],
  request: Readonly<{ providerProfileId: string; modelConfigId: string }>,
): boolean =>
  findReadyRuntimeImageModel(profiles, request.modelConfigId, request.modelConfigId)?.capabilities.maskedEdit ===
  true

export type AppImageSnapshot = Readonly<{
  tasks: readonly ImageTask[]
  artifacts: readonly ImageArtifactPublicDto[]
}>

type ImageArrayUpdate<T> = (current: readonly T[]) => T[]

export type AppImageStateCoordinatorOptions = Readonly<{
  setTasks(update: ImageArrayUpdate<ImageTask>): void
  setArtifacts(update: ImageArrayUpdate<ImageArtifactPublicDto>): void
  listImageArtifacts(request: Readonly<{ taskId: string }>): Promise<ImageArtifactPublicDto[]>
}>

export type AppImageStateCoordinator = Readonly<{
  hydrate(snapshot: Promise<AppImageSnapshot>): Promise<void>
  handleEvent(event: ImageTaskEvent): Promise<void>
  upsertTask(task: ImageTask): Promise<void>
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

type BufferedImageOperation = Readonly<{
  run(): Promise<void>
  resolve(): void
  reject(error: unknown): void
}>

export function createAppImageStateCoordinator(options: AppImageStateCoordinatorOptions): AppImageStateCoordinator {
  let phase: 'buffering' | 'live' | 'disposed' = 'buffering'
  let hydrationStarted = false
  let tail: Promise<void> = Promise.resolve()
  let bufferedOperations: BufferedImageOperation[] = []

  const append = (run: () => Promise<void>): Promise<void> => {
    const operation = tail.then(async () => {
      if (phase === 'disposed') return
      await run()
    })
    tail = operation.catch(() => undefined)
    return operation
  }

  const enqueue = (run: () => Promise<void>): Promise<void> => {
    if (phase === 'disposed') return Promise.resolve()
    if (phase === 'live') return append(run)

    return new Promise<void>((resolve, reject) => {
      bufferedOperations.push({ run, resolve, reject })
    })
  }

  const commitTask = (task: ImageTask): void => {
    if (phase === 'disposed') return
    options.setTasks((current) => upsertImageTask(current, task))
  }

  const commitTaskArtifacts = (taskId: string, artifacts: readonly ImageArtifactPublicDto[]): void => {
    if (phase === 'disposed') return
    options.setArtifacts((current) => replaceImageArtifactsForTask(current, taskId, artifacts))
  }

  const hydrate = (snapshot: Promise<AppImageSnapshot>): Promise<void> => {
    if (hydrationStarted) {
      return Promise.reject(new Error('Image state hydration already started.'))
    }
    hydrationStarted = true
    if (phase === 'disposed') {
      void snapshot.catch(() => undefined)
      return Promise.resolve()
    }

    phase = 'live'
    const baseline = append(async () => {
      const next = await snapshot
      if (phase === 'disposed') return
      options.setTasks(() => [...next.tasks])
      options.setArtifacts(() => [...next.artifacts])
    })
    const pending = bufferedOperations
    bufferedOperations = []
    const drained = pending.map((buffered) => {
      const operation = append(buffered.run)
      operation.then(buffered.resolve, buffered.reject)
      return operation
    })

    return Promise.allSettled(drained).then(() => baseline)
  }

  const handleEvent = (event: ImageTaskEvent): Promise<void> =>
    enqueue(() =>
      reconcileImageTaskEvent(event, {
        upsertTask: commitTask,
        listImageArtifacts: options.listImageArtifacts,
        replaceTaskArtifacts: commitTaskArtifacts,
      }),
    )

  const upsertTask = (task: ImageTask): Promise<void> =>
    enqueue(async () => {
      commitTask(task)
    })

  const refreshTasks = (load: () => Promise<readonly ImageTask[]>): Promise<void> =>
    enqueue(async () => {
      const tasks = await load()
      if (phase === 'disposed') return
      options.setTasks(() => [...tasks])
    })

  const refreshGlobal = (
    load: () => Promise<
      Readonly<{
        tasks: readonly ImageTask[]
        artifacts: readonly ImageArtifactPublicDto[]
      }>
    >,
  ): Promise<void> =>
    enqueue(async () => {
      const next = await load()
      if (phase === 'disposed') return
      options.setTasks(() => [...next.tasks])
      options.setArtifacts(() => [...next.artifacts])
    })

  const dispose = (): void => {
    if (phase === 'disposed') return
    phase = 'disposed'
    const pending = bufferedOperations
    bufferedOperations = []
    for (const operation of pending) operation.resolve()
  }

  return {
    hydrate,
    handleEvent,
    upsertTask,
    refreshTasks,
    refreshGlobal,
    dispose,
  }
}

export type AppImageStateLifecycle = Readonly<{
  ready: Promise<void>
  dispose(): void
}>

export function startAppImageStateLifecycle(
  options: Readonly<{
    coordinator: AppImageStateCoordinator
    subscribe(callback: (event: ImageTaskEvent) => void): () => void
    loadSnapshot(): Promise<AppImageSnapshot>
  }>,
): AppImageStateLifecycle {
  const unsubscribeImageTaskEvents = options.subscribe((event) => {
    void options.coordinator.handleEvent(event)
  })
  let snapshot: Promise<AppImageSnapshot>
  try {
    snapshot = options.loadSnapshot()
  } catch (error) {
    snapshot = Promise.reject(error)
  }
  const ready = options.coordinator.hydrate(snapshot)
  let disposed = false

  return {
    ready,
    dispose: () => {
      if (disposed) return
      disposed = true
      options.coordinator.dispose()
      unsubscribeImageTaskEvents()
    },
  }
}
