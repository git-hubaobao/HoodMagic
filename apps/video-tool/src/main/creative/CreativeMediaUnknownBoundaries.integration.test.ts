import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import type { NativeMcpClientBinding } from '../../shared/nativeTools/mcp'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
import type { NativeChatCanvasOutputTypes } from './tools/NativeChatCanvasOutputTypes'

const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/media-unknown-boundaries')
const details = (error: unknown) => error instanceof Error ? { name: error.name, message: error.message, code: (error as { code?: string }).code } : error

it.each(['submit', 'cancel'] as const)('retains the exact native Chat video identity when the provider accepted %s but its acknowledgement is lost', async fault => {
  const f = await createNativeTextVideoAudioChainFixture()
  let harness = f.harness
  const binding: NativeMcpClientBinding = { ...f.created, clientId: `unknown-media-client-${fault}`, revision: 1 }
  const invoke = (operationId: string, name: string, args: unknown) => harness.executeExternalTool(binding, { operationId, name, args })
  let observedError: unknown, failure: unknown
  try {
    await f.projects.commit(`grant-${fault}`, {}, [{ kind: 'operation', id: binding.clientId, projectId: binding.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', projectId: binding.projectId, sessionId: binding.sessionId, revoked: false } }], null)
    const chat = (await invoke(`${fault}-create-chat`, 'project_create_task', { kind: 'chat', title: `Unknown ${fault} native Chat` })).result as NativeChatCanvasOutputTypes['project_create_task']
    const generateArgs = { workspaceItemId: chat.workspaceItemId, request: { prompt: '保持排队供取消：保留原始操作身份。' } }
    const transport = f.providerFetch.getMockImplementation()!
    let acceptedLostAcks = 0
    f.providerFetch.mockImplementation(async (url, init) => {
      const response = await transport(url, init)
      if (new URL(String(url)).pathname.startsWith('/api/v3/contents/generations/tasks') && init?.method === (fault === 'submit' ? 'POST' : 'DELETE')) {
        acceptedLostAcks++
        throw new TypeError('Local fixture socket closed after upstream acceptance.')
      }
      return response
    })
    const originalOperationId = `${fault}-original-${fault === 'submit' ? 'generation' : 'cancellation'}`
    let taskId: string
    if (fault === 'submit') {
      try { await invoke(originalOperationId, 'chat_video_generate', generateArgs) } catch (error) { observedError = error }
      const tasks = (await f.f.data.readStrict()).tasks
      expect(tasks).toHaveLength(1)
      taskId = tasks[0]!.id
    } else {
      const accepted = (await invoke(`${fault}-original-generation`, 'chat_video_generate', generateArgs)).result as NativeChatCanvasOutputTypes['chat_video_generate']
      taskId = accepted.taskId
      try { await invoke(originalOperationId, 'chat_video_cancel', { workspaceItemId: chat.workspaceItemId, taskId }) } catch (error) { observedError = error }
    }
    expect(observedError).toBeInstanceOf(Error)
    expect(acceptedLostAcks).toBe(1)
    const originalOperation = await f.harness.inspectExternalOperation(binding, originalOperationId)
    const originalTask = (await f.f.data.readStrict()).tasks.find(task => task.id === taskId)!
    const originalGates = await f.harness.gates.list(binding.projectId)
    expect(originalGates).toHaveLength(1)
    expect(originalTask).toMatchObject({ id: taskId, status: 'unknown', error: { code: fault === 'submit' ? 'video_task_submission_unknown' : 'video_task_cancellation_unknown' } })
    expect(originalTask.completedAt).toBeUndefined()
    const exactRead = await invoke(`${fault}-read-original`, 'chat_video_read', { workspaceItemId: chat.workspaceItemId, taskId })
    expect(exactRead.phase).toBe('outcome_unknown')
    await expect(invoke(originalOperationId, fault === 'submit' ? 'chat_video_generate' : 'chat_video_cancel', fault === 'submit' ? generateArgs : { workspaceItemId: chat.workspaceItemId, taskId })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(invoke(`${fault}-replacement-generation`, 'chat_video_generate', generateArgs)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(invoke(`${fault}-replacement-cancel`, 'chat_video_cancel', { workspaceItemId: chat.workspaceItemId, taskId })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    const cold = await new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')).readStrict()
    expect(cold.tasks.find(task => task.id === taskId)).toEqual(originalTask)
    await harness.close()
    harness = new CreativeHarnessService(f.harness.d)
    expect(await harness.inspectExternalOperation(binding, originalOperationId)).toEqual(originalOperation)
    expect(await harness.gates.list(binding.projectId)).toEqual(originalGates)
    await expect(invoke(`${fault}-after-restart-replacement`, 'chat_video_generate', generateArgs)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    expect((await invoke(`${fault}-after-restart-read`, 'chat_video_read', { workspaceItemId: chat.workspaceItemId, taskId })).phase).toBe('outcome_unknown')
    // Reconciliation is a GET on the original confirmed provider task only.
    // A submit with no acknowledged provider ID cannot infer one from the fixture.
    let reconciled: unknown
    if (fault === 'cancel') {
      reconciled = await f.videoCoordinator.refreshTask(taskId)
      expect(reconciled).toMatchObject({ id: taskId, providerTaskId: originalTask.providerTaskId, status: 'cancelled' })
      expect((reconciled as { error?: unknown }).error).toBeUndefined()
    } else { reconciled = await f.videoCoordinator.refreshTask(taskId); expect(reconciled).toMatchObject({ id: taskId, status: 'unknown' }); expect(f.videoRequests.filter(request => request.method === 'GET')).toHaveLength(0) }
    expect(await f.harness.inspectExternalOperation(binding, originalOperationId)).toEqual(originalOperation)
    expect(await f.harness.gates.list(binding.projectId)).toEqual(originalGates)
    expect(f.videoRequests.filter(request => request.method === 'POST')).toHaveLength(1)
    expect(f.videoRequests.filter(request => request.method === 'DELETE')).toHaveLength(fault === 'cancel' ? 1 : 0)
    expect(acceptedLostAcks).toBe(1)
    await mkdir(output, { recursive: true })
    await writeFile(join(output, `${fault}-proof.json`), JSON.stringify({ status: 'Passed', fault, boundary: 'Production Main Harness/business/Ark adapter and durable native data. Only fetch returns deterministic local HTTP responses and drops an acknowledgement after recording actual acceptance. Cold native JSON read is verified; full Main process restart and real supplier remain Unrun.', profile: f.f.root, binding, taskId, originalOperationId, observedError: details(observedError), originalOperation, originalTask, exactRead, originalGates, reconciled, requests: f.videoRequests, acceptedLostAcks, realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2))
  } catch (error) { failure = error; throw error }
  finally {
    if (failure) {
      await mkdir(output, { recursive: true })
      await writeFile(join(output, `${fault}-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', failure: details(failure), observedError: details(observedError), profile: f.f.root, data: await f.f.data.readStrict(), operations: await f.projects.list('operation', binding.projectId), gates: await f.harness.gates.list(binding.projectId), requests: f.videoRequests }, null, 2))
    }
    if (harness !== f.harness) await harness.close()
    await f.close()
  }
}, 60000)
