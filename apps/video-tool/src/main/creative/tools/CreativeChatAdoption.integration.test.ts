import { resolve } from 'node:path'
import type { VideoToolDataStore } from '../../videoToolDataStore'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { afterEach, describe, expect, it } from 'vitest'
import { createConnectedTransferFixture, disposeConnectedTransferFixture } from '../../../test-support/connectedTransferFixture'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { CreativeProjectService } from '../CreativeProjectService'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { ChatAudioOutputService } from '../../workbench/chatAudio/ChatAudioOutputService'
import { chatAudioFixture } from '../../workbench/chatAudio/ChatAudioTestFixture'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeBusinessTools, type CreativeBusinessPorts } from './CreativeBusinessTools'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); await disposeConnectedTransferFixture() })
const makeTools = (projects: CreativeProjectService, ports: CreativeBusinessPorts) => new CreativeBusinessTools({ ports, authorize: async (scope, targets) => { for (const target of targets) if (target.kind === 'task') await projects.assertTask(scope.projectId, target.id) }, journal: { run: async (input, execute) => {
  const prior = await projects.replay(`adoption-receipt:${input.operationId}`, { fingerprint: input.fingerprint })
  if (prior) return prior.result as CreativeToolReceipt
  const result = await execute(); await projects.commit(`adoption-receipt:${input.operationId}`, { fingerprint: input.fingerprint }, [], result); return result
} } })

describe('retired assistant Chat bindings and legacy native services', () => {
  it('transfers an actual managed Chat image candidate through the shared Main runtime into a standard Canvas node and persisted version', async () => {
    const f = await createConnectedTransferFixture(), dataStore = { read: async () => f.data, transact: async (update: (data: typeof f.data) => typeof f.data) => Object.assign(f.data, update(f.data)) } as Pick<VideoToolDataStore, 'read' | 'transact'>
    const projects = new CreativeProjectService(f.db(), dataStore), parent = await projects.createProject({ operationId: 'create-adoption-project', title: '图片采用验证', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    for (const workspaceItemId of ['chat-A', 'canvas-A']) await projects.moveTask({ operationId: `own-${workspaceItemId}`, workspaceItemId, projectId: parent.projectId, expectedRevision: 0 })
    const text = new ChatTextService({ store: f.db(), chatExists: async id => f.data.workspaceItems.some(item => item.id === id && item.kind === 'chat') })
    const build = () => makeTools(projects, createProductionBusinessPorts({ core: f.core, workflows: f.workflows, projects, chatText: text }))
    const scope: CreativeToolScope = { ...parent, operationId: 'adopt-actual-image' }, request = { source: f.request.source, target: f.request.target }, tools = build()
    await expect(tools.execute('chat_result_to_canvas', request, scope)).rejects.toThrow(/no registered production implementation/)
    expect(f.publish).not.toHaveBeenCalled()
    const receipt = await f.service().add(f.request)
    const graph = await f.repository.getWorkflow(receipt.workflowId)
    expect(graph.nodes.find(node => node.id === receipt.nodeId)).toMatchObject({ type: 'image_generation' })
    expect((await f.host().queries.requireRun(receipt.runId)).artifactIds).toContain(receipt.artifactId)
    expect((await f.host().queries.getArtifacts(receipt.runId)).find(artifact => artifact.id === receipt.artifactId)).toMatchObject({ availability: 'available', mediaKind: 'image' })
    await expect(projects.assertTask(parent.projectId, 'canvas-B')).rejects.toThrow('outside')
    await f.restart()
    expect(await f.service().add(f.request)).toEqual(receipt)
    await expect(f.service().add({ ...f.request, operationId: 'stale-target', source: { ...request.source, artifactId: f.artifacts[2]!.id } }, { requireExactTargetRevision: true })).rejects.toMatchObject({ code: 'canvas_revision_conflict' })
    expect((await f.repository.getWorkflow(receipt.workflowId)).nodes).toHaveLength(1)
    expect(f.provider).not.toHaveBeenCalled()
  })
  it('formally pins a real native Chat audio artifact and saves its verified original through the native output service', async () => {
    const f = await chatAudioFixture({ temporaryDirectory: resolve('../../tmp/creative-harness-audio-adoption') }); cleanups.push(f.close)
    const current = f.current(), dataStore = { read: async () => f.data, transact: async (update: (data: typeof f.data) => typeof f.data) => Object.assign(f.data, update(f.data)) } as Pick<VideoToolDataStore, 'read' | 'transact'>
    const projects = new CreativeProjectService(current.db, dataStore), parent = await projects.createProject({ operationId: 'audio-parent', title: '原生音频采用', creationMode: 'chat' }) as { projectId: string; sessionId: string }
    await projects.moveTask({ operationId: 'own-audio-chat', workspaceItemId: 'chat-A', projectId: parent.projectId, expectedRevision: 0 })
    const repository = new WorkflowRepository({ dataDirectory: f.root, assertProjectExists: async () => { throw new Error('No hidden Canvas') } })
    const output = new ChatAudioOutputService({ dataDirectory: f.root, store: current.db, audio: current.service, artifacts: current.artifactStore, library: () => current.library, readData: async () => f.data, transactData: async update => Object.assign(f.data, update(f.data)), getCanvas: async () => { throw new Error('No Canvas requested') }, applyCommand: command => repository.applyCanvasCommand(command), dialog: { showSaveDialog: async () => ({ canceled: true, filePath: '' }) } }); cleanups.push(() => output.dispose())
    const core = { readVideoToolData: async () => f.data, getWorkbenchLibraryService: () => current.library, getChatAudioService: () => current.service, getChatAudioOutputService: () => output } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => repository } as unknown as MainWorkflowRuntime, chatText = new ChatTextService({ store: current.db, chatExists: async id => id === 'chat-A' })
    const tools = makeTools(projects, createProductionBusinessPorts({ core, workflows, projects, chatText })), draft = await current.save()
    const input = { workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }
    await expect(tools.execute('chat_audio_generate', input, { ...parent, operationId: 'native-audio-generate' })).rejects.toThrow(/no registered production implementation/)
    expect(f.request).not.toHaveBeenCalled()
    const accepted = await current.service.submit({ ...input, commandId: 'legacy-audio-fixture' })
    await current.host.waitForRun(accepted.run.id)
    const view = await current.service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId }), artifact = (await current.host.queries.getArtifacts(accepted.run.id))[0]!
    const source = { workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, artifactId: artifact.id }
    const pin = { ...source, expectedSelectionRevision: view.generation.selection?.revision ?? 0 }
    await expect(tools.execute('chat_audio_pin', pin, { ...parent, operationId: 'native-audio-pin' })).rejects.toThrow(/no registered production implementation/)
    const pinned = await current.service.pin({ ...pin, commandId: 'legacy-pin' })
    expect(pinned).toMatchObject({ policy: 'pinned', artifactId: artifact.id })
    const publication = { ...source, title: '正式音频原件', folderId: null }
    await expect(tools.execute('chat_audio_to_library', publication, { ...parent, operationId: 'native-audio-library' })).rejects.toThrow(/no registered production implementation/)
    const { entryId } = await output.saveToLibrary({ ...publication, operationId: 'legacy-library' })
    const entry = await current.library.sources.requireEntry(entryId)
    expect(entry.entry).toMatchObject({ id: entryId, contentKind: 'audio', availability: 'available' })
    expect((await current.library.preview(entryId, entry.placements[0]!.id)).mediaUrl).toBeTruthy()
    expect(f.request).toHaveBeenCalledTimes(1); expect(f.getWorkflow).not.toHaveBeenCalled()
  })
})
