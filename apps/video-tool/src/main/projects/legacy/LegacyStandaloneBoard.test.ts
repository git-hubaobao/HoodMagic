import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createWorkspaceItem } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { verifyProject } from '../files/ProjectFileModel'
import { createLegacyProjectFixture } from '../fixtures/legacyProjectFixture'
import { readLegacyBoards } from './LegacyBoards'
import { LegacyMigration } from './LegacyMigration'
import { captureLegacySource } from './LegacySourceSnapshot'
import { standaloneBoardKey } from './LegacyStandalone'

async function setup(book: 'shared' | 'own' | 'none' = 'none') {
  const f = await createLegacyProjectFixture()
  const { data, item } = createWorkspaceItem(f.data, { kind:'canvas', title:'同名任务' })
  if (item.kind !== 'canvas') throw new Error('Missing canvas fixture')
  item.workflowOwnerId = 'detached-owner'
  f.data = data
  const repository = new WorkflowRepository({ dataDirectory: f.profile })
  const graph = await repository.getPrimaryWorkflow(item.workflowOwnerId, createCanvasPrimaryWorkflow)
  const image: WorkflowImageGenerationNode = { id: 'same-node', type: 'image_generation', position: { x:0, y:0 },
    data: { label:'图', prompt:'独立画板作品', providerProfileId:'', modelConfigId:'offline', size:'1024x1024', quality:'auto',
      outputFormat:'png', count:2, selectedRunId:'independent-image', selectedOutputId:f.data.imageArtifacts[1]!.outputId } }
  graph.nodes.push(image)
  if (book !== 'none') graph.nodes.push({type:'storyboard_source', id:'story',position:{x:300,y:0},
    data:{bookId:book === 'own' ? f.independentBook : f.sharedBook, rowScope:{kind:'all'}}})
  const task = f.data.imageTasks[0]!
  task.request.origin = {kind:'workflow', workflowId:graph.id, nodeId:image.id, runId:'independent-image'}
  task.request.prompt = '独立画板候选'
  const file = getWorkflowFilePath(join(f.profile,'workflows'),graph.id)
  await writeFile(file,JSON.stringify(graph))
  const key = standaloneBoardKey(item.id)
  const root = await mkdtemp(join(dirname(f.profile),'migration-'))
  const publish = async () => {
    const migration = await LegacyMigration.open(root)
    try { return await migration.copy(f,key) } finally { migration.close() }
  }
  return { f, file, key, root, item, graph, publish }
}

it.each(['none','own'] as const)('migrates exactly one selected independent Canvas with original candidates and %s storyboard',async book=>{
  const { f, file, key, root, item, graph, publish } = await setup(book)
  if (book === 'none') await writeFile(getWorkflowFilePath(join(f.profile,'workflows'),f.b.main.graph.id), 'damaged sibling')
  const before = [await readFile(file),await readFile(f.databasePath)]
  const snapshot = await captureLegacySource(f,key)
  expect(snapshot).toMatchObject({ counts:{boards:1, chats:0, books:book === 'own' ? 1 : 0,imageArtifacts:2}, pending:[], issues:[], originalCount:2 })
  expect((await readLegacyBoards(f,key)).boards.map(b=>b.workflow)).toEqual([graph])
  const { destination, receipt } = await publish()
  const staged = await stageProjectContainer(destination, join(root,'cold'))
  try {
    const { payload, boards } = await verifyProject(staged)
    expect(payload.sessions).toMatchObject([{value:{role:'primary',messages:[]}}])
    expect(payload.tasks).toMatchObject([{kind:'canvas',title:item.title,sessionId:payload.sessions[0]!.id}])
    const board = boards.get(receipt.idMap['board:' + item.id]!)!
    expect(board.results[0]!.selectedOutputId).toBe(board.results[0]!.outputs[1]!.id)
    expect(payload.originals.map(o=>o.sha256).sort()).toEqual(f.data.imageArtifacts.map(a=>a.contentHash).sort())
    expect(payload.storyboards?.books.map(b=>b.document.book.bookId)).toEqual(book === 'own' ? [f.independentBook] : [])
    expect(JSON.stringify(payload)).not.toMatch(/private-a|private-b|detached-owner|run-0|run-1/u)
  } finally { await staged.dispose() }
  expect([await readFile(file),await readFile(f.databasePath)]).toEqual(before)
  expect((await publish()).receipt).toEqual(receipt)
}, 30_000)

it('blocks shared storyboard publication and refuses an existing project board even when selected by key',async()=>{
  const { f,key,publish } = await setup('shared')
  expect((await captureLegacySource(f,key)).issues).toEqual([{id:f.sharedBook,reason:'conflicting-book-owner'}])
  await expect(publish()).rejects.toThrow(/conflicting-book-owner/u)
  await expect(captureLegacySource(f,standaloneBoardKey(f.a.main.id))).rejects.toThrow(/conflict/iu)
})

it.each(['task','link','workflow-owner'] as const)('refuses a changed independent owner before publication (%s)',async change => {
  const { f,key,graph,item,publish } = await setup()
  expect((await captureLegacySource(f,key)).issues).toEqual([])
  const db = new DatabaseSync(f.databasePath)
  try {
    if (change === 'task') db.prepare("UPDATE creative_task SET value_json=json_set(value_json,'$.workspaceItemId',?) WHERE value_json->>'workspaceItemId'=?").run(item.id,f.b.main.id)
    if (change === 'link') db.prepare("INSERT INTO creative_link VALUES(?,?,1,?,'2026','2026')").run('other',f.b.projectId,JSON.stringify({objectKind:'workflow',objectId:graph.id,relation:'owned',access:'write'}))
    if (change === 'workflow-owner') item.workflowOwnerId = f.b.main.graph.projectId
  } finally { db.close() }
  await expect(publish()).rejects.toThrow(/conflict/iu)
})
