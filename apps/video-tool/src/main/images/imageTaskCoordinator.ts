import { randomUUID } from 'node:crypto'
import { createImageTaskStreamPreview } from './ImageTaskStreamPreview'

import type {
  CreateImageTaskRequest,
  ImageParameterEvidence,
  ImageTask,
  ImageTaskError,
  ImageTaskStatus,
  ResolvedImageReferenceInput,
} from '@hoodmagic/image-core'
import type { Image2GenerateResult } from '@hoodmagic/provider-adapters'

import type { MediaProviderAdmission } from '../media/mediaProviderAdmission'
import { matchesRemovedProviderModel, type RemovedProviderModelBinding } from '../media/ProviderModelRemoval'
import { prepareImageParameterEvidence, withImageRequestEvidence } from './imageParameterEvidence'
import type { ImageProviderService, PreparedImageProviderRequest } from './imageProviderService'
import type { ImageReferenceStagingService } from './imageReferenceStagingService'
import { normalizeProviderUsage } from '../usage/CanonicalUsageNormalization'
import { recordCanonicalUsageReceipt } from '../usage/CanonicalUsageReceiptEvents'
import {
  cloneImageTask,
  coordinatorMessages,
  type ImageTaskCoordinatorDependencies,
  ImageTaskCoordinatorError,
  type ImageTaskQueueJob,
  isConfigurationPreparationError,
  providerFailure,
  providerSubmissionOutcomeUnknown,
  toPublicImageTaskRequest,
} from './imageTaskCoordinatorContracts'
import type { ImageTaskEventBus } from './imageTaskEventBus'
import { ImageTaskPersistence } from './imageTaskPersistence'

export { ImageTaskCoordinatorError } from './imageTaskCoordinatorContracts'

export type ImageTaskCreationAdmissionTarget = Readonly<{ request: CreateImageTaskRequest }>
export type ImageTaskCreationAdmissionGuard = (target: ImageTaskCreationAdmissionTarget) => (() => void) | Promise<() => void>

export class ImageTaskCoordinator {
  private readonly stagingService: Pick<ImageReferenceStagingService, 'acquire' | 'releaseTask'>
  private readonly providerService: Pick<ImageProviderService, 'prepare' | 'execute'>
  private readonly eventBus: Pick<ImageTaskEventBus, 'emit'>
  private readonly createTaskId: () => string
  private readonly providerAdmission: MediaProviderAdmission | undefined
  private readonly persistence: ImageTaskPersistence
  private readonly queues = new Map<string, ImageTaskQueueJob[]>()
  private readonly activeCounts = new Map<string, number>()
  private readonly jobs = new Map<string, ImageTaskQueueJob>()
  private readonly drainingProfiles = new Set<string>()
  private readonly settlements = new Set<Promise<void>>()
  private disposed = false
  private disposePromise?: Promise<void>
  private recoveryPromise: Promise<void> | undefined
  private activeLifecycleOperations = 0
  private readonly lifecycleIdleWaiters = new Set<() => void>()
  private readonly creationAdmissionGuards = new Set<ImageTaskCreationAdmissionGuard>()

  constructor(dependencies: ImageTaskCoordinatorDependencies) {
    this.stagingService = dependencies.stagingService
    this.providerService = dependencies.providerService
    this.eventBus = dependencies.eventBus
    this.createTaskId = dependencies.createTaskId ?? randomUUID
    this.providerAdmission = dependencies.providerAdmission
    this.persistence = new ImageTaskPersistence(dependencies)
  }

  registerCreationAdmissionGuard(guard: ImageTaskCreationAdmissionGuard): () => void {
    if (this.disposed) throw new ImageTaskCoordinatorError('image_task_coordinator_disposed')
    if (this.creationAdmissionGuards.has(guard)) throw new Error('The image creation admission guard is already registered.')
    this.creationAdmissionGuards.add(guard)
    return () => { this.creationAdmissionGuards.delete(guard) }
  }

  async create(raw: CreateImageTaskRequest, identity?: {taskId: string}): Promise<ImageTask> {
    const request = structuredClone(raw)
    const endLifecycleOperation = this.beginLifecycleOperation()
    const releases: (() => void)[] = []
    try {
      for (const guard of [...this.creationAdmissionGuards]) releases.push(await guard({ request }))
      const taskId = identity?.taskId ?? this.createTaskId()
      if (typeof taskId !== 'string' || taskId.trim().length === 0) {
        throw new ImageTaskCoordinatorError('image_task_id_collision')
      }
      const referenceIds = (request.referenceImages ?? []).map((reference) => reference.referenceId)
      let resolvedReferences: ResolvedImageReferenceInput[]
      let resolvedMask: ResolvedImageReferenceInput | undefined
      try {
        resolvedReferences = await this.stagingService.acquire(referenceIds, taskId)
        if (request.mask) {
          resolvedMask = (await this.stagingService.acquire([request.mask.referenceId], taskId))[0]
        }
      } catch (error) {
        await this.safeRelease(taskId)
        throw error
      }

      let persisted: ImageTask | undefined
      try {
        persisted = await this.withProviderAdmission(request.providerProfileId, async () => {
          let prepared: PreparedImageProviderRequest
          try {
            prepared = await this.providerService.prepare(request, {
              taskId,
              resolvedReferences,
              ...(resolvedMask ? { resolvedMask } : {}),
            })
          } catch {
            throw new ImageTaskCoordinatorError('image_task_prepare_failed')
          }
          if (this.disposed) throw new ImageTaskCoordinatorError('image_task_coordinator_disposed')
          return this.persistence.createTask(taskId, {
            ...prepared.task,
            parameterEvidence: prepareImageParameterEvidence(prepared),
          })
        })
      } catch (error) {
        await this.safeRelease(taskId)
        throw error
      }
      if (!persisted) {
        await this.safeRelease(taskId)
        throw new ImageTaskCoordinatorError('image_task_persist_failed')
      }

      const safeTask = cloneImageTask(persisted)
      this.eventBus.emit({ type: 'created', task: safeTask })
      this.enqueue(safeTask)
      if (this.disposed) {
        await this.cancel(taskId)
        throw new ImageTaskCoordinatorError('image_task_coordinator_disposed')
      }
      return cloneImageTask(safeTask)
    } finally {
      for (const release of releases.reverse()) release()
      endLifecycleOperation()
    }
  }

  async cancel(taskId: string): Promise<ImageTask | undefined> {
    const result = await this.persistence.cancelTask(taskId)
    if (!result.task || !result.changed) return result.task

    const job = this.jobs.get(taskId)
    if (job) {
      job.cancelled = true
      job.controller.abort(new DOMException('Local image task waiting was cancelled.', 'AbortError'))
      const queue = this.queues.get(job.profileId)
      if (queue)
        this.queues.set(
          job.profileId,
          queue.filter((candidate) => candidate.taskId !== taskId),
        )
    }
    const safeTask = cloneImageTask(result.task)
    this.eventBus.emit({ type: 'cancelled', task: safeTask })
    await this.safeRelease(taskId)
    if (job && !job.started) this.jobs.delete(taskId)
    this.schedule(job?.profileId)
    return cloneImageTask(safeTask)
  }

  async delete(taskId: string): Promise<void> {
    if (this.jobs.has(taskId)) throw new ImageTaskCoordinatorError('image_task_active')
    const deleted = await this.persistence.deleteTask(taskId)
    if (!deleted) return
    this.eventBus.emit({ type: 'deleted', task: cloneImageTask(deleted) })
    await this.safeRelease(taskId)
  }

  async listProviderConfigurationTaskReferences() {
    if (this.recoveryPromise || this.disposed) throw new Error('provider_configuration_recovering')
    return this.persistence.listProviderConfigurationTaskReferences(new Set(this.jobs.keys()))
  }

  async list(): Promise<ImageTask[]> {
    return this.persistence.listTasks()
  }

  async stopForRemovedModels(bindings: readonly RemovedProviderModelBinding[]): Promise<void> {
    for (const task of await this.persistence.listTasks()) {
      if (!bindings.some(binding => matchesRemovedProviderModel(binding, { ...task.request, ...task.request.runtimeBinding }))) continue
      const job = this.jobs.get(task.id)
      if (job) {
        job.cancelled = true
        job.controller.abort(Object.assign(new Error('The image model was removed.'), { code: 'model_removed' }))
        const queue = this.queues.get(job.profileId)
        if (queue) this.queues.set(job.profileId, queue.filter(candidate => candidate.taskId !== task.id))
        if (!job.started) this.jobs.delete(task.id)
      }
      if (task.error?.code === 'model_removed') this.eventBus.emit({ type: 'failed', task: cloneImageTask(task) })
    }
  }

  async recover(): Promise<void> {
    const endLifecycleOperation = this.beginLifecycleOperation()
    try {
      if (this.recoveryPromise) {
        await this.recoveryPromise
        return
      }
      const recovery = this.performRecovery()
      this.recoveryPromise = recovery
      try {
        await recovery
      } finally {
        if (this.recoveryPromise === recovery) this.recoveryPromise = undefined
      }
    } finally {
      endLifecycleOperation()
    }
  }

  async dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise
    this.disposed = true
    this.disposePromise = (async () => {
      await this.waitForLifecycleIdle()
      const taskIds = [...this.jobs.keys()]
      for (const taskId of taskIds) {
        try {
          const task = await this.persistence.getTask(taskId)
          if (task?.remoteTask) this.jobs.get(taskId)?.controller.abort(new DOMException('Polling paused for restart.', 'AbortError'))
          else await this.cancel(taskId)
        } catch {
          const job = this.jobs.get(taskId)
          job?.controller.abort(new DOMException('Local image task waiting was disposed.', 'AbortError'))
          await this.safeRelease(taskId)
        }
      }
      for (const queue of this.queues.values()) queue.splice(0, queue.length)
      while (this.settlements.size > 0) {
        await Promise.allSettled([...this.settlements])
      }
      for (const taskId of taskIds) await this.safeRelease(taskId)
      this.jobs.clear()
      this.queues.clear()
      this.activeCounts.clear()
      this.drainingProfiles.clear()
    })()
    return this.disposePromise
  }

  private beginLifecycleOperation(): () => void {
    if (this.disposed) throw new ImageTaskCoordinatorError('image_task_coordinator_disposed')
    this.activeLifecycleOperations += 1
    let active = true
    return () => {
      if (!active) return
      active = false
      this.activeLifecycleOperations -= 1
      if (this.activeLifecycleOperations === 0) {
        for (const resolve of this.lifecycleIdleWaiters) resolve()
        this.lifecycleIdleWaiters.clear()
      }
    }
  }

  private async waitForLifecycleIdle(): Promise<void> {
    if (this.activeLifecycleOperations === 0) return
    await new Promise<void>((resolve) => {
      this.lifecycleIdleWaiters.add(resolve)
    })
  }

  private enqueue(task: ImageTask): void {
    if (this.jobs.has(task.id)) return
    const job: ImageTaskQueueJob = {
      taskId: task.id,
      profileId: task.request.providerProfileId,
      controller: new AbortController(),
      cancelled: false,
      started: false,
    }
    this.jobs.set(task.id, job)
    const queue = this.queues.get(job.profileId) ?? []
    queue.push(job)
    this.queues.set(job.profileId, queue)
    this.schedule(job.profileId)
  }

  private schedule(profileId?: string): void {
    if (!profileId || this.disposed || this.drainingProfiles.has(profileId)) return
    this.drainingProfiles.add(profileId)
    void (async () => {
      try {
        while (!this.disposed) {
          const queue = this.queues.get(profileId) ?? []
          const active = this.activeCounts.get(profileId) ?? 0
          const limit = await this.profileConcurrency(profileId)
          if (active >= limit || queue.length === 0) break
          const job = queue.shift()
          if (!job) continue
          if (job.cancelled) continue
          job.started = true
          this.activeCounts.set(profileId, active + 1)
          const settlement = this.runJob(job)
            .catch(() => undefined)
            .finally(() => {
              this.settlements.delete(settlement)
              this.jobs.delete(job.taskId)
              const nextActive = Math.max(0, (this.activeCounts.get(profileId) ?? 1) - 1)
              this.activeCounts.set(profileId, nextActive)
              this.schedule(profileId)
            })
          this.settlements.add(settlement)
        }
      } finally {
        this.drainingProfiles.delete(profileId)
        const queue = this.queues.get(profileId) ?? []
        if (!this.disposed && queue.length > 0) {
          const active = this.activeCounts.get(profileId) ?? 0
          if (active === 0) this.schedule(profileId)
        }
      }
    })()
  }

  private async profileConcurrency(profileId: string): Promise<number> {
    try {
      return await this.persistence.profileConcurrency(profileId)
    } catch {
      return 1
    }
  }

  private async withProviderAdmission<T>(providerId: string, operation: () => Promise<T>): Promise<T> {
    return this.providerAdmission ? this.providerAdmission.run(providerId, operation) : operation()
  }

  private async runJob(job: ImageTaskQueueJob): Promise<void> {
    try {
      const latest = await this.persistence.getTask(job.taskId)
      if (!latest || latest.status !== 'queued' || job.cancelled) return
      const publicRequest = toPublicImageTaskRequest(latest)
      const referenceIds = (publicRequest.referenceImages ?? []).map((reference) => reference.referenceId)
      let resolvedReferences: ResolvedImageReferenceInput[]
      let resolvedMask: ResolvedImageReferenceInput | undefined
      try {
        resolvedReferences = await this.stagingService.acquire(referenceIds, job.taskId)
        if (publicRequest.mask) {
          resolvedMask = (await this.stagingService.acquire([publicRequest.mask.referenceId], job.taskId))[0]
        }
      } catch {
        await this.failMatchingTask(job.taskId, ['queued'], {
          code: 'image_task_prepare_failed',
          message: coordinatorMessages.image_task_prepare_failed,
        })
        return
      }

      let prepared: PreparedImageProviderRequest
      try {
        prepared = await this.providerService.prepare(publicRequest, {
          taskId: job.taskId,
          resolvedReferences,
          ...(resolvedMask ? { resolvedMask } : {}),
        })
      } catch (error) {
        const code = isConfigurationPreparationError(error)
          ? 'image_task_configuration_changed'
          : 'image_task_prepare_failed'
        await this.failMatchingTask(job.taskId, ['queued'], {
          code,
          message: coordinatorMessages[code],
        })
        return
      }
      if (
        prepared.task.id !== latest.id ||
        prepared.resolvedRequest.providerProfileId !== latest.request.providerProfileId ||
        prepared.resolvedRequest.modelConfigId !== latest.request.modelConfigId ||
        prepared.resolvedRequest.configurationFingerprint !== latest.request.configurationFingerprint
      ) {
        await this.failMatchingTask(job.taskId, ['queued'], {
          code: 'image_task_configuration_changed',
          message: coordinatorMessages.image_task_configuration_changed,
        })
        return
      }

      if (latest.remoteTask && !(['kling.images', 'kling.image-expand', 'kling.subject-completion'].includes(prepared.execution.adapterId) || (prepared.execution.adapterId === 'bailian.images' && ['wanx-x-painting','wanx-sketch-to-image-lite'].includes(prepared.resolvedRequest.upstreamModel)))) {
        await this.failMatchingTask(job.taskId, ['queued'], { code: 'image_task_configuration_changed', message: 'A remote image task cannot be resubmitted through another adapter.' })
        return
      }
      let running = await this.persistence.transitionRunning(job.taskId, latest.request.configurationFingerprint)
      if (!running || job.cancelled) return
      this.eventBus.emit({ type: 'updated', task: cloneImageTask(running) })

      let previewSequence = 0
      let providerResult: Image2GenerateResult
      let evidence = running.parameterEvidence ?? prepareImageParameterEvidence(prepared)
      try {
        const dispatch = () => this.providerService.execute(prepared, {
          signal: job.controller.signal,
          ...(latest.remoteTask ? { resumeTask: latest.remoteTask } : {}),
          onSubmitted: async remoteTask => {
            if (!(['kling.images', 'kling.image-expand', 'kling.subject-completion'].includes(prepared.execution.adapterId) || (prepared.execution.adapterId === 'bailian.images' && ['wanx-x-painting','wanx-sketch-to-image-lite'].includes(prepared.resolvedRequest.upstreamModel)))) throw new Error('Unexpected remote image task receipt.')
            running = await this.persistence.recordRemoteTask(job.taskId, remoteTask)
            this.eventBus.emit({ type: 'updated', task: cloneImageTask(running) })
          },
          onPreview: async candidate => {
            if (!prepared.resolvedRequest.advancedOptions?.stream) throw new TypeError('An image preview requires an explicit streaming request.')
            if (job.cancelled || job.controller.signal.aborted) return
            if (candidate.outputIndex >= prepared.resolvedRequest.count) throw new TypeError('Image preview index exceeds the frozen output count.')
            const preview = await createImageTaskStreamPreview(candidate, ++previewSequence)
            if (job.cancelled || job.controller.signal.aborted) return
            const current = await this.persistence.getTask(job.taskId)
            if (current?.status === 'running') this.eventBus.emit({ type: 'preview', task: cloneImageTask(current), preview })
          },
          onUsage: async receipt => {
            await recordCanonicalUsageReceipt({ kind: 'legacy_image_task', id: job.taskId }, normalizeProviderUsage({ ...receipt, receiptRevision: `image-${job.taskId}` }))
          },
          onRequestSummary: (summary) => {
            evidence = withImageRequestEvidence(evidence, summary)
          },
        })
        const admitted = await this.withProviderAdmission(job.profileId, async () => {
          if (job.cancelled || await this.persistence.isModelRemoved(running!)) throw Object.assign(new Error('The image model was removed.'), { code: 'model_removed' })
          return { response: dispatch() }
        })
        providerResult = await admitted.response
      } catch (error) {
        if (error && typeof error === 'object' && 'requestSummary' in error) {
          evidence = withImageRequestEvidence(
            evidence,
            error.requestSummary as import('@hoodmagic/provider-adapters').Image2RequestSummary | undefined,
          )
        }
        if (this.disposed && (await this.persistence.getTask(job.taskId))?.remoteTask) return
        const failure = providerFailure(error)
        if (providerSubmissionOutcomeUnknown(error)) {
          const unknown = await this.persistence.markSubmissionUnknown(job.taskId, failure, evidence)
          if (unknown) this.eventBus.emit({ type: 'submission_unknown', task: cloneImageTask(unknown) })
          return
        }
        await this.failMatchingTask(job.taskId, ['running'], failure, evidence)
        return
      }
      evidence = withImageRequestEvidence(evidence, providerResult.requestSummary)
      evidence.response = {
        ...evidence.response,
        returnedCount: providerResult.requestSummary?.returnedImageCount ?? providerResult.images.length,
      }
      const completed = await this.persistence.persistOutputs(
        { ...running!, parameterEvidence: evidence },
        providerResult.images,
      )
      if (completed?.status === 'succeeded') {
        this.eventBus.emit({ type: 'succeeded', task: cloneImageTask(completed) })
      } else if (completed?.status === 'failed') {
        this.eventBus.emit({ type: 'failed', task: cloneImageTask(completed) })
      }
    } catch {
      await this.failMatchingTask(job.taskId, ['queued', 'running'], {
        code: 'image_task_internal_error',
        message: coordinatorMessages.image_task_internal_error,
      }).catch(() => undefined)
    } finally {
      await this.safeRelease(job.taskId)
    }
  }

  private async failMatchingTask(
    taskId: string,
    expectedStatuses: readonly ImageTaskStatus[],
    error: ImageTaskError,
    evidence?: ImageParameterEvidence,
  ): Promise<ImageTask | undefined> {
    const failed = await this.persistence.failMatchingTask(taskId, expectedStatuses, error, evidence)
    if (failed) this.eventBus.emit({ type: 'failed', task: cloneImageTask(failed) })
    return failed
  }

  private async performRecovery(): Promise<void> {
    const { interrupted, queued } = await this.persistence.recoverTasks()
    for (const task of interrupted) {
      this.eventBus.emit({ type: 'failed', task: cloneImageTask(task) })
      await this.safeRelease(task.id)
    }
    for (const task of queued) this.enqueue(task)
  }

  private async safeRelease(taskId: string): Promise<void> {
    try {
      await this.stagingService.releaseTask(taskId)
    } catch {
      // Lease cleanup is best-effort here; callers keep stable task/error surfaces.
    }
  }
}
