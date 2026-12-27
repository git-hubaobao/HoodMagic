import { mkdirSync } from 'node:fs'
import { copyFile, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowEdge, type WorkflowNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { creativeFingerprint } from '../../creative/CreativeStore'
import { CreativeCanvasHistoryService } from '../../creative/tools/CreativeCanvasHistoryService'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { WorkflowRepository } from '../../workflows/workflowRepository'

// From apps/video-tool: pnpm exec vitest run --no-cache src/main/projects/files/HeavyProjectHistory.test.ts
// Main storage latency, not renderer frame timings. The fixture supplies real temporary
// stores, original files, graph publication and a deny-by-default network adapter.
async function isolated() {
  const f = await templateServiceTestFixture(path => {
    const paths = generationStoragePaths(dirname(path))
    mkdirSync(paths.storageRoot)
    return new SqliteGenerationRepository(paths.databasePath)
  })
  const projects = new CreativeProjectService(f.store, f.data, undefined, true)
  const core = { getGenerationStorageRuntime: () => ({ readModel: f.database }), getVideoToolDataDir: () => f.dataDirectory,
    getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library,
    getWorkbenchProjectRuntime: () => f.projects, getVideoAnnotationService: () => ({}) }
  const archive = new CreativeProjectArchive({ core: core as never, workflows: { getWorkflowRepository: () => f.repository } as never,
    projects, dialog: f.dialog as never, animation: {} as never, chatText: {} as never })
  return { ...f, creative: projects, archive, history: new CreativeCanvasHistoryService({ projects, repository: f.repository }) }
}

async function diskBytes(directory: string): Promise<number> {
  let bytes = 0
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isFile()) bytes += (await stat(path)).size
    else if (entry.isDirectory()) bytes += await diskBytes(path)
  }
  return bytes
}

function distribution(samples: number[]) {
  const ordered = [...samples].sort((a, b) => a - b)
  const percentile = (p: number) => ordered[Math.ceil(ordered.length * p) - 1]!
  return { n: samples.length, p50: percentile(.5), p95: percentile(.95), max: percentile(1), samples }
}

// Guards are Main-local CAS identities, not portable document content. All node
// identities, bodies, connection order, positions and editable settings must match.
function digest(graph: WorkflowDocument) {
  return creativeFingerprint({ nodes: graph.nodes.map(n => {
    if (n.type !== 'text_generation') return n
    const { documentGuard: _guard, ...data } = n.data
    return { ...n, data }
  }), edges: graph.edges })
}

it('persists a 500-node board with 400 edges, reverses real Main history after closing SQLite, and opens only the v2 file in a clean domain', async () => {
  const f = await isolated(), profile = f.dataDirectory, destination = join(f.root, 'heavy.hoodcreative')
  const times: Record<string, number[]> = {}, disk: Record<string, number> = {}
  async function measure<T>(name: string, run: () => Promise<T>) {
    const start = performance.now(), value = await run()
    ;(times[name] ??= []).push(Number((performance.now() - start).toFixed(2)))
    return value
  }
  let closed = false
  try {
    const { projectId, sessionId } = await f.creative.createProject({ operationId: 'create', title: 'Heavy fixture', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const { workspaceItemId } = await f.creative.createTask({ projectId, sessionId, operationId: 'board', title: 'Heavy', kind: 'canvas' }) as { workspaceItemId: string }
    const initial = await f.repository.getPrimaryWorkflow(await f.creative.canvasWorkflowOwnerId(workspaceItemId), createCanvasPrimaryWorkflow)
    const workflowId = initial.id
    const command = (commandId: string, expectedGraphRevision: number) => ({ commandId, workflowId, expectedGraphRevision,
      scope: { projectId, sessionId, operationId: commandId } })
    const body = (id: string) => `${id}\n${'Local editable text. '.repeat(16)}`
    const nodes: WorkflowNode[] = [], edges: WorkflowEdge[] = []
    for (let group = 0; group < 100; group++) {
      const x = (group % 10) * 1600, y = Math.floor(group / 10) * 950, source = `doc-${group}-0`
      for (let j = 0; j < 5; j++) {
        const id = `doc-${group}-${j}`
        nodes.push({ id, type: 'text_generation', position: { x: x + (j % 3) * 380, y: y + Math.floor(j / 3) * 410 },
          data: { label: `Document ${id}`, documentText: body(id), prompt: '',
            generationPrompt: '', providerId: '', model: '', temperature: .7, maxTokens: 4096 } })
        if (j > 0) edges.push({ id: `edge-${id}`, sourceNodeId: source, sourceHandle: 'text', targetNodeId: id, targetHandle: 'prompt', order: 0 })
      }
    }
    const seed = await measure('build', () => f.repository.applyCanvasCommand({ commandId: 'seed', workflowId,
      expectedGraphRevision: initial.revision, operations: [{ type: 'add_nodes', nodes }, { type: 'connect_edges', edges }] }))
    const baseline = seed.workflow
    expect(baseline.nodes).toHaveLength(500)
    expect(baseline.edges).toHaveLength(400)
    expect(new Set(baseline.nodes.map(n => n.id)).size).toBe(500)
    const drafts = new Map(seed.nodeIdentityAssignments.map(a => [a.permanentNodeId, a.draftNodeId]))
    expect(drafts.size).toBe(500)
    const textDocuments = baseline.nodes.filter(n => n.type === 'text_generation' && n.data.documentText === body(drafts.get(n.id)!)).length
    expect(textDocuments).toBe(500)
    // The 501st node must fail atomically, not silently shrink the board.
    await expect(f.repository.applyCanvasCommand({ commandId: 'overflow', workflowId, expectedGraphRevision: baseline.revision,
      operations: [{ type: 'add_nodes', nodes: [{ ...nodes[0]!, id: 'overflow' }] }] }))
      .rejects.toMatchObject({ rejection: { stage: 'graph_validation', code: 'canvas_graph_invalid' },
        cause: { message: expect.stringContaining('at most 500 nodes') } })
    expect(await f.repository.getWorkflow(workflowId)).toEqual(baseline)
    disk.initial = await diskBytes(profile)
    const signatures = [digest(baseline)]
    let live = baseline
    const batches = 20, nodesPerBatch = 25
    for (let i = 0; i < batches; i++) {
      const positions = Object.fromEntries(live.nodes.slice(i * nodesPerBatch, (i + 1) * nodesPerBatch).map(n => [n.id, { x: n.position.x + 17, y: n.position.y + 23 }]))
      const moved = await measure('historyWrite', () => f.history.apply({ ...command(`move-${i}`, live.revision), operations: [{ type: 'move_nodes', positions }] }))
      expect(moved.graphRevision).toBe(live.revision + 1)
      expect(moved.changedNodeIds).toHaveLength(nodesPerBatch)
      live = moved.workflow
      signatures.push(digest(live))
    }
    expect(new Set(signatures).size).toBe(batches + 1)
    expect(live.nodes.map(n => n.position)).toEqual(baseline.nodes.map(n => ({ x: n.position.x + 17, y: n.position.y + 23 })))
    disk.afterWrites = await diskBytes(profile)
    const saved = live
    await measure('saveV2', () => f.archive.saveFile({ projectId, operationId: 'save-heavy', destination }))
    disk.afterSave = await diskBytes(profile)
    const fileBytes = (await stat(destination)).size
    expect(fileBytes).toBeGreaterThan(0)
    expect(f.notCalled).not.toHaveBeenCalled()
    await f.close({ preserveFiles: true })
    closed = true

    // Drop the live connection and every service instance used to create the
    // graph. Use the same local profile for native undo (not an imported grant).
    const store = new SqliteGenerationRepository(generationStoragePaths(profile).databasePath)
    try {
      const data = new VideoToolDataStore(join(profile, 'data.json'))
      const projects = new CreativeProjectService(store, data, undefined, true)
      const repository = new WorkflowRepository({ dataDirectory: profile, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
      const history = new CreativeCanvasHistoryService({ projects, repository })
      const read = () => repository.getWorkflow(workflowId)
      live = await measure('reopenedGraphRead', read)
      expect(live).toEqual(saved)
      for (let i = batches - 1; i >= 0; i--) {
        const undo = { ...command(`undo-${i}`, live.revision), sourceOperationId: `move-${i}` }
        const reverted = await measure('historyUndo', () => history.reverse(undo, 'undo'))
        expect(reverted.graphRevision).toBe(live.revision + 1)
        expect(digest(reverted.workflow)).toBe(signatures[i])
        live = reverted.workflow
      }
      expect(live.nodes).toEqual(baseline.nodes)
      expect(live.edges).toEqual(baseline.edges)
      const replay = await measure('undoReplay', () => history.reverse({ ...command(`undo-${batches - 1}`, saved.revision), sourceOperationId: `move-${batches - 1}` }, 'undo'))
      expect(replay.graphRevision).toBe(saved.revision + 1)
      expect(digest(replay.workflow)).toBe(signatures[batches - 1])
      expect(await read()).toEqual(live)
      const redo = await measure('redo', () => history.reverse({ ...command('redo', live.revision), sourceOperationId: 'undo-0' }, 'redo'))
      expect(redo.graphRevision).toBe(live.revision + 1)
      expect(digest(redo.workflow)).toBe(signatures[1])
      const human = await repository.applyCanvasCommand({ commandId: 'manual', workflowId, expectedGraphRevision: redo.graphRevision,
        operations: [{ type: 'move_nodes', positions: { [live.nodes[0]!.id]: { x: 99, y: 98 } } }] })
      for (const revision of [redo.graphRevision, human.graphRevision]) {
        await expect(history.reverse({ ...command(`conflict-${revision}`, revision), sourceOperationId: 'redo' }, 'undo'))
          .rejects.toMatchObject({ code: 'canvas_history_revision_conflict' })
      }
      expect(await read()).toEqual(human.workflow)
      disk.afterUndoRedo = await diskBytes(profile)
    } finally { await store.close() }

    const target = await isolated()
    try {
      const source = join(target.root, 'only-file.hoodcreative')
      await copyFile(destination, source)
      const opened = await measure('openV2', () => target.archive.openFile({ operationId: 'open-heavy', source }))
      expect(opened).toMatchObject({ projectId, imported: true, taskCount: 1 })
      const restored = await target.repository.getWorkflow(workflowId)
      expect(digest(restored)).toBe(signatures[batches])
      expect(restored.nodes).toHaveLength(500)
      expect(restored.edges).toHaveLength(400)
      await expect(target.history.reverse({ ...command('foreign-undo', restored.revision), sourceOperationId: `move-${batches - 1}` }, 'undo'))
        .rejects.toMatchObject({ code: 'canvas_history_missing' })
      expect(await target.repository.getWorkflow(workflowId)).toEqual(restored)
      disk.newProfile = await diskBytes(target.dataDirectory)
      // A clean import must still accept its own new editable history. Undo
      // restores the body, but does not roll back the local CAS counter.
      const nodeId = restored.nodes[0]!.id, documentText = 'Edited after import'
      const edited = await measure('importedTextEdit', () => target.history.apply({ ...command('edit', restored.revision),
        operations: [{ type: 'edit_text_document', nodeId, documentText }] }))
      const node = edited.workflow.nodes.find(n => n.id === nodeId)
      if (node?.type !== 'text_generation' || !node.data.documentGuard) throw new Error('Missing edited document guard')
      expect(node.data.documentText).toBe(documentText)
      const guard = node.data.documentGuard
      const undone = await measure('importedTextUndo', () => target.history.reverse({ ...command('undo-edit', edited.graphRevision), sourceOperationId: 'edit' }, 'undo'))
      expect(undone.graphRevision).toBe(restored.revision + 2)
      expect(digest(undone.workflow)).toBe(signatures[batches])
      expect(undone.workflow.nodes.find(n => n.id === nodeId)).toMatchObject({ data: {
        documentGuard: { instanceId: guard.instanceId, bodyRevision: guard.bodyRevision + 1 } } })
      expect(await target.repository.getWorkflow(workflowId)).toEqual(undone.workflow)
      expect(target.notCalled).not.toHaveBeenCalled()
      console.info('HEAVY_PROJECT_PASS', JSON.stringify({ node: process.version, platform: process.platform,
        nodes: baseline.nodes.length, textDocuments, edges: baseline.edges.length, nodesPerBatch, baselineRevision: baseline.revision,
        baselineContentHash: signatures[0], undoneContentHash: digest(live), importedUndoHash: digest(undone.workflow),
        savedRevision: saved.revision, undoRevision: live.revision, savedContentHash: signatures[batches],
        restoredContentHash: digest(restored), fileBytes, profileBytesAtCheckpoints: disk,
        ms: Object.fromEntries(Object.entries(times).map(([name, samples]) => [name, distribution(samples)])) }))
    } finally { await target.close() }
  } finally {
    if (!closed) await f.close()
    else if (dirname(f.root) === resolve('../../tmp') && f.root.startsWith(join(resolve('../../tmp'), 'hoodmagic-template-services-')))
      await rm(f.root, { recursive: true, force: true })
  }
}, 180_000)
