import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPrimaryWorkflow, validateWorkflowDocument, type WorkflowDocument, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import { atomicWriteJson } from '../persistence/atomicJson'
import { CanvasRecoveryRepository } from './CanvasRecoveryRepository'
import { canvasCommandFingerprint } from './canvasCommandFingerprint'

const directory = resolve(fileURLToPath(new URL('../../../../../tmp/canvas-recovery-confirmation/', import.meta.url)))
const roots: string[] = []
const now = '2026-10-05T07:58:40.836Z'
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (dirname(resolve(root)) !== directory) throw new Error('Recovery test cleanup escaped its fixture directory.')
    await rm(root, { recursive: true, force: true })
  }
})
const sortedRoundtrip = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_key, item: unknown) =>
  item !== null && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
    : item,
))
const video = (workflow: WorkflowDocument): WorkflowVideoGenerationNode => {
  const node = workflow.nodes.find((item) => item.id === 'video-1')
  if (node?.type !== 'video_generation') throw new Error('Video fixture is missing.')
  return node
}
const first = <T,>(items: readonly T[]): T => {
  const item = items[0]
  if (!item) throw new Error('Fixture item is missing.')
  return item
}
async function fixture() {
  await mkdir(directory, { recursive: true })
  const root = await mkdtemp(join(directory, 'owned-copy-'))
  roots.push(root)
  const savedPath = join(root, 'saved-workflow.json')
  let saved: WorkflowDocument = { ...createPrimaryWorkflow('recovery-confirmation', now), revision: 6 }
  const prompt = first(saved.nodes)
  const originalVideo = video(saved)
  originalVideo.data.seed = 0
  originalVideo.data.selectedRunId = 'V1-run'
  originalVideo.data.selection = {
    policy: 'pinned', availability: 'available', hasNewerVersion: false,
    runId: 'V1-run', artifactId: 'V1-artifact', acceptedAt: now,
  }
  saved.nodes.push(
    { ...structuredClone(prompt), id: 'prompt-2' },
    { ...structuredClone(originalVideo), id: 'video-2' },
  )
  saved.edges.push({
    ...structuredClone(first(saved.edges)), id: 'second-edge', sourceNodeId: 'prompt-2', targetNodeId: 'video-2',
    binding: { mode: 'follow_active', sourceNodeId: 'prompt-2' },
  })
  saved.groups = [{ id: 'group-A', name: 'Group A' }, { id: 'group-B', name: 'Group B' }]
  saved.nodes.forEach((node, index) => { node.groupId = index < 2 ? 'group-A' : 'group-B' })
  expect(validateWorkflowDocument(saved)).toEqual({ ok: true })
  await atomicWriteJson(savedPath, saved)
  const getWorkflow = async (id: string): Promise<WorkflowDocument> => {
    const current: WorkflowDocument = JSON.parse(await readFile(savedPath, 'utf8'))
    if (id !== current.id) throw new Error('Missing workflow owner.')
    return current
  }
  const repository = new CanvasRecoveryRepository(root, getWorkflow)
  return {
    root, repository, savedPath, getWorkflow,
    get saved() { return saved },
    async setSaved(value: WorkflowDocument) { saved = value; await atomicWriteJson(savedPath, value) },
    async checkpoint(workflow = saved, sessionId = 'editor-A', draftRevision = 3, baseRevision = saved.revision) {
      expect(validateWorkflowDocument(workflow)).toEqual({ ok: true })
      return repository.checkpoint({ sessionId, draftRevision, baseRevision, workflow })
    },
  }
}

describe('Main confirms only a semantically saved, exact owned recovery copy', () => {
  it('physically removes the old key-order candidate after reopening, without changing Main or another session', async () => {
    const f = await fixture()
    const candidate = sortedRoundtrip(f.saved)
    expect(JSON.stringify(candidate.nodes)).not.toBe(JSON.stringify(f.saved.nodes))
    expect(JSON.stringify(candidate.edges)).not.toBe(JSON.stringify(f.saved.edges))
    const owned = await f.checkpoint(candidate)
    const dirty = structuredClone(f.saved)
    first(dirty.nodes).position.x += 100
    const other = await f.checkpoint(dirty, 'editor-B')
    const savedBytes = await readFile(f.savedPath, 'utf8')
    const otherPath = join(f.repository.directory, `${other.id}.json`)
    const otherBytes = await readFile(otherPath, 'utf8')
    const reopened = new CanvasRecoveryRepository(f.root, f.getWorkflow)

    expect(await reopened.confirm({ ...owned, acknowledgedRevision: 6 })).toBe(true)

    await expect(stat(join(f.repository.directory, `${owned.id}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(f.savedPath, 'utf8')).toBe(savedBytes)
    expect(await readFile(otherPath, 'utf8')).toBe(otherBytes)
    expect((await reopened.list(f.saved.id)).map((copy) => copy.id)).toEqual([other.id])
    expect(await reopened.confirm({ ...owned, acknowledgedRevision: 6 })).toBe(false)
    expect(await readFile(otherPath, 'utf8')).toBe(otherBytes)
  })

  it.each([6, 7])('does not interpret Main-managed command receipts and timestamps as unsaved content at revision %i', async (revision) => {
    const f = await fixture()
    const copy = await f.checkpoint(f.saved)
    await f.setSaved({
      ...structuredClone(f.saved), revision, updatedAt: '2026-10-05T07:58:43.662Z',
      appliedCanvasCommands: [{
        commandId: 'main-receipt', graphRevision: revision, changedNodeIds: ['video-1'], changedEdgeIds: [], appliedAt: now,
      }],
    })
    expect(await f.repository.confirm({ ...copy, acknowledgedRevision: revision })).toBe(true)
    await expect(stat(join(f.repository.directory, `${copy.id}.json`))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  const edits: ReadonlyArray<readonly [string, (workflow: WorkflowDocument) => void]> = [
    ['prompt', (workflow) => { const node = first(workflow.nodes); if (node.type === 'prompt') node.data.text = 'unsaved prompt' }],
    ['position', (workflow) => { first(workflow.nodes).position.x += 1 }],
    ['edge order', (workflow) => { first(workflow.edges).order = 1 }],
    ['edge binding', (workflow) => { delete first(workflow.edges).binding }],
    ['group', (workflow) => { workflow.groups = (workflow.groups ?? []).map((group, index) => index === 0 ? { ...group, name: 'unsaved group' } : group) }],
    ['group membership', (workflow) => {
      const other = workflow.nodes.find((node) => node.id === 'prompt-2')
      if (!other) throw new Error('Second group member is missing.')
      first(workflow.nodes).groupId = 'group-B'
      other.groupId = 'group-A'
    }],
    ['V1 run identity', (workflow) => {
      const node = video(workflow)
      node.data.selectedRunId = 'another-run'
      if (node.data.selection) node.data.selection = { ...node.data.selection, runId: 'another-run' }
    }],
    ['V1 artifact identity', (workflow) => { const node = video(workflow); if (node.data.selection) node.data.selection = { ...node.data.selection, artifactId: 'another-artifact' } }],
    ['viewport', (workflow) => { workflow.viewport.zoom = 2 }],
    ['explicit false', (workflow) => { video(workflow).data.generateAudio = true }],
    ['explicit -1 versus 0', (workflow) => { video(workflow).data.seed = -1 }],
    ['explicit 0 versus absence', (workflow) => { delete video(workflow).data.seed }],
    ['node array order', (workflow) => { workflow.nodes.reverse() }],
    ['edge array order', (workflow) => { workflow.edges.reverse() }],
    ['document name', (workflow) => { workflow.name = 'unsaved name' }],
  ]
  describe.each([6, 7])('with current/acknowledged revision %i', (revision) => {
    it.each(edits)('retains genuine %s differences even when revision increased', async (_label, edit) => {
      const f = await fixture()
      const dirty = structuredClone(f.saved)
      edit(dirty)
      const copy = await f.checkpoint(dirty)
      await f.setSaved({ ...structuredClone(f.saved), revision })
      const path = join(f.repository.directory, `${copy.id}.json`)
      const bytes = await readFile(path, 'utf8')
      expect(await f.repository.confirm({ ...copy, acknowledgedRevision: revision })).toBe(false)
      expect(await readFile(path, 'utf8')).toBe(bytes)
      expect(await f.repository.list(f.saved.id)).toMatchObject([{ ...copy, workflow: dirty }])
    })
  })

  it.each([
    ['different workflow', { workflowId: 'another-workflow' }],
    ['different draft revision', { draftRevision: 2 }],
    ['different content identity', { contentHash: 'b'.repeat(64) }],
  ])('retains the copy for a receipt with %s', async (_label, mismatch) => {
    const f = await fixture()
    const copy = await f.checkpoint()
    const path = join(f.repository.directory, `${copy.id}.json`)
    const bytes = await readFile(path, 'utf8')
    expect(await f.repository.confirm({ ...copy, ...mismatch, acknowledgedRevision: 6 })).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(bytes)
  })

  it.each([5, 7])('refuses an acknowledgement %i outside the saved baseline interval', async (acknowledgedRevision) => {
    const f = await fixture()
    const copy = await f.checkpoint()
    expect(await f.repository.confirm({ ...copy, acknowledgedRevision })).toBe(false)
    expect(await f.repository.list(f.saved.id)).toHaveLength(1)
  })

  it('does not clear a copy belonging to a different current workspace or a future workflow revision', async () => {
    const f = await fixture()
    const copy = await f.checkpoint()
    await f.setSaved({ ...structuredClone(f.saved), projectId: 'other-workspace' })
    expect(await f.repository.confirm({ ...copy, acknowledgedRevision: 6 })).toBe(false)
    expect(await stat(join(f.repository.directory, `${copy.id}.json`))).toBeDefined()
    await f.setSaved({ ...structuredClone(f.saved), projectId: 'recovery-confirmation' })
    const future = await f.checkpoint({ ...structuredClone(f.saved), revision: 7 }, 'future-editor')
    expect(await f.repository.confirm({ ...future, acknowledgedRevision: 6 })).toBe(false)
    expect(await f.repository.list(f.saved.id)).toHaveLength(2)
  })

  it('never lets an old confirmation or retry delete a newer dirty draft of the same session', async () => {
    const f = await fixture()
    const old = await f.checkpoint(sortedRoundtrip(f.saved))
    expect(await f.repository.confirm({ ...old, acknowledgedRevision: 6 })).toBe(true)
    const dirty = structuredClone(f.saved)
    first(dirty.nodes).position.x += 100
    const newer = await f.checkpoint(dirty, 'editor-A', 4)
    const path = join(f.repository.directory, `${newer.id}.json`)
    const bytes = await readFile(path, 'utf8')
    expect(newer.id).toBe(old.id)
    expect(await f.repository.confirm({ ...old, acknowledgedRevision: 6 })).toBe(false)
    expect(await f.repository.confirm({ ...old, acknowledgedRevision: 6 })).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(bytes)
    expect(await f.repository.list(f.saved.id)).toMatchObject([{ ...newer, workflow: dirty }])
  })

  it('serializes a delayed old confirmation with a concurrently checkpointed newer dirty copy', async () => {
    const f = await fixture()
    const old = await f.checkpoint(sortedRoundtrip(f.saved))
    let started!: () => void
    let release!: () => void
    const reading = new Promise<void>((resolve) => { started = resolve })
    const continueRead = new Promise<void>((resolve) => { release = resolve })
    const delayed = new CanvasRecoveryRepository(f.root, async (id) => {
      started()
      await continueRead
      return f.getWorkflow(id)
    })
    const confirming = delayed.confirm({ ...old, acknowledgedRevision: 6 })
    await reading
    const dirty = structuredClone(f.saved)
    first(dirty.nodes).position.x += 100
    const checkpointing = f.checkpoint(dirty, 'editor-A', 4)
    release()
    expect(await confirming).toBe(true)
    const newer = await checkpointing
    const path = join(f.repository.directory, `${newer.id}.json`)
    const bytes = await readFile(path, 'utf8')
    expect(await f.repository.confirm({ ...old, acknowledgedRevision: 6 })).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(bytes)
    expect(await f.repository.list(f.saved.id)).toMatchObject([{ ...newer, workflow: dirty }])
  })
})

describe('Main allocated node identity recovery confirmation',()=>{
 it.each([{dirty:false,matching:true},{dirty:true,matching:true},{dirty:false,matching:false}])('only confirms a matching allocation without later edits: %j',async ({dirty,matching})=>{
   const f=await fixture()
   const draftNode={...structuredClone(first(f.saved.nodes)),id:'draft-prompt-99'}
   const draft={...structuredClone(f.saved),nodes:[...f.saved.nodes,draftNode]}
   const envelope={commandId:'allocate-prompt',workflowId:draft.id,expectedGraphRevision:f.saved.revision,operations:[{type:'add_nodes' as const,nodes:[draftNode]}]}
   const workflow=structuredClone(draft)
   if(dirty)workflow.nodes.at(-1)!.position.x+=50
   const receipt=await f.repository.checkpoint({sessionId:'allocation-session',draftRevision:1,baseRevision:f.saved.revision,workflow,pendingCommand:{envelope,target:draft}})
   const saved={...draft,revision:f.saved.revision+1,nodes:draft.nodes.map(node=>node.id===draftNode.id?{...node,id:'prompt-99'}:node),appliedCanvasCommands:[{commandId:envelope.commandId,payloadFingerprint:matching?canvasCommandFingerprint(envelope):'another-payload',graphRevision:f.saved.revision+1,changedNodeIds:['prompt-99'],changedEdgeIds:[],nodeIdentityAssignments:[{draftNodeId:draftNode.id,permanentNodeId:'prompt-99'}],appliedAt:now}]}
   await f.setSaved(saved)
   expect(await f.repository.confirm({...receipt,acknowledgedRevision:saved.revision})).toBe(!dirty&&matching)
   expect(await f.repository.list(saved.id)).toHaveLength(dirty||!matching?1:0)
 })
})
