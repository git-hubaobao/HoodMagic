import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { allocateProjectExportStage, beginProjectExportStage, projectExportStagePayload } from './ProjectExportStage'
import { libraryRecord } from '../../../shared/workbench/libraryValidation'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasProjectExportRequest } from '../../../shared/workbench/portableProject'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { CanvasProjectExport } from './CanvasProjectExport'
import type { CanvasProjectCollector } from './CanvasProjectCollector'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { assemblePortableProject } from './PortableProjectAssembly'
import { stageProjectContainer } from './ProjectContainerReader'
import { validateStagedPortableProject } from './PortableProjectValidation'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const signal = () => new AbortController().signal
async function fixture(options: { external?: boolean; format?: 'folder' | 'zip' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-export-preflight-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const dataDirectory = join(root, 'profile'), destinationRoot = join(root, 'exports'); await mkdir(dataDirectory); await mkdir(destinationRoot)
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite')); cleanup.push(() => database.close())
  let fail: 'before-complete' | 'after-complete' | undefined
  const store: WorkbenchStorePort = { async workbench(request) {
    const completing = request.type === 'updateOperation' && 'state' in request.input && request.input.state === 'completed'
    if (completing && fail === 'before-complete') { fail = undefined; throw new Error('Injected completion write failure') }
    const value = await database.workbench(request)
    if (completing && fail === 'after-complete') { fail = undefined; throw new Error('Injected completion acknowledgement failure') }
    return value
  } }
  const fixture = await portableProjectTestFixture(dataDirectory, store)
  let bundle = fixture.bundle
  if (options.external) bundle = { ...bundle, manifest: { ...bundle.manifest, externalDependencies: [{ id: 'voice-resource-rebind', kind: 'voice_resource', label: 'Original voice', reason: 'The destination must choose a local voice resource.', references: [{ nodeId: 'node-audio', slot: 'voice' }] }] } }
  const assembled = assemblePortableProject(bundle, fixture.originals)
  const collector = { collect: vi.fn<CanvasProjectCollector['collect']>(async (request) => {
    for (const original of fixture.originals) await store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: request.operationId, referenceId: original.content.id, contentId: original.content.id } })
    return structuredClone(assembled)
  }) }
  const destination = join(destinationRoot, options.format === 'folder' ? `${bundle.manifest.title}.hoodproject` : 'result.hoodproject')
  const dialog = {
    showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: destination })),
    showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [destinationRoot] })),
  }
  const managed = new ManagedContentStore(dataDirectory, store), progress = vi.fn()
  const createExporter = () => new CanvasProjectExport({ dataDirectory, store, managed, capture: collector as unknown as CanvasProjectCollector, dialog, title: async () => bundle.manifest.title, progress })
  const exporter = createExporter()
  const request: CanvasProjectExportRequest = { operationId: 'export-A', workspaceItemId: 'canvas-A', expectedRevision: 7, format: options.format ?? 'zip' }
  const inspectWritten = async () => {
    const staged = await stageProjectContainer(destination, join(root, 'verification'))
    try { return await validateStagedPortableProject(staged) } finally { await staged.dispose() }
  }
  return { root, dataDirectory, destinationRoot, database, store, collector, fixture, assembled, exporter, createExporter, request, dialog, destination, inspectWritten, progress, failNext: (phase: typeof fail) => { fail = phase } }
}

describe('frozen Canvas export preflight and acknowledged publication', () => {
  it('keeps a failed partial capture discoverable without invented counts and releases its retained originals when cancelled', async () => {
    const f = await fixture()
    const capture = f.collector.collect.getMockImplementation()!
    f.collector.collect.mockImplementationOnce(async (request) => { await capture(request); throw new Error('Injected capture interruption before the bundle receipt') })
    await expect(f.exporter.prepare(f.request, signal())).rejects.toThrow('Injected capture interruption')
    expect(await f.exporter.get(f.request.operationId)).toBeUndefined()
    expect(await f.createExporter().pendingCaptures()).toEqual([{ request: f.request, title: f.assembled.bundle.manifest.title, acceptedAt: expect.any(String) }])
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(f.fixture.originals.length)
    await f.createExporter().cancel(f.request.operationId)
    expect(await f.exporter.pendingCaptures()).toEqual([])
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
    for (const original of f.fixture.originals) expect((await readFile(original.filePath)).byteLength).toBe(original.content.sizeBytes)
  })
  it.each(['zip', 'folder'] as const)('recovers an owned %s stage after its writer process terminates without running cleanup', async (format) => {
    const f = await fixture({ format })
    await f.exporter.prepare(f.request, signal())
    const operation = await f.database.workbench({ type: 'getOperation', input: { id: f.request.operationId } })
    if (!operation || !libraryRecord(operation.privateData)) throw new Error('Missing captured operation')
    const stage = await allocateProjectExportStage(operation.id, f.destination, f.dataDirectory)
    await f.database.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: 'writing', privateData: { ...operation.privateData, destination: f.destination, destinationSignature: 'absent', staging: stage }, publicResult: {} } })
    await beginProjectExportStage(stage)
    const unrelated = join(f.destinationRoot, 'keep-unrelated.txt'); await writeFile(unrelated, 'Not an export temporary file')
    const partial = join(stage.directory, '.hoodmagic-project-partial.part')
    const childExit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      // This child owns no user files. SIGKILL terminates only itself after fsync,
      // proving recovery cannot rely on finally or application shutdown hooks.
      const child = spawn(process.execPath, ['-e', "const fs=require('fs');const h=fs.openSync(process.argv[1],'wx');fs.writeSync(h,Buffer.alloc(262144,0x35));fs.fsyncSync(h);process.kill(process.pid,'SIGKILL');", partial], { stdio: 'ignore', windowsHide: true })
      child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal }))
    })
    expect(childExit.code !== 0 || childExit.signal !== null).toBe(true)
    expect((await readFile(partial)).byteLength).toBe(262144)
    const restarted = f.createExporter()
    await restarted.recoverInterrupted()
    expect((await restarted.get(operation.id))?.state).toBe('captured')
    expect(await readdir(f.destinationRoot)).toEqual(['keep-unrelated.txt'])
    expect(await readFile(unrelated, 'utf8')).toBe('Not an export temporary file')
    expect(f.collector.collect).toHaveBeenCalledOnce()
    await restarted.run(f.request, signal())
    expect((await f.inspectWritten()).canvas).toEqual(f.assembled.bundle.canvas)
    expect(await readdir(f.destinationRoot)).toHaveLength(2)
    expect(f.collector.collect).toHaveBeenCalledOnce()
  })
  it.each(['before-complete', 'after-complete'] as const)('startup resolves %s as completed and reclaims its owned stage without rewriting the final archive', async (phase) => {
    const f = await fixture(); f.failNext(phase)
    await expect(f.exporter.run(f.request, signal())).rejects.toThrow('Injected')
    const original = await readFile(f.destination)
    expect((await readdir(f.destinationRoot)).some((name) => name.endsWith('.stage'))).toBe(true)
    await f.createExporter().recoverInterrupted()
    expect((await f.exporter.get(f.request.operationId))?.state).toBe('completed')
    expect(await readFile(f.destination)).toEqual(original)
    expect(await readdir(f.destinationRoot)).toEqual(['result.hoodproject'])
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
  })
  it('does not delete a stage whose ownership marker was changed or publish a forged payload from it', async () => {
    const f = await fixture(); await f.exporter.prepare(f.request, signal())
    const operation = await f.database.workbench({ type: 'getOperation', input: { id: f.request.operationId } })
    if (!operation || !libraryRecord(operation.privateData)) throw new Error('Missing captured operation')
    const staging = await allocateProjectExportStage(operation.id, f.destination, f.dataDirectory)
    await f.database.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: 'writing', privateData: { ...operation.privateData, staging, destination: f.destination, destinationSignature: 'absent' }, publicResult: {} } })
    await beginProjectExportStage(staging)
    await writeFile(join(staging.directory, '.owner.json'), '{"owner":"someone-else"}')
    await writeFile(projectExportStagePayload(staging, 'zip'), 'Unverified replacement')
    await expect(f.createExporter().recoverInterrupted()).rejects.toMatchObject({ code: 'project_export_stage_invalid' })
    expect(await readFile(projectExportStagePayload(staging, 'zip'), 'utf8')).toBe('Unverified replacement')
    expect((await f.database.workbench({ type: 'getOperation', input: { id: operation.id } }))?.state).toBe('writing')
  })
  it.each(['zip', 'folder'] as const)('prepares %s without opening a save dialog and later exports only that frozen revision', async (format) => {
    const f = await fixture({ format })
    const prepared = await f.exporter.prepare(f.request, signal())
    expect(prepared).toMatchObject({ graphRevision: 7, offlineComplete: true, state: 'captured', nodeCount: 6, outputCount: 5 })
    expect(prepared.totalBytes).toBe(f.assembled.entries.reduce((sum, entry) => sum + entry.sizeBytes, 0))
    expect(JSON.stringify(prepared)).not.toContain(f.root)
    expect(f.dialog.showSaveDialog).not.toHaveBeenCalled(); expect(f.dialog.showOpenDialog).not.toHaveBeenCalled()
    // Changes after preflight must not leak into the accepted export snapshot.
    f.collector.collect.mockRejectedValueOnce(new Error('A newer document must not be captured'))
    const exported = await f.exporter.run(f.request, signal())
    expect(exported).toEqual({ cancelled: false, files: prepared.fileCount, bytes: prepared.totalBytes })
    expect(f.collector.collect).toHaveBeenCalledOnce()
    expect((await f.inspectWritten()).canvas).toEqual(f.assembled.bundle.canvas)
    expect((await f.exporter.get(f.request.operationId))?.state).toBe('completed')
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
    expect(await readdir(f.destinationRoot)).toEqual([format === 'zip' ? 'result.hoodproject' : `${f.assembled.bundle.manifest.title}.hoodproject`])
  })
  it('exports available originals and missing records without a separate confirmation', async () => {
    const f = await fixture({ external: true })
    const prepared = await f.exporter.prepare(f.request, signal())
    expect(prepared.offlineComplete).toBe(false)
    expect(prepared.externalDependencies).toHaveLength(1)
    const result = await f.exporter.run(f.request, signal())
    expect(result.cancelled).toBe(false)
    expect(f.dialog.showSaveDialog).toHaveBeenCalledOnce()
    const written = await f.inspectWritten()
    expect(written.manifest.externalDependencies).toEqual(f.assembled.bundle.manifest.externalDependencies)
    expect(written.canvas).toEqual(f.assembled.bundle.canvas)
    expect(written.results).toEqual(f.assembled.bundle.results)
    expect(written.materials).toEqual(f.assembled.bundle.materials)
    expect(written.inputs).toEqual(f.assembled.bundle.inputs)
    expect(written.manifest.files.filter(file => file.path.startsWith('blobs/'))).toEqual(f.assembled.bundle.manifest.files.filter(file => file.path.startsWith('blobs/')))
    expect((await f.exporter.get(f.request.operationId))?.offlineComplete).toBe(false)
  })
  it('does not reinterpret the same export identity as a newer Canvas revision or another format', async () => {
    const f = await fixture(); await f.exporter.prepare(f.request, signal())
    await expect(f.exporter.prepare({ ...f.request, expectedRevision: 8 }, signal())).rejects.toMatchObject({ code: 'operation_conflict' })
    await expect(f.exporter.run({ ...f.request, format: 'folder' }, signal())).rejects.toMatchObject({ code: 'operation_conflict' })
    expect(f.collector.collect).toHaveBeenCalledOnce()
  })
  it.each(['before-complete', 'after-complete'] as const)('recovers %s by verifying the published archive without writing it again', async (phase) => {
    const f = await fixture(); await f.exporter.prepare(f.request, signal()); f.failNext(phase)
    await expect(f.exporter.run(f.request, signal())).rejects.toThrow('Injected')
    const original = await readFile(f.destination)
    const retry = await f.exporter.run(f.request, signal())
    expect(retry.cancelled).toBe(false); expect(await readFile(f.destination)).toEqual(original)
    expect(f.dialog.showSaveDialog).toHaveBeenCalledOnce(); expect(f.collector.collect).toHaveBeenCalledOnce()
    expect((await f.exporter.get(f.request.operationId))?.state).toBe('completed')
  })
  it('does not label an already-published archive cancelled after a failed completion write', async () => {
    const f = await fixture(); f.failNext('before-complete')
    await expect(f.exporter.run(f.request, signal())).rejects.toThrow('Injected')
    const bytes = await readFile(f.destination)
    await f.exporter.cancel(f.request.operationId)
    expect((await f.exporter.get(f.request.operationId))?.state).toBe('completed')
    expect(await readFile(f.destination)).toEqual(bytes)
  })
  it('keeps a user-replaced destination intact instead of overwriting it on retry', async () => {
    const f = await fixture(); f.failNext('before-complete')
    await expect(f.exporter.run(f.request, signal())).rejects.toThrow('Injected')
    await writeFile(f.destination, 'A user replacement after the export')
    await expect(f.exporter.run(f.request, signal())).rejects.toMatchObject({ code: 'project_destination_changed' })
    expect(await readFile(f.destination, 'utf8')).toContain('user replacement')
  })
  it('releases only its own pending roots on explicit cancellation without deleting originals or another snapshot', async () => {
    const f = await fixture(); await f.exporter.prepare(f.request, signal())
    await f.exporter.prepare({ ...f.request, operationId: 'export-B' }, signal())
    await f.exporter.cancel('export-A')
    expect((await f.exporter.get('export-A'))?.state).toBe('cancelled')
    expect((await f.exporter.get('export-B'))?.state).toBe('captured')
    expect(await f.database.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(f.fixture.originals.length)
    await expect(f.exporter.prepare(f.request, signal())).rejects.toMatchObject({ code: 'project_export_cancelled' })
    for (const original of f.fixture.originals) expect((await readFile(original.filePath)).byteLength).toBe(original.content.sizeBytes)
  })
})
