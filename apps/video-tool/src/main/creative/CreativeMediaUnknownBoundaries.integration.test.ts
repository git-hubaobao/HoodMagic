import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createWorkspaceItem } from '@hoodmagic/storage'
import { expect, it } from 'vitest'
import type { NativeMcpClientBinding } from '../../shared/nativeTools/mcp'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

const output = resolve('../../output/project-canvas/retirement-media-unknown')
const details = (error: unknown) => error instanceof Error ? { name: error.name, message: error.message, code: (error as { code?: string }).code } : error

it.each(['submit', 'cancel'] as const)('retains the exact native Chat video identity when the provider accepted %s but its acknowledgement is lost', async fault => {
  const f = await createNativeTextVideoAudioChainFixture()
  let harness = f.harness
  const binding: NativeMcpClientBinding = { ...f.created, clientId: `unknown-media-client-${fault}`, revision: 1 }
  const invoke = (operationId: string, name: string, args: unknown) => harness.executeExternalTool(binding, { operationId, name, args })
  let observedError: unknown, failure: unknown
  try {
    await f.projects.commit(`grant-${fault}`, {}, [{ kind: 'operation', id: binding.clientId, projectId: binding.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', projectId: binding.projectId, sessionId: binding.sessionId, revoked: false } }], null)
    const chat = { workspaceItemId: 'legacy-' + fault }
    await f.f.data.transact(data => createWorkspaceItem(data, { kind: 'chat', title: 'Legacy fixture' }, { id: chat.workspaceItemId, createdAt: new Date().toISOString() }).data)
    const prompt = '保持排队供取消：保留原始操作身份。'
    const generateArgs = { workspaceItemId: chat.workspaceItemId, request: { modelConfigId: f.videoModel.id, prompt } }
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
    // The isolated historical writer and transport simulate pre-retirement loss.
    // The live Harness can inspect this receipt, but can no longer dispatch it.
    const taskId = 'retired-task-' + fault
    try {
      await f.videoCoordinator.createTask({ provider: 'volcengine', model: 'doubao-seedance-2-0-260128',
        modelConfigId: f.videoModel.id, prompt, mode: 'text_only', content: [{ type: 'text', text: prompt }],
        resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false },
        { kind: 'quick_generate', conversationId: chat.workspaceItemId }, { taskId })
      if (fault === 'cancel') await f.videoCoordinator.cancelTask(taskId)
    } catch (error) { observedError = error }
    const scope = { ...f.created, operationId: originalOperationId }
    const tool = fault === 'submit' ? 'chat_video_generate' : 'chat_video_cancel'
    await f.projects.commit('legacy-receipt-' + fault, {}, [{ kind: 'operation', id: originalOperationId, projectId: binding.projectId, expectedRevision: 0,
      value: { tool, phase: 'reconciliation_required', scope, receipt: { operationId: originalOperationId, taskId } } }], null)
    await harness.gates.recordUnknown({ scope, tool, reason: fault === 'submit' ? 'response_lost' : 'cancel_outcome_unknown' })
    expect(observedError).toBeInstanceOf(Error)
    expect(acceptedLostAcks).toBe(1)
    const originalOperation = await f.harness.inspectExternalOperation(binding, originalOperationId)
    const originalTask = (await f.f.data.readStrict()).tasks.find(task => task.id === taskId)!
    const originalGates = await f.harness.gates.list(binding.projectId)
    expect(originalGates).toHaveLength(1)
    expect(originalTask).toMatchObject({ id: taskId, status: 'unknown', error: { code: fault === 'submit' ? 'video_task_submission_unknown' : 'video_task_cancellation_unknown' } })
    expect(originalTask.completedAt).toBeUndefined()
    expect(originalOperation).toMatchObject({ state: 'reconciliation_required', receipt: { operationId: originalOperationId, taskId } })
    expect(originalTask.modelConfigId).toBe(f.videoModel.id)
    const assertBlocked = async (prefix: string) => {
      for (const operationId of [originalOperationId, prefix + '-replacement']) {
        await expect(invoke(operationId, tool, generateArgs)).rejects.toMatchObject({ code: 'native_tool_unsupported' })
      }
      await expect(invoke(prefix + '-canvas-write', 'project_create_task', { kind: 'canvas', title: 'Blocked write' }))
        .rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    }
    await assertBlocked('before-' + fault)
    const cold = await new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')).readStrict()
    expect(cold.tasks.find(task => task.id === taskId)).toEqual(originalTask)
    await harness.close()
    harness = new CreativeHarnessService(f.harness.d)
    expect(await harness.inspectExternalOperation(binding, originalOperationId)).toEqual(originalOperation)
    expect(await harness.gates.list(binding.projectId)).toEqual(originalGates)
    await assertBlocked('after-' + fault)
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
    await writeFile(join(output, `${fault}-proof.json`), JSON.stringify({ status: 'Passed', fault, boundary: 'Historical writer fixture using local Ark transport and synthetic legacy gate/receipt. Current Harness rejects replay, preserves receipt reads and blocks new Canvas writes. Mock fetch returns deterministic local HTTP responses and drops an acknowledgement after recording actual acceptance. Cold native JSON read is verified; full Main process restart and real supplier remain Unrun.', profile: f.f.root, binding, taskId, originalOperationId, observedError: details(observedError), originalOperation, originalTask, originalGates, reconciled, requests: f.videoRequests, acceptedLostAcks, realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2))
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
