import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createAcceptedGenerationRun, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import { SqliteGenerationRepositoryRecords } from '../features/generation/sqlite/SqliteGenerationRepositoryRecords'
import { migrateGenerationDatabase } from '../features/generation/sqlite/SqliteGenerationSchema'
import { dispatchWorkbench } from '../workbench/SqliteWorkbenchDispatcher'
import { SqliteWorkbenchOperations } from '../workbench/SqliteWorkbenchOperations'
import { SqliteStoryboardGeneration } from '../workbench/storyboard/SqliteStoryboardGeneration'
import { SqliteStoryboardHistory } from '../workbench/storyboard/SqliteStoryboardHistory'
import { StoryboardCellGenerationService, type StoryboardPreparedInvocation } from '../workbench/storyboard/StoryboardCellGenerationService'
import { StoryboardVersionRetryService } from '../workbench/storyboard/StoryboardVersionRetryService'
import { matchesCanvasRun } from '../workbench/storyboard/StoryboardCanvasOwnership'
import { submitStoryboardCanvasIntent } from './StoryboardCanvasIntent'
import { WorkflowRepository } from './workflowRepository'

const now = () => '2026-10-16T00:00:00.000Z'
const cleanup: (() => void)[] = []
afterEach(() => { for (const close of cleanup.splice(0)) close() })

// Real graph, native preflight, command factory and SQLite. Stop at admission: no provider or network.
class Admission extends SqliteGenerationRepositoryRecords {
  constructor(db: DatabaseSync) { super(db, now) }
  read(id: string) { return this.requireRun(id) }
  accept(run: GenerationRun) {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      this.ensureWorkflow(run.workflowId)
      this.insertRun(run.workflowId, run)
      this.database.exec('COMMIT')
    } catch (error) { this.database.exec('ROLLBACK'); throw error }
  }
}

async function fixture() {
  const root = resolve('../../tmp/main-tests')
  await mkdir(root, { recursive: true })
  const workflows = new WorkflowRepository({ dataDirectory: await mkdtemp(join(root, 'storyboard-intent-')) })
  const workflow = await workflows.getPrimaryWorkflow('board', createCanvasPrimaryWorkflow)
  const board = { workspaceItemId: 'board', workflowId: workflow.id }
  const resolveBoard = vi.fn(async () => board)
  const db = new DatabaseSync(':memory:')
  cleanup.push(() => db.close())
  db.exec('PRAGMA foreign_keys=ON'); migrateGenerationDatabase(db)
  const sql = new SqliteStoryboardGeneration(db, now), history = new SqliteStoryboardHistory(db, now)
  const book = sql.create({ commandId: 'book', title: 'Synthetic' })
  const { bookId, rowId, columnId, cellId } = book.cells.find(c => book.columns.some(k => k.columnId === c.columnId && k.kind === 'image'))!
  const target = { bookId, rowId, columnId, cellId }
  const recipe: StoryboardPreparedInvocation = {
    mediaKind: 'image', inputSnapshot: { prompt: 'Lighthouse', mode: { type: 'text_to_image' } },
    configurationSnapshot: { modelConfigId: 'model-1', providerProfileId: 'provider-1', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
    contextToken: 'context', contentIds: [], diagnostics: [],
    dependencyGuard: { structureRevision: 1, cells: [{ cellId, expectedValueRevision: 0, expectedDraftRevision: 0 }] },
  }
  const request = { commandId: 'cell-generate', target, expectedValueRevision: 0, expectedDraftRevision: 0, expectedContextToken: 'context' }
  const admission = new Admission(db)
  const prepare = vi.fn(async () => recipe)
  const startCanvas = vi.fn(async (command: StartGenerationCommand) => {
    const owner = { kind: 'canvas' as const, workspaceItemId: 'board', workflowId: command.workflowId, nodeId: command.nodeId }
    const run = createAcceptedGenerationRun({ ...command, owner }, 1, { clock: { now }, ids: { nextId: () => `run-${command.commandId}` } })
    admission.accept(run)
    return run
  })
  const queries = { requireRun: async (id: string) => admission.read(id), getRun: async (id: string) => admission.read(id),
    getCommandRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() }
  const preflight = new CanvasGenerationPreflightService({
    getWorkflow: id => workflows.getWorkflow(id), bindings: new CanvasGenerationBindingResolver({ queries }),
    resolveCatalogCapability: async () => ({
      providerId: 'provider-1', modelId: 'model-1', modelConfigId: 'model-1', outputMediaKind: 'image', acceptedInputMediaKinds: [],
      imageSizing: { supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024' },
      executionConfiguration: { providerProfileId: 'provider-1', modelConfigId: 'model-1', capabilities: { text_to_image: true, image_to_image: false, edit: false, variation: false } },
    }),
  })
  const application = new CanvasGenerationApplicationService({ preflight, generationHost: { startCanvas } })
  const store = { workbench: async (call: Parameters<typeof dispatchWorkbench>[2]) => dispatchWorkbench(db, now, call) } as import('../workbench/WorkbenchStoreContracts').WorkbenchStorePort
  const host = { registerRunUpdatedListener: () => () => {}, queries, executionActionsFor: async () => ({}), startStoryboard: vi.fn() } as unknown as import('../features/generation/GenerationRuntimeHost').GenerationRuntimeHost
  const open = () => new StoryboardCellGenerationService({ store, host, prepare, changed: vi.fn(), adopted: vi.fn(), materialize: vi.fn(),
    submitCanvas: submission => submitStoryboardCanvasIntent({ workflows, resolveBoard, application }, submission, async () => []),
  })
  const edit = () => history.apply({ commandId: 'edit', bookId, clientId: 'test', guard: { cells: [{ cellId, expectedDraftRevision: 0 }] },
    operation: { kind: 'saveCellDraft', cellId, draft: { prompt: 'Later', parameters: {}, contextSelections: [], mediaSelections: [] } } })
  const finish = (run: GenerationRun) => {
    const sha256 = 'a'.repeat(64), contentId = sha256 + '.png', artifactId = 'artifact-' + run.id
    new SqliteWorkbenchOperations(db, now).putContent({ id: contentId, sha256, relativePath: 'blobs/' + contentId, mimeType: 'image/png', sizeBytes: 100, contentKind: 'image', originalName: 'image.png', createdAt: now() })
    db.prepare("UPDATE generation_runs SET status='succeeded',completed_at=updated_at WHERE id=?").run(run.id)
    db.prepare("INSERT INTO artifacts(id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,locator_value,content_identity,metadata_json,created_at) VALUES(?,?,?,?,'image','output',0,1,'available','controlled_local',?,?,'{}',?)").run(artifactId, workflow.id, run.id, run.nodeId, contentId, 'sha256:' + sha256, now())
    const version = { versionId: 'version-' + run.id, cellId, origin: 'generation' as const, createdAt: now(), sourceRunId: run.id, sourceArtifactId: artifactId,
      mediaSource: { contentId, mediaKind: 'image' as const, name: 'Generated image', availability: 'available' as const } }
    return { commandId: run.commandId, runId: run.id, target, versions: [version], allowAutoAdopt: true }
  }
  return { db, open, store, host, sql, history, target, request, admission, workflows, board, prepare, startCanvas, resolveBoard, edit, finish }
}

it('submits a single editable native node, preserves the source through reorder and replays from durable history', async () => {
  const f = await fixture(), service = f.open(), { request, target, board, sql } = f
  const [first, second] = await Promise.all([service.start(request), service.start(request)])
  expect(first.runId).toBe(second.runId)
  const run = f.admission.read(first.runId!)
  const graph = await f.workflows.getWorkflow(board.workflowId)
  expect(graph.nodes).toMatchObject([{ id: run.nodeId, type: 'image_generation', data: { prompt: 'Lighthouse', modelConfigId: 'model-1' } }])
  expect(run.owner).toEqual({ kind: 'canvas', ...board, nodeId: run.nodeId })
  const record = sql.getRecord({ commandId: request.commandId, canvasRunId: run.id })!
  expect(record.view.target).toEqual(target)
  expect(matchesCanvasRun(record, run)).toBe(true)
  expect(matchesCanvasRun(record, { ...run, inputSnapshot: { prompt: 'forged' } })).toBe(false)
  expect(sql.getRecord({ commandId: 'wrong', canvasRunId: run.id })).toBeUndefined()
  await service.dispose()
  const reopened = f.open()
  await reopened.initialize()
  expect((await reopened.start(request)).runId).toBe(run.id)
  expect(f.startCanvas).toHaveBeenCalledTimes(1)
  expect(f.host.startStoryboard).not.toHaveBeenCalled()
  const { bookId, rowId, cellId } = target
  f.history.apply({ commandId: 'insert', clientId: 'test', bookId, guard: { structureRevision: 1 }, operation: { kind: 'insertRows', count: 1, afterRowId: rowId } })
  const current = sql.get(bookId)
  f.history.apply({ commandId: 'move', clientId: 'test', bookId, guard: { structureRevision: current.book.structureRevision }, operation: { kind: 'moveRows', rowIds: current.rows.map(r => r.rowId).reverse() } })
  const result = f.finish(run)
  expect(() => sql.candidates({ ...result, versions: [{ ...result.versions[0]!, sourceArtifactId: 'wrong' }] })).toThrow()
  expect(sql.candidates(result).receipt).toBeDefined()
  expect(sql.candidates(result).receipt).toBeUndefined()
  expect(sql.cell(cellId, bookId).valueRevision).toBe(1)
  const retry = new StoryboardVersionRetryService({ store: f.store, host: f.host, library: { initialize: async () => {} },
    catalog: async () => ({ mediaModelConfigs: [{ enabled: true, id: 'model-1', providerConnectionId: 'connection', mediaKind: 'image' }],
      providerConnections: [{ enabled: true, id: 'connection', providerProfileId: 'provider-1' }], providerProfiles: [{ enabled: true, id: 'provider-1' }] }) } as never, reopened)
  const versionId = result.versions[0]!.versionId
  const preview = await retry.preview({ target, versionId })
  const next = await retry.retry({ ...request, commandId: 'historical', versionId, expectedContextToken: preview.contextToken, expectedValueRevision: 1 })
  const retried = f.admission.read(next.runId!)
  expect(retried.nodeId).not.toBe(run.nodeId)
  expect(retried.inputSnapshot).toEqual(run.inputSnapshot)
  expect(f.prepare).toHaveBeenCalledTimes(1)
  expect(sql.candidates(f.finish(retried)).receipt).toBeUndefined()
  expect(sql.cell(cellId, bookId).valueRevision).toBe(1)
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  await reopened.dispose()
})

it.each(['draft', 'delete'])('retains candidates without overwriting the original cell after %s', async change => {
  const f = await fixture(), service = f.open(), { bookId, rowId, cellId } = f.target
  const view = await service.start(f.request)
  if (change === 'draft') f.edit()
  else f.history.apply({ commandId: 'delete', clientId: 'test', bookId, guard: { structureRevision: 1 }, operation: { kind: 'deleteRows', rowIds: [rowId] } })
  const saved = f.sql.candidates(f.finish(f.admission.read(view.runId!)))
  expect(saved.receipt).toBeUndefined()
  expect(saved.view.versionIds).toHaveLength(1)
  expect(f.sql.cell(cellId, bookId, true).valueRevision).toBe(0)
  await service.dispose()
})

it.each(['board', 'draft'])('rejects a changed %s before acceptance', async change => {
  const f = await fixture(), service = f.open()
  f.resolveBoard.mockResolvedValueOnce(f.board).mockImplementationOnce(async () => {
    if (change === 'draft') f.edit()
    return change === 'board' ? { ...f.board, workspaceItemId: 'other' } : f.board
  })
  await expect(service.start(f.request)).rejects.toMatchObject({ code: 'storyboard_input_changed' })
  expect(f.startCanvas).not.toHaveBeenCalled()
  expect(f.sql.getRecord({ target: f.target, commandId: f.request.commandId })?.view.state).toBe('failed')
  await service.dispose()
})

it('rolls back the native run and Canvas scope if the cell changes after preflight but before INSERT', async () => {
  const f = await fixture(), service = f.open()
  const accept = f.admission.accept.bind(f.admission)
  vi.spyOn(f.admission, 'accept').mockImplementationOnce(run => {
    f.edit()
    accept(run)
  })
  try {
    await expect(service.start(f.request)).rejects.toMatchObject({ code: 'storyboard_input_changed' })
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
    expect(f.db.prepare('SELECT id FROM generation_runs WHERE command_id=?').get(f.request.commandId)).toBeUndefined()
    expect(f.db.prepare('SELECT id FROM generation_execution_scopes WHERE id=?').get(f.board.workflowId)).toBeUndefined()
    const record = f.sql.getRecord({ commandId: f.request.commandId, target: f.target })!
    expect(record.view.runId).toBeUndefined()
    expect(record.executionScopeId).not.toBe(f.board.workflowId)
    expect(record.frozenInput).not.toHaveProperty('canvasRunFingerprint')
  } finally { await service.dispose() }
})
