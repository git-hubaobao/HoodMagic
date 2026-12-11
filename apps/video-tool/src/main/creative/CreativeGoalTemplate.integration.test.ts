import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { templateServiceTestFixture, templateTestMetadata } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { parseCreativeGoalProposal } from './CreativeGoalProposalContract'
import { createProductionCreativeGoalReader } from './createProductionCreativeGoalReader'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import type { CreativeDeliveryVerifier } from './tools/CreativeDeliveryVerifier'
import type { GoalNativeReader, GoalProposal } from './CreativeGoalTypes'

// Real Main business authorization/journals, template native operations, SQLite,
// published snapshots and decodable local originals. No model/provider/UI run.
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }) })
  const verifier = { collect: f.notCalled, verify: f.notCalled, aggregate: f.notCalled } as unknown as CreativeDeliveryVerifier
  const verifyOriginals = vi.fn((id: string, version: number) => f.service.verifyCanvasTemplateOriginals(id, version))
  const harness = new CreativeHarnessService({ projects, ports, animation: {} as never, directory: join(f.root, 'creative'), deliveryVerifier: verifier, verifyGoalTemplateOriginals: verifyOriginals,
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  }); cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'create-template-goal-parent', title: 'Template future CREATE proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'template-original-input', text = '从原有图文音视频画板创建可续改的可复用模板，保留真实正文和原件。', session = await projects.session(created.sessionId)
  await projects.commit('admit-template-original-input', {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: 'template-input', text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: 'template-user-message', settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'template-user-message', turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string) => ({ ...created, operationId })
  const execute = async (tool: string, input: unknown, operationId: string) => {
    const receipt = await harness.business.execute(tool, input, scope(operationId)), root = (await projects.get('operation', rootTurnId))!
    await projects.commit(`${operationId}:actual-admitted-input-membership`, {}, [{ kind: 'operation', id: root.id, projectId: created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], operationId] } }], null)
    return receipt
  }
  await execute('project_canvas_import_inspect', { format: 'folder' }, 'template-source-inspect')
  const source = (await execute('project_publish_canvas', { preparedOperationId: 'template-source-inspect' }, 'template-source-publish')).result as { workspaceItemId: string; workflow: { id: string; revision: number } }
  const sourceWorkflow = await f.repository.getWorkflow(source.workflow.id), writing = sourceWorkflow.nodes.find(node => node.type === 'text_generation')
  if (!writing || writing.type !== 'text_generation' || typeof writing.data.documentText !== 'string') throw new Error('Expected real imported writing node with saved document text')
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'template', kind: 'template', source: 'created' }], requirements: [{ id: 'preserved-writing', kind: 'canvas_graph', targetSlot: 'template', exact: false, nodes: [{ key: 'writing', type: 'text_generation', data: { documentText: writing.data.documentText } }], edges: [] }] }
  const decision = await harness.goals.propose(scope('propose-template-complete-goal'), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: 'human-confirms-template-goal', projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(created.projectId, rootTurnId))!, ref = { rootTurnId, hash: goal.hash, generation: goal.generation }, context = { ...created, rootTurnId, hash: goal.hash }
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const request = { workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Future native template'), includeExamples: true }
  const save = async (suffix = 'new', update?: { templateId: string; expectedTemplateRevision: number }) => {
    const prepareId = `template-${suffix}-prepare`, commitId = `template-${suffix}-commit`
    await execute('template_save_prepare', { ...request, ...update }, prepareId)
    const receipt = await execute('template_save_commit', { preparedOperationId: prepareId }, commitId)
    return { prepareId, commitId, receipt, template: receipt.result as { id: string; revision: number; version: number } }
  }
  const preparation = async (prepareId: string) => (await projects.get('operation', `template-save-preparation-${workbenchFingerprint(prepareId)}`))!
  return { f, projects, ports, verifier, harness, created, scope, execute, rootTurnId, ref, context, reader, request, save, preparation, verifyOriginals }
}

describe('future template CREATE uses original Main preparation, version receipts and actual files', () => {
  it('admits an exact stored text-only template predicate but rejects adding an unfrozen generation prompt', () => {
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'template', kind: 'template', source: 'created' }], requirements: [{ id: 'body', kind: 'canvas_graph', targetSlot: 'template', exact: false, nodes: [{ key: 'writing', type: 'text_generation', data: { documentText: 'Already stored native text. 已保存正文。' } }], edges: [] }] }
    expect(parseCreativeGoalProposal(proposal)).toEqual(proposal)
    expect(() => parseCreativeGoalProposal({ ...proposal, requirements: [{ ...proposal.requirements[0], nodes: [{ key: 'writing', type: 'text_generation', data: { documentText: 'Already stored native text. 已保存正文。', prompt: 'Generate more text without freezing a model' } }] }] })).toThrow('modelConfigId')
  })
  it('binds a new immutable version one, reads real structure, replays exact receipts and permits native human continuation', async () => {
    const a = await fixture(), saved = await a.save(), nativeRef = { kind: 'template' as const, id: saved.template.id, revision: 1 }
    expect(saved.template).toMatchObject({ revision: 1, version: 1 })
    expect(await a.reader.created(a.context, saved.commitId)).toEqual({ sourceOperationId: saved.commitId, rootTurnId: a.rootTurnId, refs: [nativeRef] })
    const binding = await a.harness.goals.bindCreated(a.scope('bind-future-template'), a.ref, 'template', saved.commitId, 0)
    expect(binding).toEqual({ ref: nativeRef, sourceOperationId: saved.commitId, creationOrdinal: 0 })
    expect(await a.harness.goals.evaluateRoot(a.created.projectId, a.rootTurnId, true)).toMatchObject({ status: 'Passed', complete: true })
    expect(await a.harness.business.execute('template_save_commit', { preparedOperationId: saved.prepareId }, a.scope(saved.commitId))).toEqual(saved.receipt)
    const before = await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.template.id, version: 1 } })
    const editor = await a.f.service.openCanvasTemplateEditor({ operationId: 'human-opens-created-template', templateId: saved.template.id, version: 1, title: 'Human template continuation' })
    const owner = (await a.f.data.readStrict()).workspaceItems.find(item => item.id === editor.workspaceItemId)
    if (!owner || owner.kind !== 'canvas') throw new Error('Native editor Canvas missing')
    const workflow = await a.f.repository.getPrimaryWorkflow(owner.workflowOwnerId), node = workflow.nodes.find(node => node.type === 'text_generation')
    if (!node || node.type !== 'text_generation') throw new Error('Native editable writing node missing')
    await a.f.repository.applyCanvasCommand({ commandId: 'human-edits-created-template-body', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'edit_text_document', nodeId: node.id, documentText: 'Human continues the actual native template. 人工续改正文。' }] })
    expect((await a.f.repository.getWorkflow(workflow.id)).nodes.find(candidate => candidate.id === node.id)?.data).toMatchObject({ documentText: 'Human continues the actual native template. 人工续改正文。' })
    expect(await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.template.id, version: 1 } })).toEqual(before)
    expect(a.verifyOriginals).toHaveBeenCalledWith(saved.template.id, 1); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('rejects an existing-template update as a new CREATE despite a successful native version-two commit', async () => {
    const a = await fixture(), saved = await a.save(), updated = await a.save('update', { templateId: saved.template.id, expectedTemplateRevision: saved.template.revision })
    expect(updated.template).toMatchObject({ id: saved.template.id, revision: 2, version: 2 })
    await expect(a.reader.created(a.context, updated.commitId)).rejects.toThrow('modify_cannot_bind_created_slot')
    await expect(a.harness.goals.bindCreated(a.scope('update-cannot-bind'), a.ref, 'template', updated.commitId, 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect((await a.harness.goals.read(a.created.projectId, a.rootTurnId))!.bindings.template).toBeUndefined()
  })
  it.each(['foreign-authority', 'fake-preparation', 'unknown-source', 'unknown-receipt', 'unknown-native', 'forged-result'] as const)('refuses %s without binding a caller-claimed artifact', async fault => {
    const a = await fixture(), saved = await a.save()
    if (fault === 'foreign-authority' || fault === 'fake-preparation') {
      const row = await a.preparation(saved.prepareId), authority = row.value.authority as Record<string, unknown>
      await a.projects.commit(`fault-${fault}`, {}, [{ kind: 'operation', id: row.id, projectId: a.created.projectId, expectedRevision: row.revision, value: { ...row.value, ...(fault === 'foreign-authority' ? { authority: { ...authority, sessionId: 'foreign-session' } } : { kind: 'untrusted-artifact' }) } }], null)
    } else if (fault === 'unknown-native') {
      const row = (await a.f.store.workbench({ type: 'getOperation', input: { id: saved.prepareId } }))!
      await a.f.store.workbench({ type: 'updateOperation', input: { id: row.id, expectedRevision: row.revision, state: 'committing', privateData: row.privateData, publicResult: row.publicResult } })
    } else {
      const row = (await a.projects.get('operation', saved.commitId))!
      await a.projects.commit(`fault-${fault}`, {}, [{ kind: 'operation', id: row.id, projectId: a.created.projectId, expectedRevision: row.revision, value: { ...row.value, ...(fault === 'unknown-source' ? { phase: 'unknown' } : fault === 'unknown-receipt' ? { receipt: { ...saved.receipt, phase: 'outcome_unknown' } } : { receipt: { ...saved.receipt, result: { ...saved.template, id: 'model-claimed-template' }, artifacts: [{ kind: 'template', id: 'model-claimed-template', revision: 1 }] } }) } }], null)
    }
    await expect(a.reader.created(a.context, saved.commitId)).rejects.toThrow('native_goal_')
    await expect(a.harness.goals.bindCreated(a.scope(`reject-${fault}`), a.ref, 'template', saved.commitId, 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect((await a.harness.goals.read(a.created.projectId, a.rootTurnId))!.bindings.template).toBeUndefined()
  })
  it.each(['missing', 'corrupt'] as const)('refuses %s real original bytes even while registry and version receipts still exist', async fault => {
    const a = await fixture(), saved = await a.save(), version = (await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.template.id, version: 1 } }))!, file = version.bundle.manifest.files.find(file => file.path.startsWith('blobs/'))
    if (!file) throw new Error('Expected actual template original')
    const original = await a.f.library.managed.resolve(file.path.slice(6))
    if (fault === 'missing') await unlink(original.filePath)
    else await writeFile(original.filePath, Buffer.alloc(file.sizeBytes, 0x7f))
    expect(await a.f.store.workbench({ type: 'getManagedContent', input: { id: original.content.id } })).toBeTruthy()
    await expect(a.f.service.verifyCanvasTemplateOriginals(saved.template.id, 1)).rejects.toThrow()
    await expect(a.reader.created(a.context, saved.commitId)).rejects.toThrow()
    await expect(a.reader.read(a.context, { kind: 'template', id: saved.template.id })).rejects.toThrow()
    await expect(a.harness.goals.bindCreated(a.scope(`cannot-bind-${fault}-original`), a.ref, 'template', saved.commitId, 0)).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('fails closed without the Main-only original verifier and creates no operation while verifying', async () => {
    const a = await fixture(), saved = await a.save(), before = await a.f.store.workbench({ type: 'listOperations', input: { kinds: ['template_save', 'template_import', 'template_export', 'canvas_template', 'project_export'], limit: 100 } })
    await a.f.service.verifyCanvasTemplateOriginals(saved.template.id, 1)
    expect(await a.f.store.workbench({ type: 'listOperations', input: { kinds: ['template_save', 'template_import', 'template_export', 'canvas_template', 'project_export'], limit: 100 } })).toEqual(before)
    const unbound = createProductionCreativeGoalReader({ projects: a.projects, ports: a.ports, animation: {} as never, verifier: a.verifier, authorizeRead: async () => {}, saveBarrier: async () => {} })
    await expect(unbound.created(a.context, saved.commitId)).rejects.toThrow('template_original_verifier_unavailable')
    await expect(unbound.read(a.context, { kind: 'template', id: saved.template.id })).rejects.toThrow('template_original_verifier_unavailable')
  })
})
