import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { PluginCatalog, PluginDocument } from '../../shared/plugins/catalog'
import { EditProjectService } from '../editProjects/EditProjectService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { NativeToolbox } from './NativeToolbox'
import { resolveStoryboardBoard } from './StoryboardBoard'
import { executeProductionTool } from '../creative/ProductionTools'

async function fixture() {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const dataDirectory = await mkdtemp(join(tmp, 'toolbox-boards-'))
  onTestFinished(async () => { await rm(dataDirectory, { recursive: true, force: true }) })
  const workflows = new WorkflowRepository({ dataDirectory })
  const ids = ['a','b']
  for (const id of ids) await workflows.getPrimaryWorkflow(id, createCanvasPrimaryWorkflow)
  const tasks = ids.map((id, sortOrder) => ({ id, projectId:'project', value:{ workspaceItemId:id, taskKind:'canvas', phase:'committed', sortOrder } }))
  const links: {projectId:string;value:Record<string,string>}[] = []
  const projects = {
    session: async (id:string) => ({ id, projectId:id === 'other' ? 'elsewhere' : 'project',
      value:{role:'primary', lifecycle:id === 'archived' ? 'archived' : 'active'} }),
    requireProject: async () => ({ id:'project', value:{ title:'Test' } }),
    createTask: async (input: {projectId:string; sessionId:string; title:string}) => {
      expect(input).toMatchObject({projectId:'project',sessionId:'active',kind:'canvas'})
      const id = input.title
      ids.push(id)
      tasks.push({id, projectId:input.projectId,value:{workspaceItemId:id,taskKind:'canvas',phase:'committed',sortOrder:ids.length}})
      return {workspaceItemId:id}
    },
    list: async (kind:string) => kind==='session' ? [{id:'active',value:{role:'primary', lifecycle:'active'}}] : kind==='link' ? links : tasks, canvasWorkflowOwnerId: async (id:string) => id,
    assertTask: async (_:string, id:string) => { expect(ids).toContain(id) },
  }
  const item = { id:'shared', revision:1, title:'Legacy' }
  const create = vi.fn(async () => item)
  const api = {
    getStoryboardBook: async (bookId:string) => ({ book:{bookId} }),
    listStoryboardBooks: async () => ({ total:1, items:[{ ...item, bookId:item.id }] }),
    createStoryboardBook: async () => ({ book:{bookId:item.id} }),
    addStoryboardToCanvas: async (r:{workspaceItemId:string;expectedGraphRevision:number;commandId:string;bookId:string}) => {
      const workflowId = createCanvasPrimaryWorkflow(r.workspaceItemId).id
      const saved = await workflows.applyCanvasCommand({workflowId, commandId:r.commandId, expectedGraphRevision:r.expectedGraphRevision,
        operations:[{type:'add_nodes',nodes:[{id:'source',type:'storyboard_source',position:{x:0,y:0},data:{bookId:r.bookId,rowScope:{kind:'all'}}}]}]})
      return {nodeId:saved.nodeIdentityAssignments[0]?.permanentNodeId,graphRevision:saved.graphRevision}
    },
  }
  const core = {
    readVideoToolData: async () => ({workspaceItems:ids.map(id=>({id,kind:'canvas',title:id})),activeWorkspaceItem:{id:'b'}}),
    getDirectorRuntime: () => ({api:{createDirectorScene:create,listDirectorScenes:async()=>({items:[item]})}}),
    getStoryboardRuntime: () => ({api}),
  }
  const open = (repository: WorkflowRepository, home = false) => new NativeToolbox({
    core, projects, workflows:repository, edits:new EditProjectService(dataDirectory,repository),
    ...(!home ? {projectId:'project'} : {}), filePlugins:['director','editing','storyboard','animation','photocraft'],
    photoEditor: { create, list: async () => [item], get: async (id: string) => { expect(id).toBe(item.id); return item } },
    animation:{ create, listCatalog:async()=>({items:[item]}) },
  } as unknown as ConstructorParameters<typeof NativeToolbox>[0])
  const toolbox = open(workflows)
  const list = (service = toolbox) => service.execute({type:'canvasPlugin',action:'list'}) as Promise<PluginCatalog>
  const graph = (id:string) => workflows.getWorkflow(createCanvasPrimaryWorkflow(id).id)
  const resolveBook = (id:string) => resolveStoryboardBoard(id,'project',projects as never,core as never,workflows)
  const localBook = (id:string) => resolveStoryboardBoard(id,undefined,projects as never,core as never,workflows)
  return { list, graph, toolbox, home:open(workflows,true), create, resolveBook, localBook, links, reopen:()=>open(new WorkflowRepository({dataDirectory})) }
}

it('resolves local storyboard generation by unique owner and source node, never by global focus', async () => {
  const { home, graph, localBook, links } = await fixture()
  const value = { objectKind:'storyboard_book', objectId:'shared', relation:'owned', access:'write' }
  links.push({projectId:'project',value})
  await expect(localBook('shared')).rejects.toThrow(/no longer linked/)
  await home.execute({type:'canvasPlugin',localSessionId:'active',action:'create',pluginId:'storyboard',
    operationId:'book', title:'My storyboard', boardId:'a',expectedGraphRevision:(await graph('a')).revision})
  links.push({projectId:'elsewhere',value:{...value,relation:'reference',access:'read'}})
  await expect(localBook('shared')).resolves.toMatchObject({workspaceItemId:'a'})
  links.push({projectId:'elsewhere',value})
  await expect(localBook('shared')).rejects.toThrow(/owning project/)
})

it.each([true,false])('keeps two independent edits on a newly initialized board and preserves older boards (local %s)', async local => {
  const {home, toolbox, graph, reopen} = await fixture()
  const service = local ? home : toolbox
  const scope = {type:'canvasPlugin', ...(local ? {localSessionId:'active'} : {})} as const
  const request = {...scope, action:'createBoard', title:'c', operationId:'add-board'} as const
  await expect(home.execute({...request, localSessionId:'archived'})).rejects.toThrow()
  await expect(home.execute({type:'canvasPlugin',action:'createBoard',title:'c',operationId:'invalid'})).rejects.toThrow()
  const {board} = await service.execute(request) as {board:PluginCatalog['boards'][number]}
  expect(board.id).toBe('c')
  const create = {...scope,action:'create',pluginId:'editing',title:'Edit',operationId:'first',boardId:board.id,expectedGraphRevision:board.revision} as const
  const first = await service.execute(create) as PluginDocument
  const second = await service.execute({...create,title:'Edit 2',operationId:'second',expectedGraphRevision:first.graphRevision!}) as PluginDocument
  expect(second.id).not.toBe(first.id)
  expect(second.nodeId).not.toBe(first.nodeId)
  expect((await graph('a')).nodes).toHaveLength(0)
  expect((await graph('b')).nodes).toHaveLength(0)
  expect((await graph('c')).nodes).toHaveLength(2)
  const cold = reopen()
  for (const doc of [first,second]) {
    expect(await cold.execute({type:'canvasPlugin',action:'read',pluginId:'editing',id:doc.id}))
      .toMatchObject({id:doc.id,nodeId:doc.nodeId,boardId:'c',title:doc.title})
  }
})

it('allows an admitted local worker to create a native node only on its own board without widening the public catalog', async () => {
  const {home,graph,create} = await fixture()
  const args = { pluginId:'animation', boardId:'a', title:'Animation', expectedGraphRevision:(await graph('a')).revision } as const
  const scoped = (projectId:string) => executeProductionTool({toolbox:home},undefined,'canvas_plugin_create',args,
    {projectId,sessionId:'session',workItemId:'worker',operationId:'node'},new AbortController().signal,async()=>{},false)
  await expect(home.execute({type:'canvasPlugin',action:'create',operationId:'manual',...args})).rejects.toThrow()
  await expect(scoped('other-project')).rejects.toThrow()
  expect(create).not.toHaveBeenCalled()
  expect(await scoped('project')).toMatchObject({phase:'completed',result:{boardId:'a',nodeId:expect.any(String)}})
  expect((await graph('a')).nodes.map(node=>node.type)).toEqual(['animation_source'])
  expect((await graph('b')).nodes).toHaveLength(0)
  expect(create).toHaveBeenCalledOnce()
})

it('limits local sessions and production reads to their project boards across all five tools', async () => {
  const { home, graph, toolbox } = await fixture()
  const scope = {type:'canvasPlugin',localSessionId:'active'} as const
  const list = {...scope,action:'list'} as const
  await expect(toolbox.execute(list)).rejects.toThrow()
  await expect(home.execute({...list,localSessionId:'archived'})).rejects.toThrow()
  expect(await home.execute(list)).toMatchObject({documents:[],activeBoardId:'b'})
  for (const pluginId of ['director','editing','storyboard','animation','photocraft'] as const) {
    const create = {...scope, action:'create', pluginId, operationId:'first-'+pluginId, title:'First',
      boardId:'b',expectedGraphRevision:(await graph('b')).revision} as const
    await expect(home.execute({...create,localSessionId:'other'})).rejects.toThrow()
    const doc = await home.execute(create) as PluginDocument
    expect(doc).toMatchObject({pluginId,boardId:'b',attachable:false,nodeId:expect.any(String)})
    const read = {type:'canvasPlugin',action:'read',pluginId,id:doc.id} as const
    await expect(home.execute({...read,...scope})).resolves.toEqual(doc)
    await expect(home.execute(read,'project')).resolves.toEqual(doc)
    await expect(home.execute({...read,localSessionId:'other'})).rejects.toThrow()
    await expect(home.execute(read,'elsewhere')).rejects.toThrow()
  }
  expect((await home.execute(list) as PluginCatalog).documents).toHaveLength(5)
  expect((await home.execute({...list,localSessionId:'other'}) as PluginCatalog).documents).toEqual([])
})

it('creates native nodes on the selected board and restores ownership from persisted graphs', async () => {
  const {list,graph,toolbox,reopen,resolveBook} = await fixture()
  expect((await list()).activeBoardId).toBe('b')
  for (const pluginId of ['director','editing','storyboard','animation','photocraft'] as const) {
    const boardId = pluginId === 'director' ? 'a' : 'b'
    const expectedGraphRevision = (await graph(boardId)).revision
    const doc = await toolbox.execute({type:'canvasPlugin',action:'create',pluginId,title:'Legacy',operationId:'new-'+pluginId,
      boardId,expectedGraphRevision}) as PluginDocument
    expect(doc).toMatchObject({pluginId,boardId,attachable:false,nodeId:expect.any(String)})
    const cold = reopen()
    expect((await list(cold)).documents).toContainEqual(doc)
    expect(await cold.execute({type:'canvasPlugin',action:'read',pluginId,id:doc.id})).toEqual(doc)
  }
  expect((await graph('a')).nodes.map(n=>n.type)).toEqual(['director_stage'])
  expect((await graph('b')).nodes.map(n=>n.type)).toEqual(['edit_sequence','storyboard_source','animation_source','photocraft_source'])
  expect((await resolveBook('shared')).workspaceItemId).toBe('b')
  expect((await resolveBook('unlinked')).workspaceItemId).toBe('a')
})

it('checks the board before creating and prevents concurrent, repeated and cross-board attachments', async () => {
  const {list,graph,toolbox,create,reopen} = await fixture()
  const request = {type:'canvasPlugin',action:'create',pluginId:'animation',title:'New',operationId:'new',boardId:'a',
    expectedGraphRevision:(await graph('a')).revision} as const
  await expect(toolbox.execute({...request,boardId:'unknown'})).rejects.toThrow()
  await expect(toolbox.execute({...request,expectedGraphRevision:99})).rejects.toThrow()
  expect(create).not.toHaveBeenCalled()
  const legacy = (await list()).documents.find(d=>d.pluginId==='animation')!
  expect(legacy.attachable).toBe(true)
  expect(legacy.boardId).toBeUndefined()
  const attach = {type:'canvasPlugin',action:'attach',pluginId:'animation',id:legacy.id,expectedRevision:legacy.revision,
    boardId:'a',expectedGraphRevision:request.expectedGraphRevision,operationId:'attach'} as const
  const other = {...attach,boardId:'b',operationId:'other'}
  const results = await Promise.allSettled([toolbox.execute(attach),toolbox.execute(other)])
  expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected'])
  const cold = reopen()
  await expect(cold.execute(attach)).resolves.toMatchObject({workspaceItemId:'a'})
  await expect(cold.execute(other)).rejects.toThrow()
  await expect(cold.execute({...attach,operationId:'repeat',expectedGraphRevision:(await graph('a')).revision})).rejects.toThrow()
  expect((await graph('a')).nodes).toHaveLength(1)
  expect((await graph('b')).nodes).toHaveLength(0)
})
