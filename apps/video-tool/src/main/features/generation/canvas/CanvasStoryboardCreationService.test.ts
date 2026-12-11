import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import { createGenerationDatabaseMigrationPlan } from '../sqlite/SqliteGenerationMigrationPlan'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../sqlite/SqliteGenerationSchema'
import { migrateGenerationDatabaseLifecycle } from '../sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../../../workbench/SqliteWorkbenchDispatcher'
import type { WorkbenchStorePort, WorkbenchStoreRequest } from '../../../workbench/WorkbenchStoreContracts'
import { StoryboardDocumentService } from '../../../workbench/storyboard/StoryboardDocumentService'
import { WorkflowRepository } from '../../../workflows/workflowRepository'
import { CanvasStoryboardCreationService } from './CanvasStoryboardCreationService'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0)) await close() })
async function fixture(workflowOwnerId = 'creation-canvas') {
  const parent = resolve(process.cwd(), '../../tmp/storyboard-canvas-creation')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'case-'))
  const databasePath = join(directory, 'generation.sqlite')
  let db = new DatabaseSync(databasePath), rejectReceipt = false, lostBookReply = false
  const now = () => new Date().toISOString()
  db.exec('PRAGMA foreign_keys=ON')
  migrateGenerationDatabaseLifecycle(db, createGenerationDatabaseMigrationPlan({
    applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
    initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version: 19,
  }), now())
  const store: WorkbenchStorePort = {
    workbench: async <K extends WorkbenchStoreRequest['type']>(request: WorkbenchStoreRequest<K>) => {
      if (request.type === 'updateOperation' && (request.input as { state: string }).state === 'completed' && rejectReceipt)
        throw Error('Injected durable receipt failure')
      db.exec('BEGIN IMMEDIATE')
      try { const result = dispatchWorkbench(db, now, request as never); db.exec('COMMIT'); return result as never }
      catch (error) { db.exec('ROLLBACK'); throw error }
    },
  }
  const documents = new StoryboardDocumentService(store, () => {})
  let repository = new WorkflowRepository({ dataDirectory: directory })
  const initial = await repository.getPrimaryWorkflow(workflowOwnerId)
  const request = { commandId: 'create-one', workspaceItemId: 'creation-canvas', expectedGraphRevision: initial.revision, position: { x: 735, y: -120 }, title: '新分镜本' }
  let stop: (() => void) | undefined
  const wire = () => {
    const service = new CanvasStoryboardCreationService({
      store, workflows: repository,
      documents: { get: documents.get, create: async input => {
        const created = await documents.create(input)
        if (lostBookReply) { lostBookReply = false; throw Error('Injected lost book reply') }
        return created
      } },
      resolveCanvasWorkspace: async id => {
        if (id !== request.workspaceItemId) throw Error('Wrong owner')
        return { workspaceItemId: id, workflowId: initial.id, workflowOwnerId }
      },
    })
    stop?.(); stop = repository.registerCanvasPublicationRecovery(service.recoverBeforeMutation)
    return service
  }
  let service = wire()
  cleanups.push(async () => { stop?.(); db.close(); await rm(directory, { recursive: true, force: true }) })
  const reopen = () => {
    stop?.(); db.close(); db = new DatabaseSync(databasePath); db.exec('PRAGMA foreign_keys=ON')
    repository = new WorkflowRepository({ dataDirectory: directory }); service = wire(); return service
  }
  const graph = () => repository.getWorkflow(initial.id)
  const books = () => documents.list({ limit: 100 })
  return {
    request, initial, graph, books, store, documents, reopen,
    get service() { return service }, get repository() { return repository },
    failReceipt(value: boolean) { rejectReceipt = value }, loseBookReply() { lostBookReply = true },
  }
}

describe('durable Storyboard creation across SQLite and Canvas', () => {
  it('creates one canonical book and permanent node at the exact flow point, including concurrent duplicate calls', async () => {
    const f = await fixture()
    const receipts = await Promise.all(Array.from({ length: 4 }, () => f.service.create(f.request)))
    expect(receipts.every(receipt => JSON.stringify(receipt) === JSON.stringify(receipts[0]))).toBe(true)
    const receipt = receipts[0]!, saved = await f.graph(), list = await f.books()
    expect(list.total).toBe(1)
    expect((await f.documents.get(receipt.bookId)).rows.length).toBeGreaterThan(0)
    expect(saved.nodes.filter(node => node.type === 'storyboard_source')).toEqual([
      expect.objectContaining({ id: receipt.nodeId, position: f.request.position, data: { bookId: receipt.bookId, rowScope: { kind: 'all' } } }),
    ])
    expect(receipt.graphRevision).toBe(f.initial.revision + 1)
    expect(receipt.nodeId).not.toContain('storyboard-source-')
    await expect(f.service.create({ ...f.request, title: 'Different' })).rejects.toMatchObject({ code: 'storyboard_canvas_command_conflict' })
  })
  it.each(['creation-canvas', 'legacy-creation-owner'])('reuses the book when its SQLite reply was lost before the parent checkpoint (owner=%s)', async workflowOwnerId => {
    const f = await fixture(workflowOwnerId); f.loseBookReply()
    await expect(f.service.create(f.request)).rejects.toThrow('lost book reply')
    expect((await f.books()).total).toBe(1)
    expect((await f.graph()).nodes.some(node => node.type === 'storyboard_source')).toBe(false)
    const receipt = await f.reopen().create(f.request)
    expect((await f.books()).total).toBe(1)
    expect((await f.graph()).nodes.filter(node => node.id === receipt.nodeId)).toHaveLength(1)
    expect((await f.graph()).projectId).toBe(workflowOwnerId)
  })
  it('blocks later graph commands and whole-document saves while a committed publication cannot finish', async () => {
    const f = await fixture(); f.failReceipt(true)
    await expect(f.service.create(f.request)).rejects.toMatchObject({ code: 'storyboard_canvas_publication_unknown' })
    const committed = await f.graph(), source = committed.nodes.find(node => node.type === 'storyboard_source')!
    const remove: CanvasCommandEnvelope = { commandId: 'delete-after-failure', workflowId: committed.id, expectedGraphRevision: committed.revision, operations: [{ type: 'remove_nodes', nodeIds: [source.id] }] }
    await expect(f.repository.applyCanvasCommand(remove)).rejects.toThrow('receipt failure')
    await expect(f.repository.saveWorkflow({ workflow: { ...committed, nodes: committed.nodes.filter(node => node.id !== source.id) }, expectedRevision: committed.revision })).rejects.toThrow('receipt failure')
    expect((await f.graph()).revision).toBe(committed.revision)
    f.failReceipt(false)
    await f.repository.applyCanvasCommand(remove)
    const receipt = await f.service.create(f.request)
    expect(receipt.nodeId).toBe(source.id)
    expect(receipt.graphRevision).toBe(committed.revision)
    expect((await f.graph()).nodes.some(node => node.id === source.id)).toBe(false)
    expect((await f.books()).total).toBe(1)
  })
  it('finishes publication before deleting the Canvas and never recreates a deleted node on a cold retry', async () => {
    const f = await fixture(); f.failReceipt(true)
    await expect(f.service.create(f.request)).rejects.toMatchObject({ code: 'storyboard_canvas_publication_unknown' })
    const committed = await f.graph(), source = committed.nodes.find(node => node.type === 'storyboard_source')!
    await expect(f.repository.deletePrimaryWorkflow(f.request.workspaceItemId)).rejects.toThrow('receipt failure')
    expect((await f.graph()).nodes.some(node => node.id === source.id)).toBe(true)
    f.failReceipt(false)
    await f.repository.deletePrimaryWorkflow(f.request.workspaceItemId)
    const empty = await f.repository.getPrimaryWorkflow(f.request.workspaceItemId)
    expect(empty.nodes.some(node => node.id === source.id)).toBe(false)
    for (let index = 0; index < 2; index++) {
      await f.reopen().initialize()
      const receipt = await f.service.create(f.request)
      expect(receipt.nodeId).toBe(source.id)
      expect(receipt.graphRevision).toBe(committed.revision)
      expect((await f.graph()).nodes.some(node => node.id === source.id)).toBe(false)
      expect((await f.books()).total).toBe(1)
    }
  })
  it('recovers startup publication before edits and never revives a subsequently removed node on either cold reopen', async () => {
    const f = await fixture(); f.failReceipt(true)
    await expect(f.service.create(f.request)).rejects.toMatchObject({ code: 'storyboard_canvas_publication_unknown' })
    f.failReceipt(false); await f.reopen().initialize()
    const receipt = await f.service.create(f.request), saved = await f.graph()
    await f.repository.applyCanvasCommand({ commandId: 'undo-creation', workflowId: saved.id, expectedGraphRevision: saved.revision, operations: [{ type: 'remove_nodes', nodeIds: [receipt.nodeId] }] })
    for (let reopen = 0; reopen < 2; reopen++) {
      await f.reopen().initialize()
      await expect(f.service.create(f.request)).resolves.toEqual(receipt)
      expect((await f.graph()).nodes.some(node => node.id === receipt.nodeId)).toBe(false)
      expect((await f.books()).total).toBe(1)
    }
  })
  it('proves a pre-submit failure, keeps the book, then resumes the original operation after restart', async () => {
    const f = await fixture(), original = f.repository.applyCanvasCommand.bind(f.repository)
    f.repository.applyCanvasCommand = async () => { throw Error('Injected before graph submit') }
    await expect(f.service.create(f.request)).rejects.toMatchObject({ code: 'storyboard_canvas_creation_not_committed' })
    expect((await f.books()).total).toBe(1)
    f.repository.applyCanvasCommand = original
    await f.reopen().initialize()
    const receipt = await f.service.create(f.request)
    expect((await f.graph()).nodes.filter(node => node.id === receipt.nodeId)).toHaveLength(1)
    expect((await f.books()).total).toBe(1)
  })
  it('recovers a known graph revision race with a new child attempt without substituting the parent request', async () => {
    const f = await fixture(), original = f.repository.applyCanvasCommand.bind(f.repository)
    let race = true
    f.repository.applyCanvasCommand = async (command, publication) => {
      if (race) {
        race = false
        const current = await f.graph()
        await original({ commandId: 'unrelated-race', workflowId: current.id, expectedGraphRevision: current.revision,
          operations: [{ type: 'move_nodes', positions: { [current.nodes[0]!.id]: { x: 21, y: 31 } } }] })
      }
      return original(command, publication)
    }
    const receipt = await f.service.create(f.request)
    expect(receipt.graphRevision).toBe(f.initial.revision + 2)
    expect((await f.books()).total).toBe(1)
    expect((await f.graph()).nodes[0]!.position).toEqual({ x: 21, y: 31 })
    await expect(f.service.create({ ...f.request, expectedGraphRevision: receipt.graphRevision })).rejects.toMatchObject({ code: 'storyboard_canvas_command_conflict' })
  })
  it('retains its receipt after the 256-entry Canvas journal has rolled over', async () => {
    const f = await fixture(), receipt = await f.service.create(f.request)
    let graph = await f.graph()
    for (let index = 0; index < 258; index++) {
      graph = (await f.repository.applyCanvasCommand({ commandId: 'rollover-' + index, workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'move_nodes', positions: { [graph.nodes[0]!.id]: { x: index + 1, y: 12 } } }] })).workflow
    }
    await expect(f.reopen().create(f.request)).resolves.toEqual(receipt)
    expect((await f.books()).total).toBe(1)
  }, 90000)
  it('rejects a full Canvas before creating a book or parent operation', async () => {
    const f = await fixture()
    const base = await f.graph()
    const template = base.nodes[0]!
    const nodes = Array.from({ length: 500 - base.nodes.length }, (_, index) => ({
      ...structuredClone(template), id: 'full-' + index, position: { x: 0, y: 0 },
    }))
    await f.repository.applyCanvasCommand({ commandId: 'fill-canvas', workflowId: base.id, expectedGraphRevision: base.revision, operations: [{ type: 'add_nodes', nodes }] })
    await expect(f.service.create(f.request)).rejects.toMatchObject({ code: 'storyboard_canvas_capacity_exceeded' })
    expect((await f.books()).total).toBe(0)
  })
  it('rejects malformed intent before book creation', async () => {
    const f = await fixture()
    for (const request of [
      { ...f.request, position: { x: Number.NaN, y: 1 } },
      { ...f.request, expectedGraphRevision: -1 },
      { ...f.request, title: '' },
      { ...f.request, permanentNodeId: 'forged' },
    ]) await expect(f.service.create(request)).rejects.toThrow()
    expect((await f.books()).total).toBe(0)
  })
})
