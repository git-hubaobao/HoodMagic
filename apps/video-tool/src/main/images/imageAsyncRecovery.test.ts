import { createImageTask, type CreateImageTaskRequest, type ImageTask } from '@hoodmagic/image-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { expect, it, vi } from 'vitest'
import { ImageTaskCoordinator } from './imageTaskCoordinator'
import type { PreparedImageProviderRequest } from './imageProviderService'
import type { ImageProviderExecutionOptions } from './imageProviderService.types'
import { ImageProviderServiceError } from './imageProviderService.errors'
const request: CreateImageTaskRequest = { providerProfileId: 'p', modelConfigId: 'm', prompt: 'Tree', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, advancedOptions: { watermark: false }, origin: { kind: 'chat', workspaceItemId: 'w' } }
const resolved = ({ referenceImages: _references, mask: _mask, ...value }: CreateImageTaskRequest) => ({ ...value, upstreamModel: 'kling-v3', configurationFingerprint: 'account-one' })
const workflowRequest: CreateImageTaskRequest = {
  ...request,
  origin: { kind: 'workflow', workflowId: 'workflow', nodeId: 'image', runId: 'run' },
}
const task = (input = workflowRequest): ImageTask => createImageTask(resolved(input), { taskId: 'local' })
const result = { images: [{ url: 'https://image.example/result.png' }], request: { model: 'kling-v3', size: '1024x1024', n: 1 } }
const setup = (tasks: ImageTask[] = []) => {
  let data = { ...createDefaultVideoToolData(), imageTasks: tasks }
  const dataStore = { read: async () => structuredClone(data), transact: async (f: (value: typeof data) => typeof data | Promise<typeof data>) => { data = await f(structuredClone(data)); return structuredClone(data) } }
  const prepare = vi.fn(async (value: CreateImageTaskRequest, context: { taskId: string }): Promise<PreparedImageProviderRequest> => ({
    task: createImageTask(resolved(value), { taskId: context.taskId }), resolvedRequest: resolved(value),
    execution: { adapterId: 'kling.images', baseUrl: 'https://api-beijing.klingai.com', credentialId: 'credential', timeoutMs: 1000, sendOutputFormat: false, sendResponseFormat: false },
  }))
  const execute = vi.fn(async (_prepared: PreparedImageProviderRequest, _options: ImageProviderExecutionOptions = {}) => result)
  const coordinator = new ImageTaskCoordinator({ dataStore, providerService: { prepare, execute }, stagingService: { acquire: async () => [], releaseTask: async () => {} },
    artifactStore: { persist: async () => ({ id: 'a', taskId: 'local', outputId: 'o', outputIndex: 0, filePath: 'local.png', fileUrl: 'file:///local.png', mimeType: 'image/png', width: 1024, height: 1024, sizeBytes: 10, source: 'provider_url', contentHash: 'hash', contentIdentity: 'sha256:hash', promotions: [], createdAt: new Date().toISOString() }) },
    eventBus: { emit: () => {} }, createTaskId: () => 'local' })
  return { coordinator, dataStore, prepare, execute }
}
const terminal = async (s: ReturnType<typeof setup>) => {
  for (let i = 0; i < 150; i++) { const current = (await s.coordinator.list())[0]; if (current && ['succeeded','failed','submission_unknown'].includes(current.status)) return current; await new Promise(r => setTimeout(r, 0)) }
  throw new Error('Task did not settle')
}
it.each(['running', 'submission_unknown'] as const)('keeps an acknowledged legacy Chat %s image offline', async status => {
  const remoteTask = { providerTaskId: 'remote-one', operation: 'kling-image-generation' }
  const legacy = { ...task(request), status, remoteTask }
  const s = setup([legacy])
  await s.coordinator.recover()
  expect((await s.dataStore.read()).imageTasks).toEqual([legacy])
  expect(s.prepare).not.toHaveBeenCalled()
  expect(s.execute).not.toHaveBeenCalled()
  await s.coordinator.dispose()
})
it.each(['running','submission_unknown'] as const)('recovers acknowledged %s workflow image by its exact remote identity', async status => {
  const remoteTask = { providerTaskId: 'remote-one', operation: 'kling-image-generation' }
  const s = setup([{ ...task(), status, remoteTask }])
  await s.coordinator.recover()
  expect((await terminal(s)).status).toBe('succeeded')
  expect(s.execute).toHaveBeenCalledTimes(1)
  expect(s.execute.mock.calls[0]?.[1]?.resumeTask).toEqual(remoteTask)
  expect(s.prepare.mock.calls[0]?.[0].advancedOptions).toEqual({ watermark: false })
  await s.coordinator.dispose()
})
it('awaits durable acceptance before polling and retains identity after network loss', async () => {
  const s = setup()
  s.execute.mockImplementation(async (_prepared, options) => {
    await options?.onSubmitted?.({ providerTaskId: 'remote-two', operation: 'kling-image-generation' })
    expect((await s.dataStore.read()).imageTasks[0]?.remoteTask?.providerTaskId).toBe('remote-two')
    throw new ImageProviderServiceError({ code: 'image2_transport_error', message: 'network failed after acceptance' })
  })
  await s.coordinator.create(request)
  const ended = await terminal(s)
  expect(ended.status).toBe('submission_unknown')
  expect(ended.remoteTask?.providerTaskId).toBe('remote-two')
  await s.coordinator.dispose()
})
it('never re-submits a running task whose acceptance was not durably acknowledged', async () => {
  const s = setup([{ ...task(), status: 'running' }])
  await s.coordinator.recover()
  expect(await terminal(s)).toMatchObject({ status: 'failed', error: { code: 'interrupted_ambiguous' } })
  expect(s.prepare).not.toHaveBeenCalled()
  expect(s.execute).not.toHaveBeenCalled()
  await s.coordinator.dispose()
})

it.each(['queued', 'running', 'submission_unknown'] as const)('retires old Moyu %s tasks before prepare, polling or fallback', async status => {
  const old = task()
  const runtimeBinding = { providerProfileId: 'p', modelConfigId: 'm', providerConnectionId: 'c', adapterId: 'moyu.async-images' as const, contractVersion: 1 as const, upstreamModel: old.request.upstreamModelSnapshot, capabilityFingerprint: 'a'.repeat(64) }
  const s = setup([{ ...old, status, request: { ...old.request, runtimeBinding }, remoteTask: { providerTaskId: 'old-remote', operation: 'old-operation' } }])
  await s.coordinator.recover()
  expect(await terminal(s)).toMatchObject({ status: 'failed', error: { code: 'model_protocol_retired' } })
  expect(s.prepare).not.toHaveBeenCalled()
  expect(s.execute).not.toHaveBeenCalled()
  await s.coordinator.dispose()
})
