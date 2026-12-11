import type { ProviderConfigurationTaskReference } from './media/ProviderConfigurationTaskReference'
import { isProviderModelTaskRemoved, matchesRemovedProviderModel, stopRemovedModelLegacyTasks, type RemovedProviderModelBinding } from './media/ProviderModelRemoval'
import {
  prepareVideoAttachments,
  type VideoAttachmentResolver,
} from './features/generation/video/VideoOperationAttachments'
import { randomUUID } from 'node:crypto'

import { VideoProviderError } from '@hoodmagic/provider-adapters'
import { removeVideoTask, sanitizeVideoTokenEstimateSnapshot, upsertVideoTask } from '@hoodmagic/storage'
import type { VideoGenerationRequest, VideoProviderType, VideoTask, VideoTaskOrigin } from '@hoodmagic/video-core'
import {
  canCancelVideoTask,
  createVideoTokenEstimateSnapshot,
  isTerminalVideoTaskStatus,
  resolveVideoModelConfig,
} from '@hoodmagic/video-core'

import { type MediaArtifactLocation, toControlledMediaArtifactUrl } from './media/registerMediaArtifactProtocol'
import { TaskEventBus } from './taskEventBus'
import {
  createSafeVideoTaskPollingDiagnostic,
  createSafeVideoTaskSubmissionError,
  rethrowSafeVideoProviderError,
  isVideoPreDispatchFailure,
  type VideoTaskCoordinatorOptions,
  VideoTaskCreateOutcomeUnknownError,
  type VideoTaskCreationOptions,
  type VideoTaskServiceLike,
} from './videoTaskCoordinatorContracts'
import { VideoTaskCoordinatorRouting } from './videoTaskCoordinatorRouting'
import { downloadVideoForTask, VideoTaskLocalResults, type VideoTaskLocalResultAdmission } from './videoTaskLocalResults'
import {
  LOCAL_SAVE_ERROR,
  markVideoLocalSaveSucceeded,
  repairVideoTaskMediaUrls,
  resolvePersistedVideoArtifact,
  toRendererVideoTask,
} from './videoTaskMediaProjection'
import { VideoTaskPersistence } from './videoTaskPersistence'
import type { VideoToolDataStore } from './videoToolDataStore'

export type {
  ActiveResolvedVideoGenerationConfig,
  ResolvedVideoGenerationConfig,
  VideoTaskCoordinatorOptions,
  VideoTaskCreationOptions,
  VideoTaskServiceLike,
} from './videoTaskCoordinatorContracts'
export { VideoTaskCreateOutcomeUnknownError } from './videoTaskCoordinatorContracts'

export type VideoTaskCreationAdmissionTarget = Readonly<{ request: VideoGenerationRequest; origin: VideoTaskOrigin }>
export type VideoTaskCreationAdmissionGuard = (target: VideoTaskCreationAdmissionTarget) => (() => void) | Promise<() => void>

export class VideoTaskCoordinator {
  private readonly configurationOperations = new Map<string, {task: VideoTask; count: number}>()
  private readonly activeProviderCalls = new Set<{ task: VideoTask; controller: AbortController }>()
  private readonly resolveOfficialReferences: VideoTaskCoordinatorOptions['resolveOfficialReferences']
  private readonly resolveAttachments: VideoAttachmentResolver | undefined
  private readonly dataStore: VideoToolDataStore
  private readonly eventBus: TaskEventBus
  private readonly createProviderService: (provider: VideoProviderType) => VideoTaskServiceLike
  private readonly providerAdmission: VideoTaskCoordinatorOptions['providerAdmission']
  private readonly routing: VideoTaskCoordinatorRouting
  private readonly localResults: VideoTaskLocalResults
  private readonly persistence: VideoTaskPersistence
  private readonly defaultDownloadDirectory: string | undefined
  private readonly creationAdmissionGuards = new Set<VideoTaskCreationAdmissionGuard>()

  constructor(options: VideoTaskCoordinatorOptions) {
    this.resolveOfficialReferences = options.resolveOfficialReferences
    this.resolveAttachments = options.resolveAttachments
    this.dataStore = options.dataStore
    this.eventBus = options.eventBus
    this.createProviderService = options.createProviderService
    this.providerAdmission = options.providerAdmission
    this.routing = new VideoTaskCoordinatorRouting(options)
    const persistenceEventBus = new TaskEventBus()
    persistenceEventBus.subscribe((event) => {
      this.eventBus.emit({ type: event.type, task: this.toRendererTask(event.task) })
    })
    this.localResults = new VideoTaskLocalResults({
      dataStore: options.dataStore,
      videoResultStore: options.videoResultStore,
      localSaveRetryDelaysMs: options.localSaveRetryDelaysMs,
      scheduleLocalSaveRetry: options.scheduleLocalSaveRetry,
      persistExistingTask: (taskId, update, beforeMutation) => this.persistence.persistExistingTask(taskId, update, beforeMutation),
    })
    this.persistence = new VideoTaskPersistence({
      dataStore: options.dataStore,
      eventBus: persistenceEventBus,
      localResults: this.localResults,
    })
    this.defaultDownloadDirectory = options.defaultDownloadDirectory
  }

  /** Signals stay in Main memory and never become part of a durable task. */
  private dispatchProviderCall<T>(task: VideoTask, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    const call = { task, controller }
    this.activeProviderCalls.add(call)
    let abort: (() => void) | undefined
    return new Promise<T>((resolve, reject) => {
      abort = () => reject(new VideoProviderError('model_removed', 'The video model was removed; local tracking stopped.'))
      controller.signal.addEventListener('abort', abort, { once: true })
      // Invoke within the caller's short admission boundary. A provider that
      // ignores its signal still cannot keep this local operation pending.
      try { operation(controller.signal).then(resolve, reject) } catch (error) { reject(error) }
    }).finally(() => {
      if (abort) controller.signal.removeEventListener('abort', abort)
      this.activeProviderCalls.delete(call)
    })
  }

  registerCreationAdmissionGuard(guard: VideoTaskCreationAdmissionGuard): () => void {
    if (this.creationAdmissionGuards.has(guard)) throw new Error('The video creation admission guard is already registered.')
    this.creationAdmissionGuards.add(guard)
    return () => { this.creationAdmissionGuards.delete(guard) }
  }

  private async withCreationAdmission<T>(target: VideoTaskCreationAdmissionTarget, operation: () => Promise<T>): Promise<T> {
    const releases: (() => void)[] = []
    try {
      for (const guard of [...this.creationAdmissionGuards]) releases.push(await guard(target))
      return await operation()
    } finally { for (const release of releases.reverse()) release() }
  }

  async createTask(
    rawRequest: VideoGenerationRequest,
    rawOrigin: VideoTaskOrigin,
    options: VideoTaskCreationOptions = {},
  ): Promise<VideoTask> {
    const request = structuredClone(rawRequest), origin = structuredClone(rawOrigin)
    const { registration, admissionProviderId } = await this.withCreationAdmission({ request, origin }, async () => {
    if(['officialAssetReferences','providerMedia','videoBase64','videoMimeType','editSessionOwner','editSessionSubmissionId'].some(key=>Object.hasOwn(request,key)))throw new TypeError('Main-only media fields are not accepted.')
    if (request.kling?.editSession && origin.kind === 'quick_generate' && !origin.conversationId?.trim()) throw new TypeError('An owned Chat is required for edit sessions.')
    const normalizedModelConfigId = request.modelConfigId?.trim()
    if (request.modelConfigId !== undefined && !normalizedModelConfigId) {
      throw new Error('Video model configuration is unavailable.')
    }
    if (normalizedModelConfigId === undefined) {
      throw new Error('model_protocol_retired')
    }
    const admittedRequest = {
      // Detach before any async routing/upload can outlive the caller's draft.
      ...JSON.parse(JSON.stringify(request)) as VideoGenerationRequest,
      modelConfigId: normalizedModelConfigId,
      ...(origin.kind === 'quick_generate' && origin.conversationId ? { conversationId: origin.conversationId } : {}),
    }
    const admissionProviderId = await this.routing.resolveAdmissionProviderId(admittedRequest)
    const register = async () => {
      const data = await this.dataStore.read()
      if (origin.kind === 'quick_generate' && origin.conversationId && !data.workspaceItems.some(item => item.kind === 'chat' && item.id === origin.conversationId)) throw new VideoProviderError('chat_owner_unavailable', 'The originating Chat no longer exists.')
      const routing = await this.routing.resolveRequestRouting(data, admittedRequest)
      const officialAssetReferences = routing.request.officialRegistrations?.length
        ? await this.resolveOfficialReferences?.(routing.request) : undefined
      if (routing.request.officialRegistrations?.length && !officialAssetReferences) throw new Error('ark_portrait_account_unverified')
      const operation = await this.routing.compileOperation({ ...routing.request, ...(officialAssetReferences ? { officialAssetReferences } : {}) }, data)
      const effectiveRequest = await prepareVideoAttachments(
        operation.request,
        routing.resolved.providerConnectionId,
        this.resolveAttachments,
      )
      const config = routing.config
      this.routing.validateAssetReferencesForGeneration(effectiveRequest, data, operation.sources)
      const overrideSnapshot =
        options.tokenEstimateSnapshot === undefined
          ? undefined
          : sanitizeVideoTokenEstimateSnapshot(options.tokenEstimateSnapshot)
      if (options.tokenEstimateSnapshot !== undefined && !overrideSnapshot) {
        throw new TypeError('Video Token estimate snapshot is invalid.')
      }
      const model = resolveVideoModelConfig(effectiveRequest.model, config.models)
      const tokenEstimateSnapshot =
        overrideSnapshot ??
        createVideoTokenEstimateSnapshot({
          ...(model.tokenEstimatePolicy ? { policy: model.tokenEstimatePolicy } : {}),
          resolution: effectiveRequest.resolution,
          ratio: effectiveRequest.ratio,
          ...(effectiveRequest.duration > 0 ? { outputDurationSeconds: effectiveRequest.duration } : {}),
          hasInputVideo: effectiveRequest.content.some(
            (item) => item.type === 'video_url' && item.role === 'reference_video',
          ),
        })
      const now = new Date().toISOString()
      const localTask: VideoTask = {
        id: options.taskId ?? randomUUID(),
        provider: routing.resolved.legacyProvider,
        status: 'queued',
        model: effectiveRequest.model,
        ...(effectiveRequest.modelConfigId ? { modelConfigId: effectiveRequest.modelConfigId } : {}),
        ...(routing.resolved
          ? {
              providerProfileId: routing.resolved.providerProfileId,
              providerConnectionId: routing.resolved.providerConnectionId,
              adapterId: routing.resolved.adapterId,
              contractVersion: routing.resolved.contractVersion,
              upstreamModel: routing.resolved.upstreamModel,
            }
          : {}),
        ...(origin.kind === 'quick_generate' && origin.conversationId ? { conversationId: origin.conversationId } : {}),
        origin,
        prompt: effectiveRequest.prompt,
        mode: effectiveRequest.mode,
        ...(origin.kind === 'workflow' ? {} : { request: (() => {
          const {providerMedia:_providerMedia,editSessionOwner:_editSessionOwner,editSessionSubmissionId:_editSessionSubmissionId,...safe}=effectiveRequest as import('@hoodmagic/provider-adapters').OfficialVideoGenerationRequest
          return routing.resolved.legacyProvider==='google'?{...safe,content:admittedRequest.content}:safe
        })() }),
        acceptedRecipe: operation.acceptedRecipe,
        tokenEstimateSnapshot,
        createdAt: now,
        updatedAt: now,
      }
      const persistedLocal = await this.persistence.persistTask(localTask, 'created')
      return { routing, effectiveRequest, config, persistedLocal }
    }
    const registration =
      admissionProviderId && this.providerAdmission
        ? await this.providerAdmission.run(admissionProviderId, register)
        : await register()
    return { registration, admissionProviderId }
    })
    const { routing, effectiveRequest, config, persistedLocal } = registration
    let providerTask: VideoTask
    try {
      const dispatch = () => this.dispatchProviderCall(persistedLocal, signal => this.createProviderService(routing.resolved.legacyProvider).createTask(
        { ...effectiveRequest, ...(effectiveRequest.kling?.editSession ? {
          editSessionOwner: origin.kind === 'workflow' ? `canvas:${origin.workflowId}:${origin.nodeId}` : `chat:${origin.conversationId!}`,
          editSessionSubmissionId: persistedLocal.id,
        } : {}) },
        config,
        { signal },
      ))
      const admit = async () => {
        const current = await this.dataStore.read()
        if (isProviderModelTaskRemoved(current, persistedLocal) || current.tasks.find(task => task.id === persistedLocal.id)?.error?.code === 'model_removed')
          throw new VideoProviderError('model_removed', 'The video model was removed before dispatch.')
        return { response: dispatch() }
      }
      const admitted = this.providerAdmission ? await this.providerAdmission.run(admissionProviderId ?? persistedLocal.id, admit) : await admit()
      providerTask = await admitted.response
    } catch (error) {
      const current = (await this.dataStore.read()).tasks.find(task => task.id === persistedLocal.id)
      if (current?.error?.code === 'model_removed') return this.toRendererTask(current)
      const failedAt = new Date().toISOString()
      const localFailure = isVideoPreDispatchFailure(error)
      const definitelyRejected = localFailure || error instanceof VideoProviderError && error.status !== undefined && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)
      await this.persistence.persistExistingTask(persistedLocal.id, (latestTask) => ({
        ...latestTask,
        status: definitelyRejected ? 'failed' : 'unknown',
        error: definitelyRejected ? createSafeVideoTaskSubmissionError(error) : { code: 'video_task_submission_unknown', message: 'The provider may have accepted the original video submission; inspect this task without submitting a replacement.' },
        updatedAt: failedAt,
        ...(definitelyRejected ? { completedAt: failedAt } : {}),
      }))
      if (localFailure) rethrowSafeVideoProviderError(error)
      if (definitelyRejected) rethrowSafeVideoProviderError(error)
      throw new VideoTaskCreateOutcomeUnknownError()
    }
    const savedTask =
      (await this.persistence.persistProviderTask(
        persistedLocal,
        this.toSafeProviderTaskResult(persistedLocal, providerTask),
      )) ?? persistedLocal
    return this.toRendererTask(savedTask)
  }

  /** Main-only adoption of an already accepted, scoped draft finalization. Never submits. */
  async adoptAcceptedTask(task: VideoTask): Promise<VideoTask> {
    const h3 = task.provider==='minimax' && task.adapterId==='minimax.h3' && task.model==='MiniMax-H3' && task.upstreamModel==='MiniMax-H3' && task.status==='succeeded' && task.acceptedRecipe?.configurationSnapshot.resolution==='2k' && task.id.startsWith('h3-regeneration-')
    if (!h3 || !task.providerTaskId ||
      !task.providerConnectionId || !task.modelConfigId || task.request) throw new TypeError('Accepted final task is invalid.')
    const data = await this.dataStore.read()
    const existing = data.tasks.find(item => item.id === task.id)
    if (existing) {
      if (existing.providerTaskId !== task.providerTaskId || existing.providerConnectionId !== task.providerConnectionId)
        throw new TypeError('Accepted task identity differs.')
      return this.toRendererTask(existing)
    }
    const saved = await this.persistence.persistTask(task, 'created')
    const reconciled = await this.persistence.persistProviderTask(saved, this.toSafeProviderTaskResult(saved, task))
    return this.toRendererTask(reconciled ?? saved)
  }

  private async beginConfigurationOperation(task: VideoTask) {
    const register = async () => {
      const data = await this.dataStore.read()
      if (isProviderModelTaskRemoved(data, task) || data.tasks.find(item => item.id === task.id)?.error?.code === 'model_removed')
        throw new VideoProviderError('model_removed', 'The video model was removed; local tracking stopped.')
      const config = await this.routing.resolveTaskConfig(task)
      const previous = this.configurationOperations.get(task.id)
      this.configurationOperations.set(task.id, {task, count: (previous?.count ?? 0) + 1})
      return config
    }
    const config = this.providerAdmission
      ? await this.providerAdmission.run(task.providerConnectionId ?? task.providerProfileId ?? task.id, register)
      : await register()
    return {config, release: () => {
      const operation = this.configurationOperations.get(task.id)
      if (operation && operation.count > 1) this.configurationOperations.set(task.id, {...operation,count:operation.count-1})
      else this.configurationOperations.delete(task.id)
    }}
  }

  async refreshTask(taskId: string): Promise<VideoTask | undefined> {
    let data = await this.dataStore.read()
    const original = data.tasks.find(item => item.id === taskId)
    if (original && isProviderModelTaskRemoved(data, original)) data = await this.dataStore.transact(stopRemovedModelLegacyTasks)
    const task = data.tasks.find((item) => item.id === taskId)
    // A lost create acknowledgement never proves a provider task identity.
    // Do not poll a guessed/local ID or turn this inspection into a new POST.
    if (task?.error?.code === 'video_task_submission_unknown' && !task.providerTaskId) return this.toRendererTask(task)
    const usage = data.usageRecords.find((record) => record.mediaKind === 'video' && record.taskId === taskId)
    const needsTerminalReconciliation =
      task?.status === 'succeeded' && ((usage?.mediaKind === 'video' && usage.tokenAccuracy !== 'exact') || (task.provider === 'google' && !task.localFilePath))
    if (!task || (isTerminalVideoTaskStatus(task.status) && !needsTerminalReconciliation)) {
      return task ? this.toRendererTask(task) : undefined
    }

    const {config, release} = await this.beginConfigurationOperation(task)
    try {
    const dispatch = async () => {
      const current = await this.dataStore.read()
      if (isProviderModelTaskRemoved(current, task) || current.tasks.find(item => item.id === task.id)?.error?.code === 'model_removed')
        return { response: Promise.resolve(current.tasks.find(item => item.id === task.id) ?? task) }
      return { response: this.dispatchProviderCall(task, signal => this.createProviderService(task.provider).refreshTask(task, config, { signal })).catch(rethrowSafeVideoProviderError) }
    }
    const admitted = this.providerAdmission ? await this.providerAdmission.run(task.providerConnectionId ?? task.id, dispatch) : await dispatch()
    const providerTask = await admitted.response
    const savedTask = await this.persistence.persistProviderTask(
      task,
      this.toSafeProviderTaskResult(task, providerTask),
    )
    return savedTask ? this.toRendererTask(savedTask) : undefined
    } catch (error) {
      const current = (await this.dataStore.read()).tasks.find(item => item.id === task.id)
      if (current?.error?.code === 'model_removed') return this.toRendererTask(current)
      throw error
    } finally { release() }
  }

  async cancelTask(taskId: string): Promise<VideoTask | undefined> {
    const data = await this.dataStore.read()
    const task = data.tasks.find((item) => item.id === taskId)
    if (!task) {
      return undefined
    }

    if (!canCancelVideoTask(task)) {
      throw new VideoProviderError(
        'task_not_cancellable',
        task.provider === 'volcengine'
          ? 'Volcengine official API can only cancel queued tasks. Running tasks cannot be cancelled.'
          : 'This task cannot be cancelled in its current status.',
      )
    }

    const {config, release} = await this.beginConfigurationOperation(task)
    try {
    const providerTask = await this.dispatchProviderCall(task, signal => this.createProviderService(task.provider)
      .cancelTask(task, config, { signal }))
      .catch(rethrowSafeVideoProviderError)
    if (!providerTask) {
      return undefined
    }

    const savedTask = await this.persistence.persistProviderTask(
      task,
      this.toSafeProviderTaskResult(task, providerTask),
    )
    return savedTask ? this.toRendererTask(savedTask) : undefined
    } catch (error) {
      const current = (await this.dataStore.read()).tasks.find(item => item.id === task.id)
      if (current?.error?.code === 'model_removed') return this.toRendererTask(current)
      const definitelyRejected = error instanceof VideoProviderError && error.status !== undefined && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)
      if (!definitelyRejected) await this.persistence.persistExistingTask(task.id, latest => isTerminalVideoTaskStatus(latest.status) ? latest : ({ ...latest, status: 'unknown', error: { code: 'video_task_cancellation_unknown', message: 'The original video cancellation may have been accepted; inspect the same provider task before any further action.' }, updatedAt: new Date().toISOString() }))
      throw error
    } finally { release() }
  }

  async deleteTask(taskId: string): Promise<void> {
    let deletedTask: VideoTask | undefined
    await this.dataStore.transact((data) => {
      const task = data.tasks.find((candidate) => candidate.id === taskId)
      if (!task) {
        return data
      }

      if (task.origin?.kind === 'workflow') {
        deletedTask = { ...task, hidden: true }
        return upsertVideoTask(data, deletedTask)
      }

      if (!isTerminalVideoTaskStatus(task.status) || this.configurationOperations.has(taskId)) {
        throw new VideoProviderError('task_not_deletable', 'This task is still being tracked. Wait for it to finish before deleting its history.')
      }
      deletedTask = task
      return removeVideoTask(data, taskId)
    })

    if (deletedTask) {
      this.eventBus.emit({ type: 'deleted', task: this.toRendererTask(deletedTask) })
    }
  }

  async downloadTask(taskId: string, admission?: VideoTaskLocalResultAdmission): Promise<{ filePath: string }> {
    const data = await this.dataStore.read()
    const task = data.tasks.find((item) => item.id === taskId)
    if (!task) {
      throw new Error('Task not found.')
    }

    if (admission && this.localResults.enabled) {
      const saved = await this.localResults.persist(task.id, 0, admission)
      if (!saved || saved.localSaveStatus !== 'saved' || !saved.localFilePath) throw new Error(LOCAL_SAVE_ERROR.message)
      return { filePath: saved.localFilePath }
    }

    const existingLocalFilePath = task.localFilePath
    if (existingLocalFilePath && (await this.localResults.isExistingLocalFile(existingLocalFilePath))) {
      const controlledFileUrl = toControlledMediaArtifactUrl(task.id)
      if (task.localFileUrl !== controlledFileUrl || task.localSaveStatus !== 'saved' || task.localSaveError) {
        await this.persistence.persistExistingTask(task.id, (latestTask) =>
          markVideoLocalSaveSucceeded(latestTask, existingLocalFilePath, controlledFileUrl),
          admission ? async current => { await admission.beforeStart(current); admission.started() } : undefined,
        )
      } else if (admission) await admission.beforeStart(await this.dataStore.read())
      return { filePath: existingLocalFilePath }
    }

    if (this.localResults.enabled) {
      this.localResults.invalidateScheduledLocalSaveRetry(task.id)
      const savedTask = await this.localResults.persist(task.id, 0)
      if (!savedTask) {
        throw new Error('Task not found.')
      }
      if (savedTask.localSaveStatus !== 'saved' || !savedTask.localFilePath) {
        throw new Error(LOCAL_SAVE_ERROR.message)
      }
      return { filePath: savedTask.localFilePath }
    }

    const filePath = await downloadVideoForTask(task, data.settings, this.defaultDownloadDirectory, admission ? async () => { await admission.beforeStart(await this.dataStore.read()); admission.started() } : undefined)

    const savedTask = await this.persistence.persistExistingTask(task.id, (latestTask) => ({
      ...latestTask,
      localFilePath: filePath,
      localFileUrl: toControlledMediaArtifactUrl(task.id),
      updatedAt: new Date().toISOString(),
    }), admission ? current => admission.assertOriginal(current) : undefined)
    if (!savedTask) {
      throw new Error('Task not found.')
    }

    return { filePath }
  }

  async recoverLocalResults(): Promise<void> {
    if (!this.localResults.enabled) return

    const data = await this.dataStore.read()
    const taskIdsToRecover: string[] = []
    for (const persistedTask of data.tasks) {
      const task = repairVideoTaskMediaUrls(persistedTask)
      if (task.status !== 'succeeded' || !task.videoUrl) continue

      const existingLocalFilePath = task.localFilePath
      if (existingLocalFilePath && (await this.localResults.isExistingLocalFile(existingLocalFilePath))) {
        const controlledFileUrl = toControlledMediaArtifactUrl(task.id)
        if (
          persistedTask.localFileUrl !== controlledFileUrl ||
          task.localSaveStatus !== 'saved' ||
          task.localSaveError
        ) {
          await this.persistence.persistExistingTask(task.id, (latestTask) =>
            markVideoLocalSaveSucceeded(latestTask, existingLocalFilePath, controlledFileUrl),
          )
        }
        if (task.outputDurationSeconds === undefined) taskIdsToRecover.push(task.id)
        continue
      }

      taskIdsToRecover.push(task.id)
    }

    await Promise.all(taskIdsToRecover.map((taskId) => this.localResults.persist(taskId, 0)))
  }

  async listProviderConfigurationTaskReferences(): Promise<readonly ProviderConfigurationTaskReference[]> {
    // Include hidden records and in-memory cleanup even after a terminal write.
    // Never hydrate media, retry downloads, query a provider or update persistence.
    const tasks = new Map((await this.dataStore.read()).tasks.map(task => [task.id,task]))
    for (const {task} of this.configurationOperations.values()) if (!tasks.has(task.id)) tasks.set(task.id,task)
    return [...tasks.values()].map(task => ({
      taskId: task.id,
      providerProfileId: task.providerProfileId,
      providerConnectionId: task.providerConnectionId,
      modelConfigId: task.modelConfigId,
      responsibility: this.configurationOperations.has(task.id) ? 'active_execution' : isTerminalVideoTaskStatus(task.status) ? 'none' : task.status === 'unknown' ? 'recoverable_remote' : 'active_execution',
    }))
  }

  async stopForRemovedModels(bindings: readonly RemovedProviderModelBinding[]): Promise<void> {
    for (const { task, controller } of this.activeProviderCalls) {
      if (bindings.some(binding => matchesRemovedProviderModel(binding, task))) controller.abort('model_removed')
    }
    const data = await this.dataStore.transact(stopRemovedModelLegacyTasks)
    for (const task of data.tasks) if (task.error?.code === 'model_removed' && bindings.some(binding => matchesRemovedProviderModel(binding, task))) {
      this.eventBus.emit({ type: 'updated', task: this.toRendererTask(task) })
    }
  }

  async listTasks(): Promise<VideoTask[]> {
    const data = await this.dataStore.read()
    const repairedTasks = data.tasks.map(repairVideoTaskMediaUrls)
    const changed = repairedTasks.some((task, index) => JSON.stringify(task) !== JSON.stringify(data.tasks[index]))
    const tasks = changed
      ? (
          await this.dataStore.transact((currentData) => ({
            ...currentData,
            tasks: currentData.tasks.map(repairVideoTaskMediaUrls),
          }))
        ).tasks
      : repairedTasks

    for (const task of tasks) {
      if (
        this.localResults.enabled &&
        task.status === 'succeeded' &&
        task.videoUrl &&
        !task.localFilePath &&
        task.localSaveStatus === undefined
      ) {
        void this.localResults.persist(task.id, 0)
      }
    }

    return Promise.all(tasks.filter((task) => !task.hidden).map(async (task) => {
      const hydrated = this.localResults.enabled && task.status === 'succeeded' && task.localFilePath && task.outputDurationSeconds === undefined ? await this.localResults.persist(task.id, 0) : task
      return this.toRendererTask(hydrated ?? task)
    }))
  }

  async resolveMediaArtifact(artifactId: string): Promise<MediaArtifactLocation | undefined> {
    return resolvePersistedVideoArtifact((await this.dataStore.read()).tasks, artifactId)
  }

  async pollActiveTasks(): Promise<void> {
    const data = await this.dataStore.read()
    const activeTaskIds = data.tasks.filter((task) => !isTerminalVideoTaskStatus(task.status)).map((task) => task.id)

    for (const taskId of activeTaskIds) {
      try {
        await this.refreshTask(taskId)
      } catch (error) {
        console.warn('[video-tool main] task polling failed', ...createSafeVideoTaskPollingDiagnostic(taskId, error))
      }
    }
  }

  private toRendererTask(task: VideoTask): VideoTask {
    const projection =
      task.localFileUrl?.startsWith('hoodmagic-media://artifact/') === true
        ? (() => {
            const { localFilePath: _localFilePath, ...safeTask } = task
            return safeTask
          })()
        : toRendererVideoTask(task)
    const {
      providerBaseUrl: _providerBaseUrl,
      videoUrl: _videoUrl,
      videoBase64: _videoBase64,
      videoMimeType: _videoMimeType,
      lastFrameUrl: _lastFrameUrl,
      acceptedRecipe: _acceptedRecipe,
      ...rendererTask
    } = projection
    return rendererTask
  }

  /**
   * Providers may update execution state only. V5 binding identity and every
   * secret-bearing transport field remain coordinator-owned Main state.
   */
  private toSafeProviderTaskResult(initialTask: VideoTask, providerTask: VideoTask): VideoTask {
    if (providerTask.provider === 'google' && providerTask.videoBase64 && providerTask.status === 'succeeded') this.localResults.retainInlineOutput(initialTask.id, providerTask.videoBase64, providerTask.videoMimeType)
    const {
      id,
      providerTaskId,
      status,
      rawStatus,
      progress,
      videoUrl,
      lastFrameUrl,
      usage,
      error,
      updatedAt,
      completedAt,
    } = providerTask
    const safeError =
      error && typeof error === 'object'
        ? {
            ...(typeof error.code === 'string' && /^[a-z0-9_]{1,128}$/u.test(error.code) ? { code: error.code } : {}),
            message: 'Video provider task failed.',
          }
        : undefined
    return {
      ...initialTask,
      id,
      ...(providerTaskId === undefined ? {} : { providerTaskId }),
      status,
      ...(rawStatus === undefined ? {} : { rawStatus }),
      ...(progress === undefined ? {} : { progress }),
      ...(videoUrl === undefined ? {} : { videoUrl }),
      ...(lastFrameUrl === undefined ? {} : { lastFrameUrl }),
      ...(usage === undefined ? {} : { usage }),
      ...(safeError === undefined ? {} : { error: safeError }),
      updatedAt,
      ...(completedAt === undefined ? {} : { completedAt }),
    }
  }
}
