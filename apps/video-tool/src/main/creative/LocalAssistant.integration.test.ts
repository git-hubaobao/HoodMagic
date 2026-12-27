import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { visibleSnapshot } from './HomeToolAgent'
import { startLocalAssistant } from './LocalAssistant'
import { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { PhotoEditorEngine } from '../photo-editor/PhotoEditorEngine'
import { photoPublisher } from '../photo-editor/registerPhotoEditor'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { photoEditorPorts } from './tools/NativePhotoEditor'

it('lists and publishes only the local conversation’s explicitly owned photo document', async () => {
  const f = await templateServiceTestFixture()
  try {
    const projects = new CreativeProjectService(f.store, f.data)
    const start = (operationId:string) => startLocalAssistant(projects, f.repository, {type:'startLocalAssistant',operationId}, false)
    const owner = await start('owner'), other = await start('other')
    const api = new PhotoEditorService({library:f.library,projects,data:f.dataDirectory,dialog:f.dialog as never,
      engine:new PhotoEditorEngine(),publish:photoPublisher(f.library,f.store)})
    const {id} = await api.create({operationId:'create-local-photo',title:'Local poster',width:96,height:96})
    const request = {id,expectedRevision:1,operationId:'publish-local'}
    const authorize = async () => {}
    await expect(api.publishForAgent(request,authorize,owner.projectId)).rejects.toThrow()
    await projects.commit('own-photo',{id},[{kind:'link',id:'photo-link',projectId:owner.projectId,expectedRevision:0,
      value:{objectKind:'photocraft',objectId:id,access:'write',relation:'owned'}}],null)
    const ports = photoEditorPorts(api,projects)
    expect((await ports.listPhotoEditor({scope:{...owner,operationId:'list'}})).items).toMatchObject([{id}])
    expect((await ports.listPhotoEditor({scope:{...other,operationId:'list-other'}})).items).toEqual([])
    await expect(api.publishForAgent(request,authorize,other.projectId)).rejects.toThrow()
    await expect(api.publishForAgent(request,undefined,owner.projectId)).rejects.toThrow()
    expect(await api.publishForAgent(request,authorize,owner.projectId)).toMatchObject({id,revision:1})
  } finally { await f.close() }
})

it('starts a visible home session with an editable board and reopens the same records after a retry or restart', async () => {
  const parent = resolve('../../tmp/creative-local-assistant')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'home-'))
  const open = () => {
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    const projects = new CreativeProjectService(store, new VideoToolDataStore(join(directory, 'data.json')))
    const workflows = new WorkflowRepository({ dataDirectory: directory })
    return { store, projects, workflows }
  }
  const request = { type: 'startLocalAssistant' as const, operationId: 'home-start' }
  let home = open()
  const start = () => startLocalAssistant(home.projects, home.workflows, request, false)
  try {
    await expect(startLocalAssistant(home.projects, home.workflows, request, true)).rejects.toThrow('home window')
    const forged = { ...request, projectId: 'injected' }
    await expect(startLocalAssistant(home.projects, home.workflows, forged, false)).rejects.toThrow('Invalid')
    expect(await home.projects.list('project')).toHaveLength(0)
    const [created, retry] = await Promise.all([start(), start()])
    expect(retry).toEqual(created)
    await home.store.close()
    home = open()
    expect(await start()).toEqual(created)
    const snapshot = visibleSnapshot(await home.projects.snapshot())
    expect(snapshot.projects).toMatchObject([{ id: created.projectId, value: { creationMode: 'canvas', lifecycle: 'active' } }])
    expect(snapshot.sessions).toMatchObject([{ id: created.sessionId, projectId: created.projectId, value: { role: 'primary', messages: [] } }])
    expect(snapshot.tasks).toMatchObject([{ projectId: created.projectId, value: { sessionId: created.sessionId, taskKind: 'canvas', phase: 'committed' } }])
    const owner = await home.projects.canvasWorkflowOwnerId(snapshot.tasks[0]!.value.workspaceItemId)
    expect((await home.workflows.getPrimaryWorkflow(owner)).projectId).toBe(owner)
  } finally { await home.store.close() }
})
