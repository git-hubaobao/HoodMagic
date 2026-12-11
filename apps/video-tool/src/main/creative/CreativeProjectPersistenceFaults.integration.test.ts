import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { createVideoFolder, createWorkspaceItem, type VideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeProjectService } from './CreativeProjectService'

type TaskKind = 'canvas' | 'chat'
type Boundary = 'prepare_before' | 'prepare_after' | 'json_before' | 'json_after' | 'final_before' | 'final_after' | 'caller_ack_lost'
const boundaries: readonly Boundary[] = ['prepare_before', 'prepare_after', 'json_before', 'json_after', 'final_before', 'final_after', 'caller_ack_lost']
const evidence: Record<string, unknown>[] = [], repositories: SqliteGenerationRepository[] = []
afterEach(async () => { for (const repository of repositories.splice(0)) await repository.close() })
afterAll(async () => {
  const output = path.resolve('../../output/creative-harness'); await mkdir(output, { recursive: true })
  await writeFile(path.join(output, 'project-persistence-faults-proof.json'), JSON.stringify({ status: evidence.length === 16 ? 'Passed' : 'Failed', evidenceClass: 'Production CreativeProjectService + real SQLite + atomic workspace JSON + WorkflowRepository + native Chat text history. Caller selection is a deferred API caller fixture, not rendered UI or an OS process crash.', originalRequestRetryBeforeAdmission: 'Before prepare there is no durable intent; startup finds no task, and the caller explicitly retries the same request. After prepare startup can finish its saved intent.', paidRequests: 0, cases: evidence }, null, 2))
})
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done }); return { promise, resolve } }
async function setup() {
  const parent = path.resolve('../../tmp/creative-harness/project-persistence'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite'), dataPath = path.join(root, 'data.json')
  const repository = new SqliteGenerationRepository(databasePath); repositories.push(repository)
  const data = new VideoToolDataStore(dataPath); await data.read()
  const projects = new CreativeProjectService(repository, data)
  const one = await projects.createProject({ operationId: 'project-one', title: 'Original request project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const two = await projects.createProject({ operationId: 'project-two', title: 'Newly selected project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  await data.transact(current => {
    const grouped = createVideoFolder(current, 'Preserved legacy group'), canvas = createWorkspaceItem(grouped.data, { kind: 'canvas', title: 'Legacy Canvas', folderId: grouped.folder.id }, { id: 'legacy-canvas', createdAt: '2026-11-01T00:00:00.000Z' })
    return createWorkspaceItem(canvas.data, { kind: 'chat', title: 'Legacy Chat', folderId: grouped.folder.id }, { id: 'legacy-chat', createdAt: '2026-11-01T00:00:00.000Z' }).data
  })
  await projects.appendMessage(one.sessionId, { id: 'primary-history-one', role: 'user', text: 'Preserve this original brief.' }, 'history-one')
  await projects.appendMessage(one.sessionId, { id: 'primary-history-two', role: 'assistant', text: 'Preserve this saved answer.' }, 'history-two')
  await projects.commit('saved-document', {}, [{ kind: 'document', id: 'preserved-document', projectId: one.projectId, expectedRevision: 0, value: { title: 'Saved original', text: 'Do not overwrite this editable document.' } }], null)
  const workflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const legacyCanvas = await preserveContent(repository, data, workflows, 'legacy-canvas', 'canvas', 'legacy-canvas')
  const legacyChat = await preserveContent(repository, data, workflows, 'legacy-chat', 'chat', 'legacy-chat')
  const before = await data.read(), sessionHistory = (await projects.session(one.sessionId)).value.messages
  return { root, databasePath, dataPath, repository, data, projects, one, two, workflows, before, sessionHistory, legacyCanvas, legacyChat }
}
type ContentProof = { kind: TaskKind; workspaceItemId: string; workflow?: WorkflowDocument; messages?: unknown; versions?: unknown; draft?: unknown }
async function preserveContent(repository: SqliteGenerationRepository, data: VideoToolDataStore, workflows: WorkflowRepository, workspaceItemId: string, kind: TaskKind, label: string): Promise<ContentProof> {
  await data.transact(value => ({ ...value, workspaceItems: value.workspaceItems.map(item => item.id === workspaceItemId ? { ...item, title: `Human edited ${label}` } : item) }))
  if (kind === 'canvas') {
    const workflow = await workflows.getPrimaryWorkflow(workspaceItemId, (owner, createdAt) => ({ ...createCanvasPrimaryWorkflow(owner, createdAt), nodes: [{ id: `text-${label}`, type: 'text_generation', position: { x: 42, y: 71 }, data: { label: `Saved ${label}`, prompt: 'Keep the saved source.', documentText: `Human editable content ${label}`, generationPrompt: '', includeDocumentContext: true, providerId: '', model: '', temperature: 0.4, maxTokens: 1000 } }] }))
    return { kind, workspaceItemId, workflow }
  }
  const first = await repository.workbench({ type: 'chatTextWrite', input: { operationId: `text-one-${label}`, workspaceItemId, messageId: `message-${label}`, expectedRevision: 0, role: 'assistant', text: `Original historical text ${label}` } })
  await repository.workbench({ type: 'chatTextWrite', input: { operationId: `text-two-${label}`, workspaceItemId, messageId: first.id, expectedRevision: first.revision, role: 'assistant', text: `Human edited text ${label}` } })
  const draft = await repository.workbench({ type: 'chatTextSaveDraft', input: { operationId: `draft-${label}`, workspaceItemId, expectedRevision: 0, text: `Unsent draft ${label}`, modelConfigId: null } })
  return { kind, workspaceItemId, draft, messages: await repository.workbench({ type: 'chatTextMessages', input: { workspaceItemId } }), versions: await repository.workbench({ type: 'chatTextVersions', input: { workspaceItemId, messageId: first.id } }) }
}
async function assertContent(repository: SqliteGenerationRepository, workflows: WorkflowRepository, proof: ContentProof) {
  if (proof.kind === 'canvas') expect(await workflows.getWorkflow(proof.workflow!.id)).toEqual(proof.workflow)
  else {
    expect(await repository.workbench({ type: 'chatTextMessages', input: { workspaceItemId: proof.workspaceItemId } })).toEqual(proof.messages)
    expect(await repository.workbench({ type: 'chatTextVersions', input: { workspaceItemId: proof.workspaceItemId, messageId: `message-${proof.workspaceItemId === 'legacy-chat' ? 'legacy-chat' : 'new-target'}` } })).toEqual(proof.versions)
    expect(await repository.workbench({ type: 'chatTextDraft', input: { workspaceItemId: proof.workspaceItemId } })).toEqual(proof.draft)
  }
}
describe('P04 captured project ownership across delayed creation acknowledgment', () => {
  it.each(['canvas', 'chat'] as const)('keeps a delayed %s creation in its original request project while a new selected project creates independently', async kind => {
    const f = await setup(), entered = deferred(), release = deferred()
    const slow = new CreativeProjectService({ workbench: async (request: AnyWorkbenchStoreRequest) => {
      if (request.type === 'creativeCommit' && request.input.operationId === 'slow-task') { entered.resolve(); await release.promise }
      return f.repository.workbench(request as never)
    } } as WorkbenchStorePort, f.data)
    let selectedProjectId = f.one.projectId
    const capturedRequest = Object.freeze({ operationId: 'slow-task', projectId: selectedProjectId, kind, title: 'Original slow request' })
    const pending = slow.createTask(capturedRequest); await entered.promise
    selectedProjectId = f.two.projectId
    const second = await f.projects.createTask({ operationId: 'new-project-task', projectId: selectedProjectId, kind, title: 'New selected project request' }) as { workspaceItemId: string; taskId: string }
    expect((await f.projects.get('task', second.taskId))!.projectId).toBe(f.two.projectId)
    release.resolve(); const late = await pending as { workspaceItemId: string; taskId: string }
    expect(selectedProjectId).toBe(f.two.projectId); expect((await f.projects.get('task', late.taskId))!.projectId).toBe(f.one.projectId)
    expect((await f.projects.snapshot(f.one.projectId)).tasks.map(task => task.id)).toEqual([late.taskId])
    expect((await f.projects.snapshot(f.two.projectId)).tasks.map(task => task.id)).toEqual([second.taskId])
    expect(await f.projects.createTask(capturedRequest)).toEqual(late)
    await expect(f.projects.createTask({ ...capturedRequest, projectId: selectedProjectId })).rejects.toThrow('different input')
    expect((await f.projects.list('task')).filter(task => task.value.workspaceItemId === late.workspaceItemId)).toHaveLength(1)
    evidence.push({ id: 'P04', kind, status: 'Passed', originalProjectId: f.one.projectId, selectedProjectIdAtLateReceipt: selectedProjectId, originalTaskId: late.taskId, originalWorkspaceItemId: late.workspaceItemId, secondTaskId: second.taskId, delayedBoundary: 'workspace JSON durable, final ownership commit deliberately held', replayReceiptIdentical: true, mutableCallerSelectionDoesNotReparent: true, renderedUi: 'Unrun' })
  })
})
describe('P07 durable createTask saga fault boundaries', () => {
  for (const kind of ['canvas', 'chat'] as const) for (const boundary of boundaries) it(`${kind}: recovers ${boundary} without duplicate ownership or lost content/history`, async () => {
    const f = await setup(), operationId = `${kind}-${boundary}`, input = { operationId, projectId: f.one.projectId, kind, title: 'Interrupted creation' }
    let injected = false
    const fail = () => { injected = true; throw new Error(`injected-${boundary}`) }
    const store = { workbench: async (request: AnyWorkbenchStoreRequest) => {
      const phase = request.type === 'creativeCommit' ? request.input.operationId === `${operationId}:prepare` ? 'prepare' : request.input.operationId === operationId ? 'final' : undefined : undefined
      if (!injected && phase && boundary === `${phase}_before`) fail()
      const value = await f.repository.workbench(request as never)
      if (!injected && phase && boundary === `${phase}_after`) fail()
      return value
    } } as WorkbenchStorePort
    const data = { read: () => f.data.read(), transact: async (mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>) => {
      if (!injected && boundary === 'json_before') fail()
      const value = await f.data.transact(mutator)
      if (!injected && boundary === 'json_after') fail()
      return value
    } }
    const interrupted = new CreativeProjectService(store, data)
    await expect((async () => { const value = await interrupted.createTask(input); if (boundary === 'caller_ack_lost') fail(); return value })()).rejects.toThrow(`injected-${boundary}`)
    expect(injected).toBe(true)
    const originalPreparation = (await f.projects.list('task')).find(task => task.value.operationId === operationId), targetId = originalPreparation?.value.workspaceItemId as string | undefined
    const itemBefore = targetId && (await f.data.read()).workspaceItems.find(item => item.id === targetId)
    const targetContent = itemBefore ? await preserveContent(f.repository, f.data, f.workflows, itemBefore.id, kind, 'new-target') : undefined
    const targetItemBefore = itemBefore ? (await f.data.read()).workspaceItems.find(item => item.id === targetId) : undefined
    const finalBefore = await f.projects.replay(operationId, input), preparedBefore = await f.projects.replay(`${operationId}:prepare`, input)
    await f.repository.close()
    const reopened = new SqliteGenerationRepository(f.databasePath); repositories.push(reopened)
    const reopenedData = new VideoToolDataStore(f.dataPath), recovered = new CreativeProjectService(reopened, reopenedData), reopenedWorkflows = new WorkflowRepository({ dataDirectory: f.root, assertProjectExists: id => reopenedData.assertExistingWorkflowOwner(id) })
    await recovered.recoverPreparedTasks(); await recovered.recoverPreparedTasks()
    const automaticCount = (await recovered.list('task')).filter(task => task.value.operationId === operationId).length
    expect(automaticCount).toBe(boundary === 'prepare_before' ? 0 : 1)
    const receipt = await recovered.createTask(input) as { workspaceItemId: string; taskId: string }
    expect(await recovered.createTask(input)).toEqual(receipt)
    const all = await recovered.list('task'), owned = all.filter(task => task.value.workspaceItemId === receipt.workspaceItemId), currentData = await reopenedData.read()
    expect(owned).toHaveLength(1); expect(owned[0]).toMatchObject({ id: receipt.taskId, projectId: f.one.projectId, value: { phase: 'committed', operationId } })
    expect(currentData.workspaceItems.filter(item => item.id === receipt.workspaceItemId)).toHaveLength(1)
    expect((await recovered.snapshot(f.two.projectId)).tasks).toHaveLength(0)
    if (originalPreparation) { expect(receipt.taskId).toBe(originalPreparation.id); expect(receipt.workspaceItemId).toBe(targetId) }
    if (targetItemBefore) expect(currentData.workspaceItems.find(item => item.id === receipt.workspaceItemId)).toEqual(targetItemBefore)
    for (const legacy of f.before.workspaceItems) expect(currentData.workspaceItems.find(item => item.id === legacy.id)).toEqual(legacy)
    expect(currentData.folders).toEqual(f.before.folders)
    await assertContent(reopened, reopenedWorkflows, f.legacyCanvas); await assertContent(reopened, reopenedWorkflows, f.legacyChat)
    if (targetContent) await assertContent(reopened, reopenedWorkflows, targetContent)
    expect((await recovered.session(f.one.sessionId)).value.messages).toEqual(f.sessionHistory)
    expect((await recovered.get('document', 'preserved-document'))!.value.text).toBe('Do not overwrite this editable document.')
    expect((await recovered.snapshot(f.one.projectId)).events.filter(event => event.type === 'task_created' && (event.data as { taskId?: string }).taskId === receipt.taskId)).toHaveLength(1)
    await expect(recovered.createTask({ ...input, projectId: f.two.projectId })).rejects.toThrow('different input')
    evidence.push({ id: 'P07', kind, boundary, status: 'Passed', persistedPreparationBeforeRestart: !!preparedBefore, persistedFinalReceiptBeforeRestart: !!finalBefore, workspaceExistedBeforeRestart: !!itemBefore, recoveredAutomatically: boundary !== 'prepare_before', explicitOriginalRequestRetry: true, taskId: receipt.taskId, workspaceItemId: receipt.workspaceItemId, projectId: f.one.projectId, uniqueTaskAndOwnership: true, legacyGroupAndIdentityPreserved: true, canvasDocumentPreserved: true, nativeChatMessagesAndTwoVersionsPreserved: true, primarySessionHistoryPreserved: true, existingTargetContentPreserved: !!targetContent, taskCreatedEvents: 1, faultClass: 'Local injected persistence boundary exception followed by actual SQLite/JSON object reconstruction; not external OS kill' })
  })
})
