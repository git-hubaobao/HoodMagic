import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachEdit } from './AttachEdit'
import { fixture } from './ShotAssemblyFixture'
import { ShotCandidates, type ShotCandidatePorts } from './ShotCandidates'

const cleanup: (() => void | Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks() })

async function setup() {
  const f = await fixture(cleanup)
  const { projects, boardId, workflow, workflows, ports: { projects: edits, assets } } = f
  const { projectId } = await projects.createProject({ operationId: 'create', title: 'Test', creationMode: 'canvas' }) as { projectId: string }
  await projects.moveTask({ operationId: 'claim', workspaceItemId: boardId, projectId, expectedRevision: 0 })
  await projects.commit('animation-owner', {}, [{ kind: 'link', id: 'link', projectId, expectedRevision: 0,
    value: { objectKind: 'animation', objectId: f.adopted.animationId, access: 'write', relation: 'owned' } }], {})
  const request = await f.request(), { editProjectId } = request
  const attached = await attachEdit({ type: 'canvasPlugin', action: 'attach', pluginId: 'editing', boardId, operationId: 'link-timeline',
    expectedRevision: 0, expectedGraphRevision: workflow.revision, id: editProjectId }, workflow.projectId, edits, workflows)
  const runs = new Map<string,GenerationRun>()
  for (const artifact of f.artifacts.values()) {
    const { workflowId, nodeId, runId, createdAt } = artifact
    runs.set(runId, { id: runId, commandId: `generate-${nodeId}`, commandFingerprint: 'test', nodeId, workflowId, mediaKind: 'video',
      owner: { kind: 'canvas', workspaceItemId: boardId, workflowId, nodeId }, purpose: 'generation', status: 'succeeded', revision: 3,
      submissionSequence: 1, inputSnapshot: {}, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: workflow.revision,
      artifactIds: [artifact.id], acceptedAt: createdAt, updatedAt: createdAt, completedAt: createdAt })
  }
  const deps: ShotCandidatePorts = { projectId, projects, workflows, edits, assets,
    core: { readVideoToolData: () => f.data.readStrict(), getWorkbenchLibraryService: () => f.library, resolveVideoGenerationArtifact: f.materializer.resolveArtifact.bind(f.materializer) },
    host: { queries: { getSelection: async (_, id) => f.selections.get(id), getRun: async id => runs.get(id) }, getArtifact: async (_, __, id) => f.artifacts.get(id) } }
  const service = new ShotCandidates(deps)
  const titleIds = (id = boardId) => projects.store.workbench({ type: 'creativeBoardTitles', input: { boardId: id } })
  const list = async () => service.list(boardId, await titleIds())
  return { ...f, newRequest: f.request, titleIds, attached, deps, edits, assets, service, list, runs, request, editProjectId }
}

describe.skipIf(process.platform !== 'win32')('native shot candidate proofs', () => {
  it('proves native adoption and exact board binding, assembles, replays and undoes with no path in the DTO', async () => {
    const f = await setup(), catalog = await f.list()
    expect(await f.titleIds()).toEqual([f.adopted.operationId])
    expect(await f.titleIds('foreign-board')).toEqual([])
    expect(await f.service.list(f.boardId)).toEqual(catalog)
    expect(catalog.titles).toEqual([{ ...f.request.title, nodeId: f.adopted.nodeId, label: 'Title' }])
    expect(catalog.videos).toEqual(f.nodes.map((nodeId, i) => ({ nodeId, label: `Shot ${i+1}`, ...f.shot(i+1) })))
    expect(catalog.edits).toEqual([{ nodeId: f.attached.nodeId, editProjectId: f.editProjectId, label: '三镜', revision: 0 }])
    expect(JSON.stringify(catalog)).not.toMatch(/filePath|:\/\/|locator|provider|\\\\/u)
    const first = await f.service.assemble(f.boardId, f.request)
    expect(first).toMatchObject({ resultingRevision: 5, current: true, duplicate: false })
    expect((await f.list()).edits[0]?.revision).toBe(5)
    const restart = new ShotCandidates({ ...f.deps, edits: f.open() })
    await expect(restart.assemble(f.boardId, f.request)).resolves.toMatchObject({ duplicate: true, receipts: first.receipts })
    await expect(restart.undo(f.boardId, f.request)).resolves.toMatchObject({ resultingRevision: 10 })
    expect((await f.edits.get(f.editProjectId)).sequence.tracks[0]!.clips).toHaveLength(0)
  }, 30_000)

  it('proves a refreshed Unknown title from Main after binding an edit, never from the node status alone', async () => {
    const f = await setup(), { workflows, workflow, boardId, service } = f
    const title = workflow.nodes.find(n => n.id === f.adopted.nodeId)
    if (title?.type !== 'video_asset') throw Error('Expected the adopted title')
    const refresh = async (status: 'Unknown' | 'Failed' | 'Processing', assetUrl = title.data.assetUrl) => {
      const graph = await workflows.getWorkflow(workflow.id)
      return workflows.applyCanvasCommand({ workflowId: graph.id, commandId: `refresh-${graph.revision}`, expectedGraphRevision: graph.revision,
        operations: [{ type: 'replace_nodes', nodes: [{ ...title, data: { ...title.data, status, assetUrl } }] }] })
    }
    const { workflow: refreshed } = await refresh('Unknown')
    expect(refreshed.appliedCanvasCommands?.some(c => c.commandId.startsWith('animation-adopt-') &&
      c.nodeIdentityAssignments?.some(n => n.permanentNodeId === title.id))).toBe(true)
    const catalog = await f.list()
    expect(catalog.titles).toEqual([{ ...f.request.title, nodeId: title.id, label: 'Title' }])
    expect(catalog.videos.map(v => v.nodeId)).toEqual(f.nodes)
    expect(catalog.edits.map(e => e.nodeId)).toEqual([f.attached.nodeId])
    const read = vi.spyOn(f.deps.core, 'readVideoToolData'), data = await f.data.readStrict()
    read.mockResolvedValueOnce({ ...data, assetCache: { ...data.assetCache, items: [] } })
    expect((await f.list()).titles).toEqual([])
    read.mockResolvedValueOnce({ ...data, assetCache: { ...data.assetCache,
      items: data.assetCache.items.map(asset => ({ ...asset, contentHash: '0'.repeat(64) })) } })
    await expect(service.assemble(boardId, f.request)).rejects.toThrow('adoption_changed')
    expect((await f.edits.get(f.editProjectId)).revision).toBe(0)
    await expect(service.assemble(boardId, f.request)).resolves.toMatchObject({ current: true, resultingRevision: 5 })
    await expect(service.undo(boardId, f.request)).resolves.toMatchObject({ current: true, resultingRevision: 10 })
    await refresh('Unknown', 'hoodmagic-media://artifact/other')
    expect((await f.list()).titles).toEqual([])
    for (const status of ['Failed', 'Processing'] as const) {
      await refresh(status)
      expect((await f.list()).titles).toEqual([])
    }
  }, 30_000)

  it('accepts a file-domain title without a legacy link, but not substituted bytes or a bare discovery hint', async () => {
    const f = await setup(), { projects, deps: { projectId } } = f
    await projects.commit('file-fixture', {}, [
      { kind: 'settings', id: 'project-file-root-v2', expectedRevision: 0, value: { projectId } },
      { kind: 'link', id: 'link', projectId, expectedRevision: 1, value: { objectKind: 'animation', objectId: f.adopted.animationId, unlinkedAt: new Date().toISOString() } },
    ], {})
    await projects.commit('hint-only', {}, [], { ...f.adopted, operationId: 'hint-only' })
    expect(await f.titleIds()).toContain('hint-only')
    expect((await f.list()).titles.map(t => t.adoptionId)).toEqual([f.adopted.operationId])
    const { filePath } = await f.library.managed.resolve(f.adopted.contentId)
    const bytes = await readFile(filePath)
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1
    await writeFile(filePath, bytes)
    expect((await f.list()).titles).toEqual([])
    await expect(f.service.assemble(f.boardId, f.request)).rejects.toThrow()
    expect((await f.edits.get(f.editProjectId)).revision).toBe(0)
  }, 30_000)

  it('never admits failed, foreign, unselected or tampered video originals, even if the artifact record survives', async () => {
    const f = await setup(), [a,b,c] = [...f.runs.values()]
    f.runs.set(a!.id, { ...a!, status: 'submission_unknown' })
    f.runs.set(b!.id, { ...b!, owner: { kind: 'canvas', workflowId: b!.workflowId, nodeId: b!.nodeId, workspaceItemId: 'foreign' } })
    f.selections.delete(c!.nodeId)
    expect((await f.list()).videos).toEqual([])
    f.runs.set(a!.id, a!)
    const path = join(f.generated, 'part-1.mp4'), bytes = await readFile(path)
    bytes[bytes.length-1] = bytes[bytes.length-1]! ^ 1
    await writeFile(path, bytes)
    expect((await f.list()).videos).toEqual([])
    await expect(f.service.assemble(f.boardId, f.request)).rejects.toThrow('adoption_changed')
    expect((await f.edits.get(f.editProjectId)).revision).toBe(0)
  }, 30_000)

  it('rejects wrong project/board, unbound documents and animation receipts surviving node removal', async () => {
    const f = await setup()
    const other = await f.projects.createProject({ operationId: 'other', title: 'Other', creationMode: 'canvas' }) as { projectId: string }
    await expect(new ShotCandidates({ ...f.deps, projectId: other.projectId }).list(f.boardId)).rejects.toThrow('scope_invalid')
    await expect(f.service.list('other-board')).rejects.toThrow('scope_invalid')
    await expect(f.service.assemble(f.boardId, await f.newRequest())).rejects.toThrow('scope_invalid')
    expect((await f.service.list(f.boardId, ['unknown'])).titles).toEqual([])
    await f.workflows.applyCanvasCommand({ workflowId: f.workflow.id, commandId: 'remove-adoption', expectedGraphRevision: f.attached.graphRevision,
      operations: [{ type: 'remove_nodes', nodeIds: [f.adopted.nodeId!] }] })
    expect(await f.titleIds()).toEqual([f.adopted.operationId]) // preserved receipt is not a live adoption
    expect((await f.list()).titles).toEqual([])
    await expect(f.service.assemble(f.boardId, f.request)).rejects.toThrow('adoption_changed')
    expect((await f.edits.get(f.editProjectId)).revision).toBe(0)
  }, 30_000)

  it('rechecks the reverse edit binding after native probing; deletion cannot redirect a write', async () => {
    const f = await setup(), prepare = f.assets.importFiles.bind(f.assets)
    vi.spyOn(f.assets, 'importFiles').mockImplementationOnce(async (...args) => {
      const refs = await prepare(...args)
      await f.workflows.applyCanvasCommand({ workflowId: f.workflow.id, commandId: 'remove-edit', expectedGraphRevision: f.attached.graphRevision,
        operations: [{ type: 'remove_nodes', nodeIds: [f.attached.nodeId] }] })
      return refs
    })
    await expect(f.service.assemble(f.boardId, f.request)).rejects.toThrow('scope_invalid')
    expect((await f.list()).edits).toEqual([])
    const intact = await f.open().get(f.editProjectId)
    expect(intact.canvas).toBeUndefined()
    expect(intact.revision).toBe(0)
  }, 30_000)
})
