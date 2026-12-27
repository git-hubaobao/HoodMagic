import { expect, it } from 'vitest'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { bindProjectOutputs, projectTexts } from './ProjectLibraryOutputs'

const scope = { kind: 'local' } as const
const outputs = { scope, collection: 'outputs' } as const
async function fixture() {
  const f = await templateServiceTestFixture()
  const p = new CreativeProjectService(f.store, f.data, undefined, true)
  const owner = await p.createProject({ operationId: 'project', title: '同名工程', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  return { ...f, ...owner, p }
}

it('publishes only completed assistant outputs, including new Canvas text and worker answers', () => {
  const projectId = 'p'
  expect(projectTexts(projectId, [
    { kind: 'session', projectId, value: { draft: 'private', messages: [
      {role:'user', text:'input'}, {role:'assistant', status:'running', text:'stream'},
      {role:'assistant', status:'cancelled', text:'cancelled'}, { role:'assistant', text:'final' },
    ] } },
    { kind: 'document', projectId:'other', value:{text:'foreign'} },
    { kind: 'operation', projectId, value:{phase:'completed',canvasAnswer:'worker'} },
    { kind: 'operation', projectId, value:{kind:'canvas_semantic_history',phase:'canvas_applied',action:'apply',
      result:{changedNodeIds:['one'],workflow:{nodes:[{id:'one',type:'prompt',data:{text:'node'}},{id:'two',type:'prompt',data:{text:'unrelated'}}]}}} },
  ]).map(x => x.text)).toEqual(['final','worker','node'])
})

it('isolates same-name file domains while sharing immutable originals across sessions, rename, refresh and trash', async () => {
  const a = await fixture(), b = await fixture()
  try {
    const text = '# 第一镜\n\n  台词  '
    await a.p.appendMessage(a.sessionId,{id:'old',role:'assistant',text},'old')
    for (const f of [a,b]) bindProjectOutputs(f.p, f.projectId, f.library)
    const first = (await a.library.list(outputs)).items[0]!
    expect((await a.library.preview(first.entry.id,first.placement.id)).text).toBe(text)
    expect((await b.library.list(outputs)).total).toBe(0)
    await expect(b.library.preview(first.entry.id,first.placement.id)).rejects.toThrow()
    const other = await a.p.createSession({operationId:'second',title:'第二会话',projectId:a.projectId}) as {sessionId:string}
    await a.p.appendMessage(other.sessionId,{id:'again',role:'assistant',text},'repeat')
    await a.p.appendMessage(other.sessionId,{id:'fresh',role:'assistant',text:'第二会话的产物'},'fresh')
    await a.p.updateProject({operationId:'rename',projectId:a.projectId,expectedRevision:1,title:'新片名'})
    expect((await a.library.status()).project?.title).toBe('新片名')
    await a.library.sources.sync(true)
    expect((await a.library.list(outputs)).total).toBe(2)
    await a.library.mutate({type:'trash_placements',operationId:'trash',placementIds:[first.placement.id],expectedRevisions:[first.placement.revision]})
    await a.library.sources.sync(true)
    expect((await a.library.list(outputs)).total).toBe(1)
    expect((await a.library.list({scope,trash:true})).total).toBe(1)
    const original = await b.library.createText({operationId:'user',title:'Personal',content:text,format:'markdown',folderId:null})
    expect((await b.library.list({scope})).total).toBe(1)
    expect((await b.library.list(outputs)).total).toBe(0)
    await b.store.workbench({type:'syncSources',input:{sources:[{
      creativeOutput:true, source:original.source, createdAt:original.createdAt, title:original.title,
      contentKind:'text', metadata:original, placements:[{scope}],
    }]}})
    expect((await b.library.list(outputs)).items.map(item=>item.entry.id)).toEqual([original.id])
  } finally { await a.close(); await b.close() }
}, 30000)
