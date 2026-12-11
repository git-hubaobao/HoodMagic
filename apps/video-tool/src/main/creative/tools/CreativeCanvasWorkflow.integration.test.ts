import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasCommandResult, CanvasOperation, WorkflowDocument, WorkflowSequenceTrackEdge } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { createMainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { creativeFingerprint } from '../CreativeStore'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeCanvasHistoryService } from './CreativeCanvasHistoryService'

const cleanup: (() => Promise<unknown>)[] = []
const proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const directory = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native'); await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'canvas-workflow-integration.json'), JSON.stringify({
    status: proofs.length === 7 ? 'Passed' : 'Failed',
    boundary: 'Production Harness journal/unknown gates, Main business ports, createMainWorkflowRuntime reference admission and native Canvas semantic history, real SQLite and isolated disk workflow. Model payload is a regression fixture derived from the reported malformed request. No Electron, model network or paid media API.',
    proofs,
  }, null, 2))
})

const workflowOperations = (): CanvasOperation[] => [
  { type: 'add_nodes', nodes: [
    { id: 'reference', type: 'image_asset', position: { x: 80, y: 100 }, data: { placeholder: true, assetId: 'reference-slot', assetUrl: '', name: '参考图片', status: 'Unknown', namespace: 'hoodmagic' } },
    { id: 'instructions', type: 'prompt', position: { x: 80, y: 440 }, data: { label: '编辑要求', text: '保留参考图主体，改为暖色背景。' } },
    { id: 'result', type: 'image_generation', position: { x: 560, y: 160 }, data: { label: '图生图', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, prompt: '', functionMode: 'generate' } },
  ] },
  { type: 'connect_edges', edges: [
    { id: 'reference-result', sourceNodeId: 'reference', sourceHandle: 'image', targetNodeId: 'result', targetHandle: 'referenceImages', order: 0 },
    { id: 'instructions-result', sourceNodeId: 'instructions', sourceHandle: 'text', targetNodeId: 'result', targetHandle: 'prompt', order: 0 },
  ] },
]
async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'feedback-project', title: '图生图回归', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  // Use the production repository composition, including reference admission.
  // The template fixture's offline repository deliberately omits media checks;
  // testing only that repository missed the first packaged placeholder failure.
  const core = {
    readVideoToolData: () => f.data.read(), getVideoToolDataDir: () => f.dataDirectory,
    getVideoToolDataStore: () => f.data,
    getGenerationStorageRuntime: () => ({ mode: 'sqlite', store: f.database, readModel: f.database }),
    getWorkbenchProjectRuntime: () => ({ publishedReferences: async () => [] }),
    getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => ({ mediaModelConfigs: [] }) }),
    cleanupAudioWorkflowReceipts: async () => {},
  } as unknown as MainCoreRuntime
  const workflows = createMainWorkflowRuntime(() => core)
  f.repository = workflows.getWorkflowRepository()
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText })
  const harness = new CreativeHarnessService({ projects, ports, directory: resolve(f.root, 'creative'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: resolve(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  }); cleanup.push(() => harness.close())
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const execute = (name: string, input: unknown, operationId: string) => harness.business.execute(name, input, scope(operationId))
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: '可编辑图生图工作流' }, 'new-canvas')).result as { workspaceItemId: string; workflowId: string }
  const history = (operationId: string) => projects.get('operation', `canvas-history-${creativeFingerprint(operationId)}`)
  return { f, projects, harness, execute, scope, canvas, history }
}

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

describe('reported image-to-image Canvas creation and known/unknown boundaries', () => {
  it('authors and cold-reads symbolic separate_av routes through native Canvas scope, persistence and history', async () => {
    const a = await fixture()
    const { workflowId } = a.canvas
    const position = { x: 0, y: 0 }
    const seeded = await a.f.repository.applyCanvasCommand({
      workflowId, commandId: 'human-timeline', expectedGraphRevision: 0,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'timeline', type: 'edit_sequence', position, data: {
        name: 'Timeline', sequence: { id: 'timeline-data', revision: 1, tracks: [{ id: 'picture', kind: 'video', clips: [] }] },
      } }] }],
    })
    const targetNodeId = seeded.nodeIdentityAssignments[0]!.permanentNodeId
    const picture: WorkflowSequenceTrackEdge = { id: 'route-picture', sourceNodeId: 'split', targetNodeId, sourceHandle: 'silentVideo', targetHandle: 'sequencePicture', order: 0 }
    const audio: WorkflowSequenceTrackEdge = { ...picture, id: 'route-audio', sourceHandle: 'separatedAudio', targetHandle: 'sequenceAudio' }
    const operations: CanvasOperation[] = [
      { type: 'add_nodes', nodes: [{ id: 'split', type: 'local_media_recipe', position, data: { name: 'Separate picture and audio', recipe: { kind: 'separate_av' } } }] },
      { type: 'connect_edges', edges: [picture, audio] },
    ]
    const input = { workflowId, expectedGraphRevision: seeded.graphRevision, operations }
    const foreign = await a.projects.createProject({ operationId: 'separate-foreign-project', title: 'Unrelated project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await expect(a.harness.business.execute('canvas_apply', input, { ...foreign, operationId: 'foreign-connect' })).rejects.toThrow()
    expect((await a.f.repository.getWorkflow(workflowId)).revision).toBe(seeded.graphRevision)
    expect(await a.history('foreign-connect')).toBeUndefined()
    const applied = (await a.execute('canvas_apply', input, 'connect-av-tracks')).result as CanvasCommandResult
    const sourceNodeId = applied.nodeIdentityAssignments[0]!.permanentNodeId
    const routes = [picture, audio].map(edge => ({ ...edge, sourceNodeId }))
    expect(applied.changedEdgeIds).toEqual(routes.map(edge => edge.id))
    expect(applied.workflow.edges).toEqual(routes)
    expect(((await a.execute('canvas_read', { workflowId }, 'read-av-tracks')).result as WorkflowDocument).edges).toEqual(routes)
    const saved = await a.f.repository.saveWorkflow({ expectedRevision: applied.graphRevision, workflow: applied.workflow })
    expect(saved.edges).toEqual(routes)
    const cold = new WorkflowRepository({ dataDirectory: a.f.dataDirectory })
    expect((await cold.getWorkflow(workflowId)).edges).toEqual(routes)
    const duplicate = { ...routes[0]!, id: 'route-picture-duplicate' }
    await expect(a.execute('canvas_apply', { workflowId, expectedGraphRevision: saved.revision,
      operations: [{ type: 'connect_edges', edges: [duplicate] }],
    }, 'duplicate-av-track')).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await a.history('duplicate-av-track')).toBeUndefined()
    const undone = (await a.execute('canvas_undo', { workflowId, expectedGraphRevision: saved.revision,
      sourceOperationId: 'connect-av-tracks',
    }, 'undo-av-tracks')).result as CanvasCommandResult
    expect(undone.workflow.edges).toEqual([])
    expect(undone.workflow.nodes.map(node => node.id)).toEqual([targetNodeId])
    const redone = (await a.execute('canvas_redo', { workflowId, expectedGraphRevision: undone.graphRevision,
      sourceOperationId: 'undo-av-tracks',
    }, 'redo-av-tracks')).result as CanvasCommandResult
    expect(redone.workflow.edges).toEqual(routes)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('keeps an existing incompatible archive edge during an unrelated Agent edit', async () => {
    const a = await fixture()
    const { workflowId } = a.canvas
    const [add, connect] = workflowOperations()
    if (add?.type !== 'add_nodes' || connect?.type !== 'connect_edges') throw new Error('Expected Canvas fixture shape')
    // Persist a legacy edge through the native archive-tolerant repository.
    // It must stay readable, but must not be authored again through canvas_apply.
    const baseline = await a.f.repository.applyCanvasCommand({ workflowId, commandId: 'legacy-seed', expectedGraphRevision: 0,
      operations: [add, { type: 'connect_edges', edges: [{ ...connect.edges[0]!, targetHandle: 'prompt' }] }],
    })
    const nodeId = baseline.workflow.nodes.find(node => node.type === 'prompt')!.id
    await a.execute('canvas_apply', { workflowId, expectedGraphRevision: baseline.graphRevision,
      operations: [{ type: 'move_nodes', positions: { [nodeId]: { x: 160, y: 430 } } }],
    }, 'edit-beside-legacy-edge')
    const saved = await a.f.repository.getWorkflow(workflowId)
    expect(saved.edges).toEqual(baseline.workflow.edges)
    expect(saved.nodes.find(node => node.id === nodeId)?.position).toEqual({ x: 160, y: 430 })
  })
  it('persists separate owner-scoped links for two native graphs whose permanent node IDs coincide', async () => {
    const a = await fixture()
    const first = await a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: workflowOperations() }, 'first-same-node')
    const secondTask = (await a.execute('project_create_task', { kind: 'canvas', title: 'Second exact Canvas' }, 'second-canvas')).result as { workspaceItemId: string; workflowId: string }
    const second = await a.execute('canvas_apply', { workflowId: secondTask.workflowId, expectedGraphRevision: 0, operations: workflowOperations() }, 'second-same-node')
    const node = (first.result as CanvasCommandResult).workflow.nodes.find(item => item.type === 'prompt')!
    expect((second.result as CanvasCommandResult).workflow.nodes.some(item => item.id === node.id)).toBe(true)
    const links = (await a.projects.list('link', a.scope('inspect').projectId)).filter(link => link.value.objectKind === 'canvas_node' && link.value.objectId === node.id)
    expect(links).toHaveLength(2); expect(new Set(links.map(link => link.value.parentId))).toEqual(new Set([a.canvas.workflowId, secondTask.workflowId]))
    for (const link of links) expect(link.value).toMatchObject({ relation: 'owned', access: 'write', revision: 1 })
    for (const receipt of [first, second]) expect(receipt.artifacts).toContainEqual({ kind: 'canvas_node', id: node.id, parentId: (receipt.result as CanvasCommandResult).workflow.id, revision: 1 })
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'same-node-id-distinct-native-parent-links', status: 'Passed', actualHarnessBusinessWrites: true, parentScopedLinks: links.length, permissionIndependent: true, capturedGraphRevision: 1 })
  })
  it('rejects the exact stringified operations and guessed node shape before journaling, then builds a real connected editable workflow', async () => {
    const a = await fixture(), native = vi.spyOn(a.f.repository, 'applyCanvasCommand')
    const malformed = [
      JSON.stringify({ type: 'add_nodes', nodes: [{ id: 'reference', kind: 'image_asset', label: '参考图片｜上传原图', x: 80, y: 160, width: 256, height: 256 }] }),
      JSON.stringify({ type: 'connect_edges', edges: [{ source: 'reference', target: 'result' }] }),
    ]
    for (const [label, operations] of [['strings', malformed], ['guessed-fields', malformed.map(value => JSON.parse(value))]] as const) {
      await expect(a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations }, label)).rejects.toBeInstanceOf(KnownToolRejectionError)
      expect(await a.projects.get('operation', label)).toBeUndefined(); expect(await a.history(label)).toBeUndefined()
    }
    expect(native).not.toHaveBeenCalled(); expect(await a.harness.gates.list(a.scope('check').projectId)).toEqual([])
    // A placeholder exception must not grant access to an actual original, nor
    // accept an asset that merely adds placeholder:true to a real URL.
    const realAsset = { id: 'outside-asset-node', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'outside-original', assetUrl: 'https://example.invalid/original.png', name: 'Outside original', status: 'Active', namespace: 'hoodmagic' } }
    await expect(a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [realAsset] }] }, 'outside-original')).rejects.toThrow('outside the granted project')
    await expect(a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [{ ...realAsset, data: { ...realAsset.data, placeholder: true } }] }] }, 'forged-placeholder')).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect(native).not.toHaveBeenCalled()
    const receipt = await a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: workflowOperations() }, 'corrected-workflow')
    const saved = await a.f.repository.getWorkflow(a.canvas.workflowId)
    expect(receipt.phase).toBe('completed'); expect(saved.nodes.map(node => node.type)).toEqual(['image_asset', 'prompt', 'image_generation'])
    expect(receipt.artifacts.some(ref => ref.kind === 'asset' && ref.id === 'reference-slot')).toBe(false)
    expect(saved.edges).toHaveLength(2)
    expect(saved.edges[0]).toMatchObject({ sourceNodeId: saved.nodes[0]!.id, targetNodeId: saved.nodes[2]!.id, sourceHandle: 'image', targetHandle: 'referenceImages' })
    expect(saved.edges[1]).toMatchObject({ sourceNodeId: saved.nodes[1]!.id, targetNodeId: saved.nodes[2]!.id, sourceHandle: 'text', targetHandle: 'prompt' })
    expect(saved.nodes[0]).toMatchObject({ data: { placeholder: true, assetUrl: '' } })
    expect(saved.nodes[2]).toMatchObject({ data: { modelConfigId: '', functionMode: 'generate' } })
    expect(saved.nodes.every(node => !['reference', 'instructions', 'result'].includes(node.id))).toBe(true)
    expect(native).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'canvas-schema-corrected-workflow', status: 'Passed', workflowId: saved.id, nodeIds: saved.nodes.map(node => node.id), edges: saved.edges, noModelOrMediaCalls: true })
  })
  it('classifies invalid native data and semantic targets as not executed, without preparing history or opening an unknown gate', async () => {
    const a = await fixture(), native = vi.spyOn(a.f.repository, 'applyCanvasCommand')
    const invalid = [
      { type: 'add_nodes', nodes: [{ id: 'bad', type: 'image_generation', position: { x: 0, y: 0 }, data: { label: 'missing native parameters' } }] },
      { type: 'connect_edges', edges: [{ id: 'missing-edge', sourceNodeId: 'missing-a', sourceHandle: 'image', targetNodeId: 'missing-b', targetHandle: 'referenceImages', order: 0 }] },
    ]
    for (let index = 0; index < invalid.length; index++) {
      const id = `invalid-native-${index}`
      await expect(a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: [invalid[index]] }, id)).rejects.toMatchObject({ outcome: 'not_executed' })
      expect(await a.history(id)).toBeUndefined()
      const record = await a.projects.get('operation', id)
      expect(record?.value.phase ?? 'before_journal').toMatch(/^(rejected|before_journal)$/u)
    }
    expect(native).not.toHaveBeenCalled(); expect((await a.f.repository.getWorkflow(a.canvas.workflowId)).revision).toBe(0)
    expect(await a.harness.gates.list(a.scope('check').projectId)).toEqual([])
    proofs.push({ id: 'canvas-preexecution-known-rejection', status: 'Passed', noNativeWriteOrHistory: true, noUnknownGate: true })
  })
  it('retains a genuine lost acknowledgement as unknown and never executes that operation twice', async () => {
    const a = await fixture(), apply = a.f.repository.applyCanvasCommand.bind(a.f.repository)
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockImplementationOnce(async command => { await apply(command); throw new Error('Injected graph saved, acknowledgement lost') })
    const request = { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: workflowOperations() }
    await expect(a.execute('canvas_apply', request, 'real-unknown')).rejects.toThrow('acknowledgement lost')
    expect((await a.f.repository.getWorkflow(a.canvas.workflowId)).nodes).toHaveLength(3)
    expect((await a.projects.get('operation', 'real-unknown'))?.value.phase).toBe('reconciliation_required')
    expect(await a.harness.gates.list(a.scope('check').projectId)).toHaveLength(1)
    await expect(a.harness.gates.assertAllowed(a.scope('next-write'), 'write')).rejects.toThrow()
    await expect(a.execute('canvas_apply', request, 'real-unknown')).rejects.toThrow('no_resubmission')
    expect(native).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'canvas-postcommit-unknown', status: 'Passed', durableGraphNodes: 3, nativeInvocations: native.mock.calls.length, blockedWithoutResubmission: true })
  })
  it('compensates only the original fields and refuses a conflicting native edit as a batch', async () => {
    const a = await fixture()
    const service = new CreativeCanvasHistoryService({ projects:a.projects, repository:a.f.repository })
    const { workflowId } = a.canvas
    const start = await service.apply({commandId:'seed-undo',workflowId,expectedGraphRevision:0,scope:a.scope('seed-undo'),operations:workflowOperations()})
    const id = start.workflow.nodes.find(node=>node.type==='prompt')!.id
    const apply = async (commandId:string, expectedGraphRevision:number, label:string, body:string, actor:'human'|'agent') => {
      const graph=await a.f.repository.getWorkflow(workflowId)
      const node=graph.nodes.find(node=>node.id===id)
      if(node?.type!=='prompt')throw new Error('Missing prompt fixture')
      const command={commandId,workflowId,expectedGraphRevision,operations:[{type:'replace_nodes',nodes:[{...node,data:{...node.data,label,text:body}}]}] as CanvasOperation[]}
      return actor==='human'?a.f.repository.applyCanvasCommand(command):service.apply({...command,scope:a.scope(commandId)})
    }
    const initial = start.workflow.nodes.find(node=>node.id===id)
    if(initial?.type!=='prompt')throw new Error('Missing original fixture')
    const changed=await apply('assistant-edit',start.graphRevision,initial.data.label,'Agent work','agent')
    const human=await apply('human-label',changed.graphRevision,'Human rename','Agent work','human')
    const restored=await service.reverse({commandId:'undo-local',workflowId,expectedGraphRevision:human.graphRevision,scope:a.scope('undo-local'),sourceOperationId:'assistant-edit'},'undo')
    expect(restored.workflow.nodes.find(node=>node.id===id)).toMatchObject({data:{label:'Human rename',text:initial.data.text}})
    const conflict=await apply('human-last',restored.graphRevision,'Human rename','Another human edit','human')
    await expect(service.reverse({commandId:'redo-local',workflowId,expectedGraphRevision:conflict.graphRevision,scope:a.scope('redo-local'),sourceOperationId:'undo-local'},'redo')).rejects.toMatchObject({code:'canvas_history_revision_conflict'})
    expect(await a.f.repository.getWorkflow(workflowId)).toEqual(conflict.workflow)
    expect(await a.history('redo-local')).toBeUndefined()
    proofs.push({id:'canvas-field-local-compensation',status:'Passed',unrelatedHumanLabelRetained:true,conflictCommitted:false})
  })
  it('restores deleted nodes and inputs in their original relative order after unrelated edits', async () => {
    const a = await fixture()
    const service = new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository })
    const { workflowId } = a.canvas
    const seed = await service.apply({ commandId: 'order-seed', workflowId, expectedGraphRevision: 0, scope: a.scope('order-seed'), operations: workflowOperations() })
    const deleted = seed.workflow.nodes[0]!
    const removed = await service.apply({
      commandId: 'order-delete', workflowId, expectedGraphRevision: seed.graphRevision, scope: a.scope('order-delete'),
      operations: [{ type: 'remove_nodes', nodeIds: [deleted.id] }],
    })
    const human = await a.f.repository.applyCanvasCommand({
      commandId: 'order-human-edit', workflowId, expectedGraphRevision: removed.graphRevision,
      operations: [{ type: 'move_nodes', positions: { [seed.workflow.nodes[1]!.id]: { x: 350, y: 470 } } }],
    })
    const restored = await service.reverse({
      commandId: 'order-undo', workflowId, expectedGraphRevision: human.graphRevision,
      sourceOperationId: 'order-delete', scope: a.scope('order-undo'),
    }, 'undo')
    expect(restored.workflow.nodes.map(node => node.id)).toEqual(seed.workflow.nodes.map(node => node.id))
    expect(restored.workflow.edges.map(edge => edge.id)).toEqual(seed.workflow.edges.map(edge => edge.id))
    expect(restored.workflow.nodes[1]?.position).toEqual({ x: 350, y: 470 })
    proofs.push({ id: 'canvas-compensation-preserves-order', status: 'Passed', nodeAndInputOrderRestored: true, humanMoveRetained: true })
  })
  it('keeps the new workflow editable by a human, refuses stale Agent writes and reads the same permanent nodes after reconstruction', async () => {
    const a = await fixture(), receipt = await a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: 0, operations: workflowOperations() }, 'editable-workflow')
    const initial = receipt.result as CanvasCommandResult, nodeId = initial.workflow.nodes[1]!.id
    const human = await a.f.repository.applyCanvasCommand({ commandId: 'human-edit', workflowId: a.canvas.workflowId, expectedGraphRevision: initial.graphRevision, operations: [{ type: 'replace_nodes', nodes: [{ ...initial.workflow.nodes[1]!, type: 'prompt', data: { label: '人工编辑要求', text: '保留主体，改为蓝色背景。' } }] }] })
    await expect(a.execute('canvas_apply', { workflowId: a.canvas.workflowId, expectedGraphRevision: initial.graphRevision, operations: [{ type: 'move_nodes', positions: { [nodeId]: { x: 900, y: 900 } } }] }, 'stale-agent')).rejects.toMatchObject({ code: 'canvas_history_revision_conflict', outcome: 'not_executed' })
    expect(await a.history('stale-agent')).toBeUndefined(); expect(await a.harness.gates.list(a.scope('check').projectId)).toEqual([])
    const { WorkflowRepository } = await import('../../workflows/workflowRepository')
    const reopened = await new WorkflowRepository({ dataDirectory: a.f.dataDirectory, assertProjectExists: id => a.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(a.canvas.workflowId)
    expect(reopened.nodes.map(node => node.id)).toEqual(initial.workflow.nodes.map(node => node.id))
    expect(reopened.nodes[1]).toMatchObject({ id: nodeId, data: { text: '保留主体，改为蓝色背景。' } }); expect(reopened.revision).toBe(human.graphRevision); expect(reopened.edges).toEqual(human.workflow.edges)
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'canvas-human-cas-reconstruction', status: 'Passed', revision: reopened.revision, samePermanentNodeIds: true, humanTextRetained: true })
  })
})
