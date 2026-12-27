import { createWorkspaceItem } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { resolveCanvasIntentScope } from './CanvasIntentScope'
import { openCanvasAgent } from './openCanvasAgent'

it('keeps standalone board conversations isolated through a reopen and rejects unrelated file scopes', async () => {
  const f = await templateServiceTestFixture()
  try {
    const projects = new CreativeProjectService(f.store, f.data)
    for (const id of ['first', 'second']) {
      await f.data.transact(data => createWorkspaceItem(data, {kind:'canvas',title:'Board'}, {id, createdAt:new Date().toISOString()}).data)
      await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(id), createCanvasPrimaryWorkflow)
    }
    await expect(openCanvasAgent(projects, 'other-file', 'first')).rejects.toThrow()
    await expect(openCanvasAgent(projects, undefined, 'missing')).rejects.toThrow()
    expect(await projects.list('project')).toHaveLength(0)
    const [first, repeated] = await Promise.all([openCanvasAgent(projects, undefined, 'first'), openCanvasAgent(projects, undefined, 'first')])
    expect(repeated).toEqual(first)
    const second = await openCanvasAgent(projects, undefined, 'second')
    expect(second.projectId).not.toBe(first.projectId)
    expect(second.value.sessionId).not.toBe(first.value.sessionId)
    const restored = new CreativeProjectService(f.store, f.data)
    expect(await openCanvasAgent(restored, undefined, 'first')).toEqual(first)
    expect(await restored.list('session')).toHaveLength(2)
    const scope = { projectId:first.projectId!, sessionId:first.value.sessionId!, boardId:'first', selectionRevision:0 }
    await expect(resolveCanvasIntentScope(restored, f.repository, scope)).resolves.toMatchObject({projectId: await projects.canvasWorkflowOwnerId('first')})
    await expect(resolveCanvasIntentScope(restored, f.repository, {...scope, boardId:'second'})).rejects.toThrow()
    await expect(openCanvasAgent(restored, second.projectId, 'first')).rejects.toThrow()
  } finally {
    await f.close()
  }
})

it('isolates a file board’s session and does not replace an archived owner', async () => {
  const f = await templateServiceTestFixture()
  try {
    const projects = new CreativeProjectService(f.store, f.data, undefined, true)
    const {projectId,sessionId} = await projects.createProject({operationId:'new-file',title:'Studio',creationMode:'canvas'}) as {projectId:string;sessionId:string}
    const {workspaceItemId} = await projects.createTask({operationId:'new-board',projectId,sessionId,kind:'canvas',title:'Board'}) as {workspaceItemId:string}
    const agent=await openCanvasAgent(projects, projectId, workspaceItemId)
    expect(agent.value.sessionId).not.toBe(sessionId)
    expect(await openCanvasAgent(projects,projectId,workspaceItemId)).toEqual(agent)
    expect((await projects.get('task',agent.id))?.value.sessionId).toBe(sessionId)
    await projects.updateSession({type:'updateSession',operationId:'archive',expectedRevision:1,sessionId,lifecycle:'archived'})
    expect(await openCanvasAgent(projects,projectId,workspaceItemId)).toEqual(agent)
    expect((await projects.get('task',agent.id))?.value.sessionId).toBe(sessionId)
    expect(await projects.list('session')).toHaveLength(2)
  } finally {
    await f.close()
  }
})
