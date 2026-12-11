import { describe, expect, it } from 'vitest'

import {
  type CreateImageTaskRequest,
  createImageTask,
  IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
  type ImageTaskError,
  type ImageTaskOrigin,
  type ImageTaskResult,
  type ImageTaskRuntimeBindingSnapshot,
  markImageTaskCancelled,
  markImageTaskFailed,
  markImageTaskRunning,
  markImageTaskSucceeded,
  type ResolvedImageProviderRequest,
} from './imageTask'

const chatOrigin: ImageTaskOrigin = {
  kind: 'chat',
  workspaceItemId: 'conversation-1',
}

const generationRequest: CreateImageTaskRequest = {
  providerProfileId: 'provider-1',
  modelConfigId: 'model-config-1',
  prompt: 'A quiet mountain lake',
  size: '3840x2160',
  quality: 'high',
  outputFormat: 'png',
  count: 2,
  origin: chatOrigin,
}

const runtimeBinding: ImageTaskRuntimeBindingSnapshot = {
  providerProfileId: 'provider-1',
  modelConfigId: 'model-config-1',
  providerConnectionId: 'connection-1',
  adapterId: 'openai.images',
  contractVersion: 1,
  upstreamModel: 'vendor/custom-image-v7',
  capabilityFingerprint: 'a'.repeat(64),
}

const resolvedGenerationRequest: ResolvedImageProviderRequest = {
  providerProfileId: generationRequest.providerProfileId,
  modelConfigId: generationRequest.modelConfigId,
  prompt: generationRequest.prompt,
  size: generationRequest.size,
  quality: generationRequest.quality,
  outputFormat: generationRequest.outputFormat,
  count: generationRequest.count,
  origin: generationRequest.origin,
  upstreamModel: 'vendor/custom-image-v7',
  configurationFingerprint: 'sha256:provider-1:model-config-1:version-4',
  runtimeBinding,
}

const createTask = (request: ResolvedImageProviderRequest, taskId = 'trusted-task-1') =>
  createImageTask(request, { taskId })

describe('image task creation', () => {
  it('creates a queued generation task with an opaque upstream model', () => {
    const task = createTask(resolvedGenerationRequest)

    expect(task.type).toBe('image_generation')
    expect(task.status).toBe('queued')
    expect(task.request).toEqual({
      ...generationRequest,
      runtimeBinding: resolvedGenerationRequest.runtimeBinding,
      upstreamModelSnapshot: 'vendor/custom-image-v7',
      configurationFingerprint: 'sha256:provider-1:model-config-1:version-4',
    })
    expect(task.request.upstreamModelSnapshot).toBe('vendor/custom-image-v7')
    expect(task.request).not.toHaveProperty('upstreamModel')
    expect(task.id).toBe('trusted-task-1')
    expect(task.createdAt).toBeTruthy()
  })

  it('preserves Chat and Workflow origins in safe task snapshots', () => {
    const workflowOrigin: ImageTaskOrigin = {
      kind: 'workflow',
      workflowId: 'workflow-1',
      nodeId: 'node-image-1',
      runId: 'run-1',
    }

    expect(createTask(resolvedGenerationRequest).request.origin).toEqual(chatOrigin)
    expect(createTask({ ...resolvedGenerationRequest, origin: workflowOrigin }).request.origin).toEqual(workflowOrigin)
  })

  it('uses one supplied non-empty trusted task identity exactly', () => {
    expect(createTask(resolvedGenerationRequest, 'main-authored-task-id').id).toBe('main-authored-task-id')
    expect(() => createImageTask(resolvedGenerationRequest, { taskId: '' })).toThrow(TypeError)
    expect(() => createImageTask(resolvedGenerationRequest, { taskId: '   ' })).toThrow(TypeError)
  })

  it('serializes without apiKey or full binary reference content', () => {
    const unsafeRequest = {
      ...resolvedGenerationRequest,
      apiKey: 'secret-api-key',
      referenceImages: [
        {
          name: 'reference.png',
          source: 'staged_file',
          referenceId: 'staged-reference-1',
          mimeType: 'image/png',
          size: 128,
          width: 1024,
          height: 1024,
          expiresAt: '2026-07-17T00:30:00.000Z',
          dataUrl: 'data:image/png;base64,secret-image-data',
          bytes: new Uint8Array([1, 2, 3]),
        },
      ],
      mask: {
        name: 'mask.png',
        source: 'staged_file',
        referenceId: 'staged-mask-1',
        mimeType: 'image/png',
        size: 64,
        width: 1024,
        height: 1024,
        expiresAt: '2026-07-17T00:30:00.000Z',
        dataUrl: 'data:image/png;base64,secret-mask-data',
        bytes: new Uint8Array([4, 5, 6]),
      },
    } as unknown as ResolvedImageProviderRequest & { apiKey: string }

    const task = createTask(unsafeRequest)
    const serialized = JSON.stringify(task)

    expect(task.type).toBe('image_edit')
    expect(task.request).toMatchObject({
      providerProfileId: 'provider-1',
      modelConfigId: 'model-config-1',
      upstreamModelSnapshot: 'vendor/custom-image-v7',
      configurationFingerprint: 'sha256:provider-1:model-config-1:version-4',
      editMode: 'masked_edit',
      referenceImageCount: 1,
      referenceImageNames: ['reference.png'],
      referenceImageTotalBytes: 128,
      referenceImages: [
        {
          name: 'reference.png',
          source: 'staged_file',
          referenceId: 'staged-reference-1',
          mimeType: 'image/png',
          size: 128,
          width: 1024,
          height: 1024,
        },
      ],
      mask: {
        name: 'mask.png',
        source: 'staged_file',
        referenceId: 'staged-mask-1',
        mimeType: 'image/png',
        size: 64,
        width: 1024,
        height: 1024,
      },
    })
    expect(serialized).not.toContain('apiKey')
    expect(serialized).not.toContain('secret-api-key')
    expect(serialized).not.toContain('secret-image-data')
    expect(serialized).not.toContain('secret-mask-data')
    expect(serialized).not.toContain('"0":1')
    expect(serialized).not.toContain('expiresAt')
    expect(serialized).not.toContain('filePath')
  })

  it('persists only the V5 execution identity and rejects a binding that contains transport data', () => {
    const task = createTask(resolvedGenerationRequest)
    expect(task.request.runtimeBinding).toEqual(resolvedGenerationRequest.runtimeBinding)
    expect(JSON.stringify(task)).not.toContain('credentialBindingId')
    expect(JSON.stringify(task)).not.toContain('baseUrl')
    expect(JSON.stringify(task)).not.toContain('authorization')

    expect(() =>
      createTask({
        ...resolvedGenerationRequest,
        runtimeBinding: {
          ...runtimeBinding,
          credentialBindingId: 'credential-binding-secret',
        } as unknown as ImageTaskRuntimeBindingSnapshot,
      }),
    ).toThrow(TypeError)
  })

  it.each(['minimax.images', 'volcengine.ark-images'] as const)(
    'persists the exact reviewed image adapter identity %s without transport data',
    (adapterId) => {
      const task = createTask({
        ...resolvedGenerationRequest,
        runtimeBinding: { ...runtimeBinding, adapterId },
      })

      expect(task.request.runtimeBinding?.adapterId).toBe(adapterId)
      expect(JSON.stringify(task)).not.toContain('apiKey')
      expect(JSON.stringify(task)).not.toContain('baseUrl')
    },
  )

  it('summarizes reference generation without adding a mask', () => {
    const task = createTask({
      ...resolvedGenerationRequest,
      referenceImages: [
        {
          name: 'reference.webp',
          source: 'artifact',
          referenceId: 'artifact-reference-1',
          mimeType: 'image/webp',
          size: 256,
          dataUrl: 'data:image/webp;base64,secret-reference-data',
        },
      ],
    })

    expect(task.type).toBe('image_edit')
    expect(task.request).toMatchObject({
      editMode: 'reference',
      referenceImageCount: 1,
      referenceImageNames: ['reference.webp'],
      referenceImageTotalBytes: 256,
    })
    expect('mask' in task.request).toBe(false)
    expect(JSON.stringify(task)).not.toContain('secret-reference-data')
  })

  it('persists the Main-resolved configuration fingerprint', () => {
    const task = createTask(resolvedGenerationRequest)

    expect(task.request.configurationFingerprint).toBe('sha256:provider-1:model-config-1:version-4')
    expect(JSON.parse(JSON.stringify(task)).request.configurationFingerprint).toBe(
      'sha256:provider-1:model-config-1:version-4',
    )
  })
})

describe('image task lifecycle', () => {
  it('marks a task running without mutating the original', () => {
    const task = createTask(resolvedGenerationRequest)
    const runningTask = markImageTaskRunning(task)

    expect(runningTask.status).toBe('running')
    expect(runningTask.startedAt).toBeTruthy()
    expect(task.status).toBe('queued')
    expect(task.startedAt).toBeUndefined()
  })

  it('marks a task succeeded without mutating the original', () => {
    const task = createTask(resolvedGenerationRequest)
    const result = { artifactIds: ['artifact-1', 'artifact-2'] }
    const succeededTask = markImageTaskSucceeded(task, result)

    expect(succeededTask.status).toBe('succeeded')
    expect(succeededTask.result).toEqual(result)
    expect(succeededTask.finishedAt).toBeTruthy()
    expect(task.status).toBe('queued')
    expect(task.result).toBeUndefined()
  })

  it('retains only the supported output-contract result marker', () => {
    const task = createTask(resolvedGenerationRequest)
    const marked = markImageTaskSucceeded(task, {
      artifactIds: ['artifact-1'],
      outputContractVersion: IMAGE_TASK_OUTPUT_CONTRACT_VERSION,
    })
    const invalid = markImageTaskSucceeded(task, {
      artifactIds: ['artifact-1'],
      outputContractVersion: 2,
      providerUrl: 'https://provider.example.test/private-output.png',
      filePath: 'C:\\private\\output.png',
      contentHash: 'f'.repeat(64),
    } as unknown as ImageTaskResult)

    expect(marked.result).toEqual({
      artifactIds: ['artifact-1'],
      outputContractVersion: 1,
    })
    expect(invalid.result).toEqual({ artifactIds: ['artifact-1'] })
    expect(JSON.stringify(marked.result)).not.toMatch(/https?:\/\/|filePath|contentHash/u)
  })

  it('marks a task failed without mutating the original', () => {
    const task = createTask(resolvedGenerationRequest)
    const error = {
      code: 'image_upstream_error',
      message: 'The requested size is not supported.',
      status: 400,
    }
    const failedTask = markImageTaskFailed(task, error)

    expect(failedTask.status).toBe('failed')
    expect(failedTask.error).toEqual(error)
    expect(failedTask.finishedAt).toBeTruthy()
    expect(task.status).toBe('queued')
    expect(task.error).toBeUndefined()
  })

  it('whitelists persisted error request summaries even when runtime input is malicious', () => {
    const task = createTask(resolvedGenerationRequest)
    const maliciousError = {
      code: 'image_upstream_error',
      message: 'Provider rejected the request.',
      status: 400,
      endpoint: 'https://images.example/v1/images/generations',
      apiKey: 'top-level-secret',
      requestSummary: {
        mode: 'generation',
        model: 'vendor/custom-image-v7',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        responseFormat: 'url',
        n: 1,
        referenceImageNames: ['reference.png'],
        authorization: 'Bearer secret-token',
        apiKey: 'nested-secret',
        raw: { prompt: 'secret prompt' },
        referenceBytes: [1, 2, 3],
      },
    } as unknown as ImageTaskError

    const failedTask = markImageTaskFailed(task, maliciousError)
    const serialized = JSON.stringify(failedTask.error)

    expect(failedTask.error).toEqual({
      code: 'image_upstream_error',
      message: 'Provider rejected the request.',
      status: 400,
      requestSummary: {
        mode: 'generation',
        model: 'vendor/custom-image-v7',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        responseFormat: 'url',
        n: 1,
        referenceImageNames: ['reference.png'],
      },
    })
    expect(serialized).not.toContain('secret')
    expect(serialized).not.toContain('authorization')
    expect(serialized).not.toContain('apiKey')
    expect(serialized).not.toContain('raw')
    expect(serialized).not.toContain('referenceBytes')
    expect(serialized).not.toContain('https://images.example')
  })

  it('persists only complete bounded output-size facts for output mismatch failures', () => {
    const task = createTask(resolvedGenerationRequest)
    const failedTask = markImageTaskFailed(task, {
      code: 'image_output_size_mismatch',
      message: 'The generated image dimensions did not match the requested output.',
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
      rawResponse: 'https://provider.example/private-output.png?signature=SECRET',
      localPath: 'C:\\private\\output.png',
      contentHash: 'f'.repeat(64),
    } as unknown as ImageTaskError)

    expect(failedTask.error).toMatchObject({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    })
    expect(JSON.stringify(failedTask.error)).not.toContain('SECRET')
    expect(JSON.stringify(failedTask.error)).not.toContain('C:\\private')
    expect(JSON.stringify(failedTask.error)).not.toContain('f'.repeat(64))

    expect(
      markImageTaskFailed(task, {
        message: 'Unsafe output size.',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 0,
          actualHeight: 1024,
        },
      } as ImageTaskError),
    ).not.toHaveProperty('error.outputSize')

    expect(
      markImageTaskFailed(task, {
        code: 'image_output_size_mismatch',
        message: 'Unbounded output size.',
        outputSize: {
          expectedWidth: Number.MAX_SAFE_INTEGER,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      } as ImageTaskError),
    ).not.toHaveProperty('error.outputSize')

    expect(
      markImageTaskFailed(task, {
        code: 'image_provider_request_failed',
        message: 'A normal provider failure.',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      } as ImageTaskError),
    ).not.toHaveProperty('error.outputSize')

    expect(
      markImageTaskFailed(task, {
        code: 'image_output_size_mismatch',
        message: 'Unsafe nested output size.',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
          rawResponse: 'https://provider.example/private.png?signature=SECRET',
        } as unknown as NonNullable<ImageTaskError['outputSize']>,
      }),
    ).not.toHaveProperty('error.outputSize')
  })

  it('uses the project spelling when a task is cancelled', () => {
    const task = createTask(resolvedGenerationRequest)
    const cancelledTask = markImageTaskCancelled(task)

    expect(cancelledTask.status).toBe('cancelled')
    expect(cancelledTask.finishedAt).toBeTruthy()
    expect(task.status).toBe('queued')
  })
})
