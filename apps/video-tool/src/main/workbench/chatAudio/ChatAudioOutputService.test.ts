import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ImportedCanvasResultService } from '../projects/ImportedCanvasResultService'
import { CanvasProjectCollector } from '../projects/CanvasProjectCollector'
import { ChatAudioOutputService, chatAudioOutputOperation } from './ChatAudioOutputService'
import { chatAudioFixture, CHAT_AUDIO_FIXTURE_MP3 } from './ChatAudioTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function fixture(withCanvas = true, distinctCanvasOwner = false) {
  const f = await chatAudioFixture({ temporaryDirectory: resolve(process.cwd(), '../..', 'tmp/creative-runtime/native-hosts') }); cleanups.push(() => f.close())
  const exportDirectory = await mkdtemp(join(resolve(f.root, '..'), 'export-target-')); cleanups.push(() => rm(exportDirectory, { recursive: true, force: true }))
  const repository = new WorkflowRepository({ dataDirectory: f.root, assertProjectExists: async (id) => { if (!f.data.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === id)) throw new Error('The original Canvas was deleted') } })
  if (withCanvas) {
    for (const id of ['canvas-A', 'canvas-B']) {
      const owner = distinctCanvasOwner ? `legacy-owner-${id}` : id
      f.data.workspaceItems.push({ id, kind: 'canvas', workflowOwnerId: owner, title: id, sortOrder: f.data.workspaceItems.length, createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z' })
      await repository.getPrimaryWorkflow(owner, (id, now) => ({ ...createPrimaryWorkflow(id, now), nodes: [], edges: [] }))
    }
  }
  let failAfterGraph = false, failCommit = false
  const getCanvas = vi.fn(async (id: string) => { const item = f.data.workspaceItems.find(item => item.id === id); if (item?.kind !== 'canvas') throw new Error('The original Canvas was deleted'); return repository.getWorkflow(createPrimaryWorkflow(item.workflowOwnerId).id) })
  const showSaveDialog = vi.fn(async () => ({ canceled: false, filePath: join(exportDirectory, 'actual-original.mp3') }))
  const build = () => {
    const current = f.current(), originalCall = current.db.workbench.bind(current.db)
    const store: typeof current.db = current.db
    store.workbench = async (request) => {
      if (request.type === 'commitImportedPublication' && failCommit) { failCommit = false; throw new Error('Injected SQL commit failure') }
      return originalCall(request)
    }
    const deps = { dataDirectory: f.root, store, audio: current.service, artifacts: current.artifactStore, library: () => current.library, readData: async () => f.data,
      transactData: async (update: Parameters<ChatAudioOutputService['dependencies']['transactData']>[0]) => { Object.assign(f.data, update(f.data)) }, getCanvas,
      applyCommand: async (command: Parameters<WorkflowRepository['applyCanvasCommand']>[0]) => { const result = await repository.applyCanvasCommand(command); if (failAfterGraph) { failAfterGraph = false; throw new Error('Injected lost graph acknowledgement') } return result },
      dialog: { showSaveDialog }, reportFailure: vi.fn(),
    }
    const output = new ChatAudioOutputService(deps)
    return { output, imported: new ImportedCanvasResultService({ ...deps, managed: current.library.managed, getWorkflow: (id) => repository.getWorkflow(id), getProjection: (id) => current.db.readAtomicProjection(id) }),
      collector: new CanvasProjectCollector({ ...deps, managed: current.library.managed, getWorkflow: (id) => repository.getWorkflow(id), getProjection: (id) => current.db.readAtomicProjection(id), resolveArtifact: async () => undefined, resolveImageArtifact: async () => undefined, resolveVideoTask: async () => undefined, captureInput: async () => { throw new Error('Unexpected attachment in this result-only Canvas') } }),
    }
  }
  let services = build(); cleanups.push(() => services.output.dispose())
  const draft = await f.current().save()
  const accepted = await f.current().service.submit({ commandId: 'output-source', workspaceItemId: 'chat-A', expectedDraftRevision: draft.revision }); await f.current().host.waitForRun(accepted.run.id)
  const view = await f.current().service.message({ workspaceItemId: 'chat-A', messageId: accepted.messageId })
  const target = { workspaceItemId: 'chat-A', messageId: accepted.messageId, runId: accepted.run.id, artifactId: view.generation.activeArtifact!.id }
  return { f, target, repository, getCanvas, exportDirectory, showSaveDialog, current: () => services, failAfterGraph: () => { failAfterGraph = true }, failCommit: () => { failCommit = true },
    restart: async () => { await services.output.dispose(); await f.restart(); services = build(); await f.current().host.recoverOnStartup(); await services.output.recover(); return services },
  }
}

describe('Chat audio original export and portable immutable output publication', () => {
  it('lets a legacy removed message export its original while rejecting all execution and selection changes', async () => {
    const f = await fixture(false), audio = f.f.current().service
    const before = await audio.message({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId })
    await audio.trash({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId, expectedRevision: before.message.revision, operationId: 'legacy-record-fixture' })
    expect(await f.current().output.export(f.target)).toEqual({ cancelled: false })
    expect(await readFile(join(f.exportDirectory, 'actual-original.mp3'))).toEqual(CHAT_AUDIO_FIXTURE_MP3)
    await expect(audio.cancel({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId, runId: f.target.runId, commandId: 'legacy-cancel' })).rejects.toMatchObject({ code: 'chat_audio_message_missing' })
    await expect(audio.retry({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId, runId: f.target.runId, commandId: 'legacy-retry' })).rejects.toMatchObject({ code: 'chat_audio_message_missing' })
    await expect(audio.pin({ ...f.target, commandId: 'legacy-pin', expectedSelectionRevision: before.generation.selection!.revision })).rejects.toThrow()
    await expect(f.current().output.saveToLibrary({ ...f.target, operationId: 'legacy-write', title: 'Disallowed' })).rejects.toThrow()
    expect((await audio.message({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId })).message.deletedAt).toBeTruthy()
    expect(f.f.request).toHaveBeenCalledOnce()
  })
  it('exports the verified original without ever reading or creating a Canvas', async () => {
    const f = await fixture(false)
    expect(await f.current().output.export(f.target)).toEqual({ cancelled: false })
    expect(await readFile(join(f.exportDirectory, 'actual-original.mp3'))).toEqual(CHAT_AUDIO_FIXTURE_MP3)
    expect(f.getCanvas).not.toHaveBeenCalled(); expect(f.f.getWorkflow).not.toHaveBeenCalled(); expect(f.f.request).toHaveBeenCalledOnce()
    expect((await readdir(f.f.root)).some((name) => /workflow|canvas/i.test(name))).toBe(false)
  })
  it('deduplicates library publication, retains an independent original, and does not resurrect a trashed placement', async () => {
    const f = await fixture(false), a = f.f.current()
    await a.library.initialize(); await a.library.sources.sync(true)
    const before = await a.library.list({ scope: { kind: 'local' }, category: 'other' })
    expect(before.total).toBe(1)
    const changed = vi.fn(), stop = a.library.subscribe(changed)
    const request = { ...f.target, operationId: 'save-original', title: 'Saved audio' }
    const first = await f.current().output.saveToLibrary(request)
    expect(await f.current().output.saveToLibrary(request)).toEqual(first)
    const after = await a.library.list({ scope: { kind: 'local' }, category: 'other' })
    expect(after.total).toBe(1); expect(after.items[0]!.entry.id).toBe(first.entryId)
    expect(changed).toHaveBeenCalled(); stop()
    const native = await a.artifactStore.get(f.target.artifactId); await rm(native!.filePath)
    const independent = await a.library.sources.resolveLocal(after.items[0]!.entry)
    expect('filePath' in independent && await readFile(independent.filePath)).toEqual(CHAT_AUDIO_FIXTURE_MP3)
    expect((await a.library.preview(first.entryId, after.items[0]!.placement.id)).mediaUrl).toMatch(/^hoodmagic-workbench:/u)
    await a.library.mutate({ type: 'trash_placements', operationId: 'trash-placement', placementIds: [after.items[0]!.placement.id], expectedRevisions: [after.items[0]!.placement.revision] })
    await f.current().output.saveToLibrary(request)
    expect((await a.library.list({ scope: { kind: 'local' }, category: 'other' })).total).toBe(0)
    expect(f.f.request).toHaveBeenCalledOnce(); expect(f.getCanvas).not.toHaveBeenCalled()
  })
  it('adds exactly one immutable result to the captured Canvas without creating a generation node or local run', async () => {
    const f = await fixture(), workflow = await f.getCanvas('canvas-A'), a = f.f.current()
    const request = { ...f.target, operationId: 'add-canvas', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: workflow.revision }
    const first = await f.current().output.addToCanvas(request)
    expect(await f.current().output.addToCanvas(request)).toEqual(first)
    const after = await f.getCanvas('canvas-A')
    expect(after.nodes).toHaveLength(1); expect(after.nodes[0]).toMatchObject({ id: first.nodeId, type: 'imported_result', data: { mediaKind: 'audio' } })
    expect((await f.getCanvas('canvas-B')).nodes).toHaveLength(0)
    expect((await a.db.readAtomicProjection(after.id)).runs).toHaveLength(0)
    const snapshots = await f.current().imported.list(after.id)
    expect(snapshots).toHaveLength(1)
    const result = await f.current().imported.preview(after.id, { snapshotId: snapshots[0]!.id, outputId: snapshots[0]!.outputs[0]!.id })
    expect(result).toMatchObject({ availability: 'available', mediaKind: 'audio', sizeBytes: CHAT_AUDIO_FIXTURE_MP3.length })
    const portable = await f.current().collector.collect({ workspaceItemId: 'canvas-A', expectedRevision: after.revision, operationId: 'export-canvas-with-chat-original' })
    expect(portable.bundle.canvas.nodes[0]!.type).toBe('imported_result')
    expect(portable.bundle.results).toHaveLength(1); expect(portable.bundle.materials).toHaveLength(1)
    expect(portable.bundle.manifest.externalDependencies).toEqual([])
    expect(JSON.stringify(portable.bundle)).not.toContain('chat-audio-fixture-only')
    expect(f.f.request).toHaveBeenCalledOnce()
    expect((await a.service.message({ workspaceItemId: f.target.workspaceItemId, messageId: f.target.messageId })).message.attemptCount).toBe(1)
  })
  it.each([false, true])('finishes a lost graph acknowledgement after restart without duplication with distinct owner=%s, even after the source Chat is removed', async distinctOwner => {
    const f = await fixture(true, distinctOwner), workflow = await f.getCanvas('canvas-A')
    const request = { ...f.target, operationId: 'crash-after-graph', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: workflow.revision }
    f.failAfterGraph()
    await expect(f.current().output.addToCanvas(request)).rejects.toThrow('lost graph acknowledgement')
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
    expect(await f.current().imported.list(workflow.id)).toEqual([])
    f.f.data.workspaceItems = f.f.data.workspaceItems.filter((item) => item.id !== 'chat-A')
    await f.restart()
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
    expect(await f.current().imported.list(workflow.id)).toHaveLength(1)
    const replay = await f.current().output.addToCanvas(request)
    expect(replay.workspaceItemId).toBe('canvas-A')
    expect((await f.getCanvas('canvas-A')).projectId).toBe(distinctOwner ? 'legacy-owner-canvas-A' : 'canvas-A')
    expect((await f.current().imported.list(workflow.id))[0]).toMatchObject({ workspaceItemId: 'canvas-A', workflowId: workflow.id })
    expect(replay.nodeId).toBe((await f.getCanvas('canvas-A')).nodes[0]!.id)
    expect(f.f.request).toHaveBeenCalledOnce()
    const operation = await f.f.current().db.workbench({ type: 'getOperation', input: { id: chatAudioOutputOperation(request.operationId) } })
    expect(operation?.state).toBe('published')
  })
  it('keeps an SQL publication failure recoverable and retains the exact graph revision request', async () => {
    const f = await fixture(), workflow = await f.getCanvas('canvas-A')
    const request = { ...f.target, operationId: 'crash-before-snapshot-commit', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: workflow.revision }
    f.failCommit()
    await expect(f.current().output.addToCanvas(request)).rejects.toThrow('SQL commit failure')
    await f.restart()
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
    expect(await f.current().imported.list(workflow.id)).toHaveLength(1)
    await expect(f.current().output.addToCanvas({ ...request, targetWorkspaceItemId: 'canvas-B' })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect((await f.getCanvas('canvas-B')).nodes).toHaveLength(0)
  })
  it('does not recreate a deleted Canvas when a graph publication is awaiting SQL acknowledgement', async () => {
    const f = await fixture(), workflow = await f.getCanvas('canvas-A')
    const request = { ...f.target, operationId: 'deleted-target', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: workflow.revision }
    f.failAfterGraph(); await expect(f.current().output.addToCanvas(request)).rejects.toThrow()
    f.f.data.workspaceItems = f.f.data.workspaceItems.filter((item) => item.id !== 'canvas-A')
    await f.restart()
    expect(f.f.data.workspaceItems.some((item) => item.id === 'canvas-A')).toBe(false)
    await expect(f.current().output.addToCanvas(request)).rejects.toMatchObject({ code: 'chat_audio_target_missing' })
    expect((await f.f.current().db.workbench({ type: 'getOperation', input: { id: chatAudioOutputOperation(request.operationId) } }))?.state).toBe('target_deleted')
    expect(f.f.request).toHaveBeenCalledOnce()
  })
  it('rejects stale Canvas targets and forged Chat ownership without touching either document', async () => {
    const f = await fixture(), workflow = await f.getCanvas('canvas-A')
    await expect(f.current().output.addToCanvas({ ...f.target, operationId: 'stale', targetWorkspaceItemId: 'canvas-A', expectedGraphRevision: workflow.revision + 1 })).rejects.toMatchObject({ code: 'canvas_revision_conflict' })
    await expect(f.current().output.saveToLibrary({ ...f.target, workspaceItemId: 'chat-B', operationId: 'forged-source', title: 'No permission to this message' })).rejects.toMatchObject({ code: 'chat_audio_message_missing' })
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(0)
    expect((await f.getCanvas('canvas-B')).nodes).toHaveLength(0)
    expect(f.f.request).toHaveBeenCalledOnce()
  })
})
