import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createCanvasPrimaryWorkflow, type VideoTask, type WorkflowAssetNodeData } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { createAnimationContent } from '../../../shared/animation/model'
import { createCreativeArtifactPresentation } from './CreativeArtifactPresentation'
import { WorkflowRepository } from '../../workflows/workflowRepository'

const close: (() => Promise<void>)[] = []
afterEach(async () => { for (const dispose of close.splice(0).reverse()) await dispose() })
async function setup() {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-assistant-ux/presentation')
  await mkdir(parent, { recursive: true }); const root = await mkdtemp(path.join(parent, 'profile-'))
  const store = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  close.push(async () => { await store.close() })
  const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
  const projects = new CreativeProjectService(store, data, async () => false)
  const created = await projects.createProject({ operationId: 'create-parent', title: 'Result cards', creationMode: 'mixed' }) as { projectId: string }
  const read = createCreativeArtifactPresentation({ projects, core: {}, workflows: {}, animation: {}, chatText: {} } as Parameters<typeof createCreativeArtifactPresentation>[0])
  return { root, store, data, projects, projectId: created.projectId, read }
}
describe('Main result card projection', () => {
  it('uses native node label then asset name before the graph title while preserving captured parent and revision', async () => {
    const f = await setup(), task = await f.projects.createTask({ operationId: 'create-canvas', projectId: f.projectId, kind: 'canvas', title: 'Actual Canvas' }) as { workspaceItemId: string }
    const repository = new WorkflowRepository({ dataDirectory: f.root, assertProjectExists: id => f.data.assertExistingWorkflowOwner(id) })
    const owner = await f.projects.canvasWorkflowOwnerId(task.workspaceItemId), initial = await repository.getPrimaryWorkflow(owner, createCanvasPrimaryWorkflow)
    const assetData: WorkflowAssetNodeData = { placeholder: true, assetId: 'reference-slot', assetUrl: '', name: '参考图片', status: 'Unknown', namespace: 'hoodmagic' }
    const saved = await repository.saveWorkflow({ expectedRevision: initial.revision, workflow: { ...initial, name: 'Magic Canvas', nodes: [
      { id: 'name-only', type: 'image_asset', position: { x: 0, y: 0 }, data: assetData },
      { id: 'labelled', type: 'prompt', position: { x: 0, y: 200 }, data: { label: '编辑要求', text: '保留主体' } },
      { id: 'unnamed', type: 'storyboard_source', position: { x: 0, y: 400 }, data: { bookId: 'saved-book', rowScope: { kind: 'all' } } },
    ], edges: [] } })
    const human = await repository.saveWorkflow({ expectedRevision: saved.revision, workflow: { ...saved, name: 'Human continued Canvas' } })
    const read = createCreativeArtifactPresentation({ projects: f.projects, core: {}, workflows: { getWorkflowRepository: () => repository }, animation: {}, chatText: {} } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
    const refs = saved.nodes.map(node => ({ kind: 'canvas_node' as const, id: node.id, parentId: saved.id, revision: saved.revision }))
    expect(await read(f.projectId, refs)).toEqual([
      expect.objectContaining({ ref: refs[0], title: '参考图片', sourceRevision: saved.revision, state: 'available', openable: true }),
      expect.objectContaining({ ref: refs[1], title: '编辑要求', sourceRevision: saved.revision, state: 'available', openable: true }),
      expect.objectContaining({ ref: refs[2], title: 'Human continued Canvas', sourceRevision: saved.revision, state: 'available', openable: true }),
    ])
    expect(await read(f.projectId, [{ kind: 'workflow', id: saved.id }])).toEqual([expect.objectContaining({ sourceRevision: human.revision, title: 'Human continued Canvas' })])
    expect(await repository.getWorkflow(saved.id)).toEqual(human)
  })
  it('reads the real persisted project document, rejects another project and does not pretend a missing source version exists', async () => {
    const f = await setup()
    await f.projects.commit('save-document', {}, [{ kind: 'document', id: 'actual-script', projectId: f.projectId, expectedRevision: 0, value: { title: '20 秒产品脚本', text: '可编辑的正式正文。' } }], {})
    expect(await f.read(f.projectId, [{ kind: 'document', id: 'actual-script', revision: 1 }])).toEqual([expect.objectContaining({ title: '20 秒产品脚本', text: '可编辑的正式正文。', state: 'available', sourceRevision: 1, mediaKind: 'text' })])
    expect(await f.read(f.projectId, [{ kind: 'document', id: 'actual-script', revision: 99 }])).toEqual([expect.objectContaining({ state: 'unavailable', reasonCode: 'version_missing', openable: false })])
    const other = await f.projects.createProject({ operationId: 'create-other', title: 'Other', creationMode: 'mixed' }) as { projectId: string }
    await expect(f.read(other.projectId, [{ kind: 'document', id: 'actual-script' }])).rejects.toMatchObject({ code: 'creative_artifact_scope_invalid' })
  })
  it('keeps unavailable and recycled objects explicit without passing a private Main error or path to Renderer', async () => {
    const f = await setup()
    await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'create-real-animation', animationId: 'actual-animation', content: createAnimationContent('Actual source', 'title', key => `actual-${key}`) } } })
    await f.projects.commit('link-missing', {}, [{ kind: 'link', id: 'link-animation', projectId: f.projectId, expectedRevision: 0, value: { objectKind: 'animation', objectId: 'actual-animation', access: 'read' } }], {})
    const read = createCreativeArtifactPresentation({ projects: f.projects, core: {}, workflows: {}, chatText: {}, animation: { get: async () => { throw Error('C:/private/key-store secret-header-value') } } } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
    const result = await read(f.projectId, [{ kind: 'animation', id: 'actual-animation' }])
    expect(result).toEqual([expect.objectContaining({ state: 'unavailable', readOnly: true, openable: false })])
    expect(JSON.stringify(result)).not.toMatch(/private|secret-header/u)
    const trash = createCreativeArtifactPresentation({ projects: f.projects, core: {}, workflows: {}, chatText: {}, animation: { get: async () => ({ id: 'actual-animation', revision: 4, deletedAt: '2026-11-09T00:00:00Z', content: { title: 'Recycled source' } }) } } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
    expect(await trash(f.projectId, [{ kind: 'animation', id: 'actual-animation' }])).toEqual([expect.objectContaining({ title: 'Recycled source', state: 'trashed', reasonCode: 'recycled', openable: false })])
  })
  it('classifies an accepted media run as processing, rather than claiming a finished media original', async () => {
    const f = await setup()
    await f.projects.commit('link-run', {}, [{ kind: 'link', id: 'actual-run-link', projectId: f.projectId, expectedRevision: 0, value: { objectKind: 'generation_run', objectId: 'actual-run', access: 'write' } }], {})
    const read = createCreativeArtifactPresentation({ projects: f.projects, core: {}, animation: {}, chatText: {}, workflows: { getGenerationRuntimeHost: () => ({ queries: { requireRun: async () => ({ id: 'actual-run', status: 'running', mediaKind: 'image', inputSnapshot: { prompt: 'Actual saved input' } }) } }) } } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
    expect(await read(f.projectId, [{ kind: 'generation_run', id: 'actual-run' }])).toEqual([expect.objectContaining({ title: 'Actual saved input', state: 'processing', reasonCode: 'not_completed', mediaKind: 'image' })])
  })
  it('uses the managed local video original instead of the supplier URL', async () => {
    const f = await setup(), task = await f.projects.createTask({ operationId: 'create-chat-video', projectId: f.projectId, kind: 'chat', title: 'Video owner' }) as { workspaceItemId: string }
    await f.projects.commit('link-video', {}, [{ kind: 'link', id: 'video-link', projectId: f.projectId, expectedRevision: 0, value: { objectKind: 'video_task', objectId: 'actual-video', parentId: task.workspaceItemId, access: 'write' } }], {})
    const filePath = path.join(f.root, 'original.mp4'); await writeFile(filePath, 'local managed original bytes')
    const saved: VideoTask = { id: 'actual-video', provider: 'volcengine', model: 'fixture-native-video', conversationId: task.workspaceItemId, origin: { kind: 'quick_generate', conversationId: task.workspaceItemId }, status: 'succeeded', localSaveStatus: 'saved', videoUrl: 'https://supplier.invalid/private-result', localFileUrl: 'hoodmagic-media://artifact/actual-video', localFilePath: filePath, createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z' }
    await f.data.transact(data => ({ ...data, tasks: [...data.tasks, saved] }))
    const listTasks = vi.fn(async (): Promise<never> => { throw new Error('Result presentation must not list or implicitly recover unrelated video tasks.') })
    const resolveMediaArtifact = vi.fn(async () => ({ filePath }))
    const coordinator = { listTasks, resolveMediaArtifact }
    const read = createCreativeArtifactPresentation({ projects: f.projects, core: { readVideoToolData: () => f.data.read(), getVideoTaskCoordinator: () => coordinator }, workflows: {}, chatText: {}, animation: {} } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
    const before = await f.data.read()
    const result = await read(f.projectId, [{ kind: 'video_task', id: 'actual-video' }])
    expect(result).toEqual([expect.objectContaining({ state: 'available', mediaKind: 'video', mediaUrl: 'hoodmagic-media://artifact/actual-video' })])
    expect(JSON.stringify(result)).not.toContain('supplier.invalid')
    expect(JSON.stringify(result)).not.toContain(f.root)
    expect(await f.data.read()).toEqual(before)
    expect(resolveMediaArtifact).toHaveBeenCalledOnce()
    const foreign = await f.projects.createTask({ operationId: 'foreign-video-owner', projectId: f.projectId, kind: 'chat', title: 'Another real Chat' }) as { workspaceItemId: string }
    // The owning store canonicalizes the two Chat owner fields together. Use
    // real reachable persisted states, preserving that native invariant.
    for (const invalid of [{ ...saved, hidden: true }, { ...saved, conversationId: foreign.workspaceItemId, origin: { kind: 'quick_generate' as const, conversationId: foreign.workspaceItemId } }]) {
      await f.data.transact(data => ({ ...data, tasks: data.tasks.map(item => item.id === saved.id ? invalid : item) }))
      expect(await read(f.projectId, [{ kind: 'video_task', id: 'actual-video' }])).toEqual([expect.objectContaining({ state: 'unavailable' })])
    }
    expect(resolveMediaArtifact).toHaveBeenCalledOnce()
    expect(listTasks).not.toHaveBeenCalled()
  })
})
