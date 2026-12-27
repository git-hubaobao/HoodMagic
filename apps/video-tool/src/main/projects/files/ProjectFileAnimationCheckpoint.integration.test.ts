import { patchSceneFiles } from '../../../shared/animation/remotionProject'
import { mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { projectAgentSession, visibleSnapshot } from '../../creative/HomeToolAgent'
import { walkingDuck } from '../../../shared/animation/walkingDuck'
import { createAnimationContent, withRemotionScene } from '../../../shared/animation/model'
import { animationSourceHash } from '../../animation/SqliteAnimationStore'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { collectProjectFileAnimations } from './ProjectFileAnimations'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })
async function isolated() {
  const f = await templateServiceTestFixture(path => {
    const storage = generationStoragePaths(dirname(path))
    mkdirSync(storage.storageRoot, { recursive: true })
    return new SqliteGenerationRepository(storage.databasePath)
  })
  cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { getGenerationStorageRuntime: () => ({ readModel: f.database }), getVideoToolDataDir: () => f.dataDirectory,
    getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library,
    getWorkbenchProjectRuntime: () => f.projects, getVideoAnnotationService: () => ({}) }
  const archive = new CreativeProjectArchive({ core: core as never, workflows: { getWorkflowRepository: () => f.repository } as never,
    projects, dialog: f.dialog as never, animation: {} as never, chatText: {} as never })
  return { ...f, archive, creative: projects }
}

it.each([false,true])('restores the editable scene and only its own agent draft in the original and the independent copy (project %s)',async(multi)=>{
  const f=await isolated(), animationId='walking-duck'
  const parent=await f.creative.createProject({operationId:'new',title:'Animation',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const board=await f.creative.createTask({...parent,operationId:'board',kind:'canvas',title:'Canvas'}) as {workspaceItemId:string}
  await f.repository.getPrimaryWorkflow(board.workspaceItemId,createCanvasPrimaryWorkflow)
  const content=withRemotionScene(createAnimationContent('Duck','blank',key=>key),multi ? patchSceneFiles('',[{path:'index.tsx',source:'export {default} from "./Scene"'},{path:'Scene.tsx',source:walkingDuck+'\nexport default Scene'}]) : walkingDuck)
  await f.store.workbench({type:'animationCall',input:{type:'create',input:{operationId:'create',animationId,content}}})
  const scope=await projectAgentSession(f.creative,parent.projectId,{kind:'animation',id:animationId},'Duck')
  const session=await f.creative.session(scope.sessionId)
  await f.creative.commit('draft',{scope},[{kind:'session',id:session.id,projectId:parent.projectId,expectedRevision:session.revision,
    value:{...session.value,draft:'Walk faster'}}],null)
  for(const copy of [false,true]){
    const g=await isolated(),op=copy?'copy':'save'
    const input={projectId:parent.projectId,operationId:op,destination:join(f.root,op+'.hoodcreative')}
    if(copy)await f.archive.saveCopy(input);else await f.archive.saveFile(input)
    await g.archive.openFile({operationId:'open',source:input.destination})
    const snapshot=await g.creative.snapshot(), doc=(await collectProjectFileAnimations(g.store)).documents[0]!
    expect(doc.content).toEqual(content)
    expect(visibleSnapshot(snapshot).sessions.map(s=>s.value.draft)).toEqual([''])
    const restored=await projectAgentSession(g.creative,snapshot.projects[0]!.id,{kind:'animation',id:doc.id},'Duck')
    expect((await g.creative.session(restored.sessionId)).value.draft).toBe('Walk faster')
    expect(restored.sessionId===scope.sessionId).toBe(!copy)
  }
},20000)

it('opens v2 save and copy from the file alone, with one shared source, historical bytes and a rebound publication', async () => {
  const f = await isolated(), animationId = 'animation-source', at = new Date().toISOString()
  const parent = await f.creative.createProject({ operationId: 'new', title: 'Animation file', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const image = async (color: string) => {
    const file = join(f.root, `${color}.png`)
    await sharp({ create: { width: 16, height: 16, channels: 3, background: color } }).png().toFile(file)
    return (await f.library.managed.importFile(file)).content
  }
  const old = await image('red'), output = await image('blue')
  const first = { ...createAnimationContent('First', 'title', key => key), source: 'throw new Error("inert")',
    assets: [{ id: 'old', contentId: old.id, mimeType: old.mimeType, sha256: old.sha256, name: old.originalName }] }
  await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'create', animationId, content: first } } })
  const [entry] = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: output.id },
    contentKind: 'image', title: 'Old render', createdAt: at, metadata: { availability: 'available' }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
  await f.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'local-only', render: {
    id: 'render', animationId, sourceRevision: 1, sourceHash: animationSourceHash(first.source), snapshot: first, environment: 'legacy',
    format: 'png', frame: 0, state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: output.id, entryId: entry!.entry.id, createdAt: at, updatedAt: at,
  } } } })
  await f.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: 'animation-output:render', referenceId: 'original', contentId: output.id } })
  const current = createAnimationContent('New', 'remotion-title', key => key)
  await f.store.workbench({ type: 'animationCall', input: { type: 'save', input: { operationId: 'update', animationId, expectedRevision: 1, content: current } } })
  for (const index of [1,2]) {
    const task = await f.creative.createTask({ ...parent, operationId: `board-${index}`, title: 'Board', kind: 'canvas' }) as { workspaceItemId: string }
    await f.repository.getPrimaryWorkflow(task.workspaceItemId, (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [{
      id: 'same-node', type: 'animation_source', position: { x: 10, y: 20 }, data: { label: 'Shared', documentId: animationId, sourceRevision: index },
    }] }))
  }
  for (const copy of [false,true]) {
    const g = await isolated(), operationId = copy ? 'copy' : 'save', destination = join(f.root, `${operationId}.hoodcreative`)
    const input = { projectId: parent.projectId, operationId, destination }
    if (copy) await f.archive.saveCopy(input); else await f.archive.saveFile(input)
    const source = join(g.root, 'only.hoodcreative')
    await writeFile(source, await readFile(destination))
    await g.archive.openFile({ operationId: 'open', source })
    const a = await collectProjectFileAnimations(g.store)
    expect(a.documents).toHaveLength(1)
    const doc = a.documents[0]!
    expect(doc.id === animationId).toBe(!copy)
    expect(doc.content).toEqual(current)
    expect(a.versions.map(v => v.content)).toEqual([first,current])
    expect(a.renders[0]).toMatchObject({ snapshot: first, animationId: doc.id, sourceRevision: 1, contentId: output.id })
    expect(a.renders[0]!.entryId).not.toBe(entry!.entry.id)
    for (const id of [old.id,output.id]) expect((await g.library.managed.resolve(id)).content.sha256).toBe(id.split('.')[0])
    const data = await g.data.read()
    expect(data.workspaceItems).toHaveLength(2)
    for (const item of data.workspaceItems) {
      const board = await g.repository.getWorkflow(createCanvasPrimaryWorkflow(item.id, at).id)
      expect(board.nodes[0]).toMatchObject({ type: 'animation_source', data: { documentId: doc.id } })
    }
    expect(g.notCalled).not.toHaveBeenCalled()
  }
  // The red image is no longer on the live document. Corrupt its managed bytes
  // without changing their length; even then a save must leave the prior file intact.
  const destination = join(f.root, 'save.hoodcreative'), saved = await readFile(destination)
  const { filePath } = await f.library.managed.resolve(old.id)
  await writeFile(filePath, Buffer.alloc(old.sizeBytes))
  await expect(f.archive.saveFile({ projectId: parent.projectId, operationId: 'corrupt-history', destination })).rejects.toThrow()
  expect(await readFile(destination)).toEqual(saved)
  expect(f.notCalled).not.toHaveBeenCalled()
}, 20000)
