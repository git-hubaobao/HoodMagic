import type { ProviderConfigurationTaskReference } from '../media/ProviderConfigurationTaskReference'
import { isProviderModelTaskRemoved, stopRemovedModelLegacyTasks } from '../media/ProviderModelRemoval'
import {
  IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
  type ImageArtifact,
  type ImageParameterEvidence,
  type ImageTask,
  type ImageTaskError,
  type ImageTaskStatus,
  markImageTaskCancelled,
  markImageTaskFailed,
  markImageTaskRunning,
  markImageTaskSubmissionUnknown,
  markImageTaskSucceeded,
  sanitizeImageParameterEvidence,
  sanitizeImageTaskError,
  sanitizeImageRemoteTask,
} from '@hoodmagic/image-core'
import type { Image2GeneratedImage } from '@hoodmagic/provider-adapters'
import {
  commitImageTaskArtifacts,
  upsertImageTask,
  upsertUsageForImageTask,
  type VideoToolData,
} from '@hoodmagic/storage'

import type { ImageArtifactStore } from './imageArtifactStore'
import { ImageArtifactStoreError } from './imageArtifactStore'
import {
  freezeImageOutputContractForPersistence,
  type ImageOutputContract,
  ImageOutputContractError,
  imageOutputWarnings,
} from './imageOutputContract'
import {
  cloneImageTask,
  coordinatorMessages,
  type ImageTaskCoordinatorDependencies,
  ImageTaskCoordinatorError,
} from './imageTaskCoordinatorContracts'

const findTask = (data: VideoToolData, taskId: string): ImageTask | undefined =>
  data.imageTasks.find((task) => task.id === taskId)

const outputFailure = (outputIndex: number, error?: unknown): ImageTaskError => {
  if (error instanceof ImageArtifactStoreError && error.code === 'image_output_format_mismatch') {
    return { code: 'image_output_format_mismatch', message: 'Image output format does not match the requested format.' }
  }
  if (error instanceof ImageArtifactStoreError && error.code === 'image_output_size_mismatch') {
    const outputSize = error.outputSize
    return {
      code: 'image_output_size_mismatch',
      message: `Image output ${outputIndex + 1} dimensions do not match the requested output size.`,
      ...(outputSize === undefined
        ? {}
        : {
            outputSize: {
              expectedWidth: outputSize.expected.width,
              expectedHeight: outputSize.expected.height,
              actualWidth: outputSize.actual.width,
              actualHeight: outputSize.actual.height,
            },
          }),
    }
  }
  return {
    code: 'image_output_persist_failed',
    outputIndex,
    message: `Image output ${outputIndex + 1} could not be persisted.`,
  }
}

const missingOutputFailure = (outputIndex: number): ImageTaskError => ({
  code: 'image_output_missing',
  outputIndex,
  message: `Image output ${outputIndex + 1} was not returned by the provider.`,
})

export type ImageTaskCancellationResult = {
  task?: ImageTask
  changed: boolean
}

export type ImageTaskRecoveryResult = {
  interrupted: ImageTask[]
  queued: ImageTask[]
}

export class ImageTaskPersistence {
  private readonly dataStore: ImageTaskCoordinatorDependencies['dataStore']
  private readonly artifactStore: Pick<ImageArtifactStore, 'persist'>

  constructor(dependencies: Pick<ImageTaskCoordinatorDependencies, 'dataStore' | 'artifactStore'>) {
    this.dataStore = dependencies.dataStore
    this.artifactStore = dependencies.artifactStore
  }

  async createTask(taskId: string, preparedTask: ImageTask): Promise<ImageTask | undefined> {
    let persisted: ImageTask | undefined
    await this.transactData((data) => {
      if (findTask(data, taskId)) throw new ImageTaskCoordinatorError('image_task_id_collision')
      if (preparedTask.id !== taskId || preparedTask.status !== 'queued') {
        throw new ImageTaskCoordinatorError('image_task_prepare_failed')
      }
      const next = this.upsertTaskAndUsage(data, preparedTask)
      persisted = findTask(next, taskId)
      return next
    })
    return persisted ? cloneImageTask(persisted) : undefined
  }

  async cancelTask(taskId: string): Promise<ImageTaskCancellationResult> {
    let task: ImageTask | undefined
    let changed = false
    await this.transactData((data) => {
      const current = findTask(data, taskId)
      if (!current) return data
      if (current.status !== 'queued' && current.status !== 'running') {
        task = cloneImageTask(current)
        return data
      }
      task = markImageTaskCancelled(current)
      changed = true
      return this.upsertTaskAndUsage(data, task)
    })
    return { ...(task ? { task: cloneImageTask(task) } : {}), changed }
  }

  async deleteTask(taskId: string): Promise<ImageTask | undefined> {
    let deleted: ImageTask | undefined
    await this.transactData((data) => {
      const task = findTask(data, taskId)
      if (!task) return data
      if (task.status === 'queued' || task.status === 'running') {
        throw new ImageTaskCoordinatorError('image_task_active')
      }
      deleted = cloneImageTask(task)
      return {
        ...data,
        imageTasks: data.imageTasks.filter((candidate) => candidate.id !== taskId),
      }
    })
    return deleted ? cloneImageTask(deleted) : undefined
  }

  async listProviderConfigurationTaskReferences(activeTaskIds: ReadonlySet<string>): Promise<readonly ProviderConfigurationTaskReference[]> {
    return (await this.readData()).imageTasks.map(task => ({
      taskId: task.id,
      providerProfileId: task.request.runtimeBinding?.providerProfileId ?? task.request.providerProfileId,
      providerConnectionId: task.request.runtimeBinding?.providerConnectionId,
      modelConfigId: task.request.runtimeBinding?.modelConfigId ?? task.request.modelConfigId,
      // A durably acknowledged async task still owns query/recovery even after a
      // network loss. An unacknowledged synchronous outcome is historical only.
      responsibility: activeTaskIds.has(task.id) || task.status === 'queued' || task.status === 'running' || (task.status === 'submission_unknown' && task.remoteTask !== undefined)
        ? 'active_execution' : task.status === 'submission_unknown' ? 'historical_unknown' : 'none',
    }))
  }

  async listTasks(): Promise<ImageTask[]> {
    return (await this.readData()).imageTasks.map(cloneImageTask)
  }

  async getTask(taskId: string): Promise<ImageTask | undefined> {
    const task = findTask(await this.readData(), taskId)
    return task ? cloneImageTask(task) : undefined
  }

  async isModelRemoved(task: ImageTask): Promise<boolean> {
    return isProviderModelTaskRemoved(await this.readData(), { ...task.request, ...task.request.runtimeBinding })
  }

  async profileConcurrency(profileId: string): Promise<number> {
    const concurrency = (await this.readData()).imageProviderProfiles.find(
      (profile) => profile.id === profileId,
    )?.concurrency
    return typeof concurrency === 'number' && Number.isSafeInteger(concurrency) && concurrency > 0 ? concurrency : 1
  }

  async transitionRunning(taskId: string, fingerprint: string): Promise<ImageTask | undefined> {
    let running: ImageTask | undefined
    await this.transactData((data) => {
      const latest = findTask(data, taskId)
      if (!latest || latest.status !== 'queued' || latest.request.configurationFingerprint !== fingerprint) {
        return data
      }
      running = markImageTaskRunning(latest)
      return this.upsertTaskAndUsage(data, running)
    })
    return running ? cloneImageTask(running) : undefined
  }

  async persistOutputs(running: ImageTask, images: readonly Image2GeneratedImage[]): Promise<ImageTask | undefined> {
    let outputContract: ImageOutputContract
    try {
      outputContract = freezeImageOutputContractForPersistence(running)
      const sentFormat = running.parameterEvidence?.sent?.outputFormat
      if (sentFormat === 'png' || sentFormat === 'jpeg' || sentFormat === 'webp') {
        outputContract = { ...outputContract, expectedFormat: sentFormat }
      }
    } catch (error) {
      if (error instanceof ImageOutputContractError) {
        return this.failMatchingTask(running.id, ['running'], {
          code: error.code,
          message: 'Image output contract is invalid.',
        })
      }
      throw error
    }
    const adapterId = running.request.runtimeBinding?.adapterId
    const layerDecomposition = adapterId === 'volcengine.ark-images' && running.request.advancedOptions?.layerDecomposition === true
    if (layerDecomposition && (images.length < 1 || images.length > 17 || images.some((image, index) => image.layer?.zIndex !== index))) return this.failMatchingTask(running.id, ['running'], { code: 'image_layer_set_invalid', message: 'The complete ordered layer set was not returned.' })
    const maximumCount = (adapterId === 'bailian.images' && running.request.advancedOptions?.sequential === true) ||
      (adapterId === 'volcengine.ark-images' && running.request.count > 1)
    const subjectCompletion = adapterId === 'kling.subject-completion'
    if (subjectCompletion && (images.length < 1 || images.length > 9)) return this.failMatchingTask(running.id, ['running'], { code: 'image_output_count_invalid', message: 'Subject completion returned an invalid set of views.' })
    const expectedOutputCount = layerDecomposition || subjectCompletion ? images.length : maximumCount ? Math.min(images.length, running.request.count) : running.request.count
    const artifacts: ImageArtifact[] = []
    const warnings: ImageTaskError[] = []
    const evidence = running.parameterEvidence
    if (evidence) evidence.stage = 'output'
    const seenOutputIndexes = new Set<number>()
    for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
      const latest = await this.getTask(running.id)
      if (!latest || latest.status !== 'running') return undefined
      const image = images[imageIndex]
      const outputIndex = image?.outputIndex ?? imageIndex
      if (seenOutputIndexes.has(outputIndex)) continue
      seenOutputIndexes.add(outputIndex)
      const output: NonNullable<ImageParameterEvidence['outputs']>[number] = {
        outputIndex,
        source: image?.b64Json ? 'base64' : image?.url ? 'url' : 'unknown',
        status: 'rejected',
      }
      evidence?.outputs.push(output)
      if (outputIndex >= (layerDecomposition ? 17 : subjectCompletion ? 9 : running.request.count)) {
        output.status = 'excess'
        warnings.push({
          outputIndex,
          code: 'image_output_excess',
          message: 'Provider returned more images than requested.',
        })
        continue
      }
      if (!image) {
        warnings.push(outputFailure(outputIndex))
        continue
      }
      try {
        const persisted = await this.artifactStore.persist(
          running.id,
          outputIndex,
          {
            ...(image.url !== undefined ? { url: image.url } : {}),
            ...(image.b64Json !== undefined ? { b64Json: image.b64Json } : {}),
            ...(image.revisedPrompt !== undefined ? { revisedPrompt: image.revisedPrompt } : {}),
            ...(image.layer ? { layer: image.layer } : {}),
          },
          layerDecomposition && image.layer && image.layer.zIndex > 0 ? { ...outputContract, expectedFormat: 'png' } : outputContract,
        )
        artifacts.push(persisted)
        warnings.push(...imageOutputWarnings(layerDecomposition && image.layer && image.layer.zIndex > 0 ? { ...outputContract, expectedFormat: 'png' } : outputContract, persisted, outputIndex))
        output.status = 'accepted'
        if (persisted.width !== undefined) output.width = persisted.width
        if (persisted.height !== undefined) output.height = persisted.height
        output.format = persisted.mimeType.replace('image/', '')
      } catch (error) {
        if (error instanceof ImageArtifactStoreError) {
          if (error.outputSize) {
            output.width = error.outputSize.actual.width
            output.height = error.outputSize.actual.height
          }
          if (error.decodedDimensions) {
            output.width = error.decodedDimensions.width
            output.height = error.decodedDimensions.height
          }
          if (error.decodedFormat) output.format = error.decodedFormat
        }
        warnings.push(outputFailure(outputIndex, error))
      }
    }
    for (let outputIndex = 0; outputIndex < expectedOutputCount; outputIndex += 1) {
      if (seenOutputIndexes.has(outputIndex)) continue
      warnings.push(missingOutputFailure(outputIndex))
      evidence?.outputs.push({ outputIndex, source: 'unknown', status: 'missing' })
    }

    if (evidence) {
      evidence.outputs.sort((left, right) => left.outputIndex - right.outputIndex)
      evidence.stage = artifacts.length > 0 ? 'completed' : 'output'
    }

    const base = layerDecomposition ? artifacts.find(artifact => artifact.layer?.zIndex === 0) : undefined
    if (layerDecomposition && (artifacts.length !== images.length || !base?.width || !base?.height || artifacts.some(artifact => { const box = artifact.layer?.boundingBox?.absolute; return box && (box[2] > base.width! || box[3] > base.height!) }))) return this.failMatchingTask(running.id, ['running'], { code: 'image_layer_set_invalid', message: 'All valid image layers must be saved together; no partial layer result was committed.' }, evidence)

    if (artifacts.length === 0) {
      return this.failMatchingTask(
        running.id,
        ['running'],
        {
          code: 'image_no_successful_outputs',
          message: coordinatorMessages.image_no_successful_outputs,
        },
        evidence,
      )
    }
    const succeeded = markImageTaskSucceeded(
      { ...running, ...(evidence ? { parameterEvidence: sanitizeImageParameterEvidence(evidence)! } : {}) },
      {
        artifactIds: artifacts.map((artifact) => artifact.id),
        outputCount: artifacts.length,
        failedOutputCount: Math.max(0, expectedOutputCount - artifacts.length),
        ...(warnings.length > 0 ? { warnings: warnings.map(sanitizeImageTaskError) } : {}),
        outputContractVersion: IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
      },
    )
    let committed: ImageTask | undefined
    await this.transactData((data) => {
      const latest = findTask(data, running.id)
      if (!latest || latest.status !== 'running') return data
      committed = succeeded
      const committedData = commitImageTaskArtifacts(data, succeeded, artifacts)
      return {
        ...committedData,
        usageRecords: upsertUsageForImageTask(
          committedData.usageRecords,
          succeeded,
          committedData.imageProviderProfiles,
        ),
      }
    })
    return committed ? cloneImageTask(committed) : undefined
  }

  async failMatchingTask(
    taskId: string,
    expectedStatuses: readonly ImageTaskStatus[],
    error: ImageTaskError,
    evidence?: ImageParameterEvidence,
  ): Promise<ImageTask | undefined> {
    let failed: ImageTask | undefined
    await this.transactData((data) => {
      const latest = findTask(data, taskId)
      if (!latest || !expectedStatuses.includes(latest.status)) return data
      failed = markImageTaskFailed(
        { ...latest, ...(evidence ? { parameterEvidence: sanitizeImageParameterEvidence(evidence)! } : {}) },
        sanitizeImageTaskError(error),
      )
      return this.upsertTaskAndUsage(data, failed)
    })
    return failed ? cloneImageTask(failed) : undefined
  }

  async markSubmissionUnknown(
    taskId: string,
    error: ImageTaskError,
    evidence?: ImageParameterEvidence,
  ): Promise<ImageTask | undefined> {
    let unknown: ImageTask | undefined
    await this.transactData((data) => {
      const latest = findTask(data, taskId)
      if (!latest || latest.status !== 'running') return data
      unknown = markImageTaskSubmissionUnknown(
        { ...latest, ...(evidence ? { parameterEvidence: sanitizeImageParameterEvidence(evidence)! } : {}) },
        sanitizeImageTaskError(error),
      )
      return this.upsertTaskAndUsage(data, unknown)
    })
    return unknown ? cloneImageTask(unknown) : undefined
  }

  async recordRemoteTask(taskId: string, remote: NonNullable<ImageTask['remoteTask']>): Promise<ImageTask> {
    let saved: ImageTask | undefined
    const remoteTask = sanitizeImageRemoteTask(remote)!
    await this.transactData(data => {
      const task = findTask(data, taskId)
      if (!task || task.status !== 'running') throw new ImageTaskCoordinatorError('image_task_active')
      if (task.remoteTask && (task.remoteTask.providerTaskId !== remoteTask.providerTaskId || task.remoteTask.operation !== remoteTask.operation)) throw new ImageTaskCoordinatorError('image_task_id_collision')
      saved = { ...task, remoteTask, updatedAt: new Date().toISOString() }
      return this.upsertTaskAndUsage(data, saved)
    })
    if (!saved) throw new ImageTaskCoordinatorError('image_task_storage_failed')
    return cloneImageTask(saved)
  }

  async recoverTasks(): Promise<ImageTaskRecoveryResult> {
    const interrupted: ImageTask[] = []
    const data = await this.transactData((input) => {
      const current = stopRemovedModelLegacyTasks(input)
      let next = current
      for (const task of current.imageTasks) {
        // A legacy Chat row is a recovery record. Startup must not turn it into
        // a new queue item or change its last known acceptance state.
        if (task.request.origin.kind === 'chat') continue
        if (['queued', 'running', 'submission_unknown'].includes(task.status) && (
          task.request.runtimeBinding?.adapterId.startsWith('moyu.') ||
          current.providerConfigurationV5?.retiredModelBindings.some(binding => binding.modelConfigId === task.request.modelConfigId && binding.retiredProtocol.startsWith('moyu.'))
        )) {
          const failed = markImageTaskFailed(task, { code: 'model_protocol_retired', message: '该服务已停用，请重新选择模型。' })
          interrupted.push(failed)
          next = this.upsertTaskAndUsage(next, failed)
          continue
        }
        if (task.remoteTask && (task.status === 'running' || task.status === 'submission_unknown')) {
          // Only a durably acknowledged task may be queried after restart. Never re-submit.
          const { error: _error, finishedAt: _finishedAt, ...known } = task
          next = this.upsertTaskAndUsage(next, { ...known, status: 'queued', updatedAt: new Date().toISOString() })
          continue
        }
        if (task.status !== 'running') continue
        const failed = markImageTaskFailed(task, {
          code: 'interrupted_ambiguous',
          message: coordinatorMessages.interrupted_ambiguous,
        })
        interrupted.push(failed)
        next = this.upsertTaskAndUsage(next, failed)
      }
      return next
    })
    return {
      interrupted: interrupted.map(cloneImageTask),
      queued: data.imageTasks.filter((task) => task.request.origin.kind === 'workflow' && task.status === 'queued').map(cloneImageTask),
    }
  }

  private async readData(): Promise<VideoToolData> {
    try {
      return await this.dataStore.read()
    } catch (error) {
      if (error instanceof ImageTaskCoordinatorError) throw error
      throw new ImageTaskCoordinatorError('image_task_storage_failed')
    }
  }

  private upsertTaskAndUsage(data: VideoToolData, task: ImageTask): VideoToolData {
    const withTask = upsertImageTask(data, task)
    return {
      ...withTask,
      usageRecords: upsertUsageForImageTask(withTask.usageRecords, task, withTask.imageProviderProfiles),
    }
  }

  private async transactData(
    mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>,
  ): Promise<VideoToolData> {
    try {
      return await this.dataStore.transact(mutator)
    } catch (error) {
      if (error instanceof ImageTaskCoordinatorError) throw error
      throw new ImageTaskCoordinatorError('image_task_storage_failed')
    }
  }
}
