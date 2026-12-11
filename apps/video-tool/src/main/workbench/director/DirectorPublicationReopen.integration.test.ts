import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectorExportRequest } from '../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort, WorkbenchStoreRequest } from '../WorkbenchStoreContracts'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { DirectorExportCoordinator, type DirectorExportIntent } from './DirectorExportCoordinator'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/e03-publication-reopen')
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function isDirectorPublication(request: WorkbenchStoreRequest): request is Extract<AnyWorkbenchStoreRequest, { type: 'publishDirectorOutput' }> {
  return request.type === 'publishDirectorOutput'
}

function publicationFacts(databasePath: string) {
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return {
      sources: db.prepare('SELECT * FROM director_output_sources ORDER BY export_id').all(),
      entries: db.prepare('SELECT id,source_key,source_json FROM workbench_library_entries ORDER BY id').all(),
      placements: db.prepare('SELECT id,entry_id,scope_key FROM workbench_library_placements ORDER BY id').all(),
      content: db.prepare('SELECT id,content_hash FROM workbench_managed_content ORDER BY id').all(),
      operations: db.prepare("SELECT id,fingerprint FROM workbench_operations WHERE kind='director_render' ORDER BY id").all(),
      integrity: db.prepare('PRAGMA integrity_check').all(),
      foreignKeys: db.prepare('PRAGMA foreign_key_check').all(),
    }
  } finally { db.close() }
}

describe('Director publication acknowledgement across all participating native owners closing', () => {
  it('recovers the original committed publication after storage acknowledgement loss without another render or source', async () => {
    const parent = resolve('../../tmp/creative-harness/e03-publication-reopen')
    await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'director-')), databasePath = join(directory, 'generation.sqlite')
    const counts = { renders: 0, publicationCalls: [] as string[], lostAcknowledgements: 0, unavailableAcknowledgementReads: 0 }
    const closes: { owner: string; session: number }[] = []
    const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No model, network, supplier, cloud or user dialog is authorized by this native persistence test.') })
    let sequence = 0
    const open = async (losePublicationReply = false) => {
      const session = ++sequence, database = new SqliteGenerationRepository(databasePath), data = new VideoToolDataStore(join(directory, 'data.json'))
      let publicationCommitted = false
      const store: WorkbenchStorePort = { async workbench(request) {
        // Once the real publication commits, simulate persistence being unavailable
        // for its immediate same-process acknowledgement lookup. No completed state
        // or successful native output is seeded by the fixture.
        if (losePublicationReply && publicationCommitted && request.type === 'getDirectorOutput') {
          counts.unavailableAcknowledgementReads += 1
          throw new Error('Injected storage outage while acknowledging the committed original')
        }
        const result = await database.workbench(request)
        if (isDirectorPublication(request)) {
          counts.publicationCalls.push(request.input.exportId)
          if (losePublicationReply && !publicationCommitted) {
            publicationCommitted = true
            counts.lostAcknowledgements += 1
            throw new Error('Injected reply loss after the real Director output transaction committed')
          }
        }
        return result
      } }
      const library = new WorkbenchLibraryService({ dataDirectory: directory, store,
        readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined,
        listCloudConnections: async () => [], listControlledArtifacts: async () => [...await database.listControlledArtifacts()],
        cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
        dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } })
      await library.initialize()
      const failures: string[] = []
      const director = new DirectorExportCoordinator({ dataDirectory: directory, store, managed: library.managed,
        verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => library.notifyContentPublished(), reportFailure: code => failures.push(code),
        render: async (snapshot, stage, signal, progress) => {
          counts.renders += 1
          signal.throwIfAborted()
          await progress({ state: 'rendering', completedFrames: 1 })
          const originalPath = join(stage, 'original.png'), thumbnailPath = join(stage, 'thumbnail.png')
          await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
          await sharp(originalPath).resize({ width: 80, height: 80, fit: 'inside' }).png().toFile(thumbnailPath)
          await progress({ state: 'verifying', completedFrames: 1 })
          return { originalPath, thumbnailPath }
        } })
      let closed = false
      const close = async () => {
        if (closed) return
        await director.dispose(); closes.push({ owner: 'DirectorExportCoordinator', session })
        await library.dispose(); closes.push({ owner: 'WorkbenchLibraryService/managed readers', session })
        await database.close(); closes.push({ owner: 'SqliteGenerationRepository', session })
        closed = true
      }
      cleanup.push(close)
      return { session, database, data, library, director, failures, close }
    }

    let observed: Record<string, unknown> = { directory }
    try {
      const first = await open(true)
      let part = 0
      const scene = await first.database.workbench({ type: 'createDirectorScene', input: {
        operationId: 'e03-create-director-source', sceneId: 'e03-director-source',
        content: createDirectorSceneContent('Frozen publication source', () => `e03-director-part-${++part}`),
      } })
      const request: DirectorExportRequest = { operationId: 'e03-original-director-export', sceneId: scene.id,
        expectedRevision: scene.revision, shotId: scene.content.activeShotId,
        spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }
      const accepted = await first.director.start(request)
      await vi.waitFor(() => expect(first.failures).toContain('director_publication_acknowledgement_pending'), { timeout: 10000, interval: 20 })
      await first.director.dispose()
      const before = await first.database.workbench({ type: 'getOperation', input: { id: accepted.id } })
      expect(before).toMatchObject({ id: accepted.id, state: 'publishing', publicResult: { id: accepted.id, state: 'publishing' } })
      const intent = before!.privateData as DirectorExportIntent
      expect(intent.originals).toBeDefined()
      const source = await first.database.workbench({ type: 'getDirectorOutput', input: { exportId: accepted.id } })
      expect(source).toMatchObject({ exportId: accepted.id, contentId: intent.originals!.contentId, snapshot: intent.snapshot })
      const original = await first.library.managed.resolve(source!.contentId), bytes = await readFile(original.filePath)
      const thumbnail = await first.library.managed.resolve(intent.originals!.thumbnailId), thumbnailBytes = await readFile(thumbnail.filePath)
      expect(sha(bytes)).toBe(original.content.sha256)
      const beforeFacts = publicationFacts(databasePath)
      expect(beforeFacts.sources).toHaveLength(1); expect(beforeFacts.entries).toHaveLength(1)
      expect(beforeFacts.placements).toHaveLength(1); expect(beforeFacts.operations).toHaveLength(1)
      expect(counts).toMatchObject({ renders: 1, publicationCalls: [accepted.id], lostAcknowledgements: 1 })
      expect(counts.unavailableAcknowledgementReads).toBeGreaterThan(0)

      await first.close()
      await expect(first.database.workbench({ type: 'getOperation', input: { id: accepted.id } })).rejects.toThrow(/closed/iu)
      await expect(first.director.start(request)).rejects.toMatchObject({ code: 'director_runtime_closing' })
      const second = await open()
      expect(second.database).not.toBe(first.database); expect(second.library).not.toBe(first.library)
      expect(second.library.managed).not.toBe(first.library.managed); expect(second.director).not.toBe(first.director)
      expect(second.data).not.toBe(first.data)
      expect(await second.database.workbench({ type: 'getOperation', input: { id: accepted.id } })).toEqual(before)
      expect(publicationFacts(databasePath)).toEqual(beforeFacts)

      await second.director.initialize()
      const recovered = await second.director.get(accepted.id)
      expect(recovered).toMatchObject({ id: accepted.id, state: 'completed', sceneId: scene.id, sceneRevision: scene.revision,
        sceneHash: accepted.sceneHash, contentId: original.content.id, videoSha256: original.content.sha256 })
      expect(await second.director.snapshot(accepted.id)).toEqual(intent.snapshot)
      expect(await second.database.workbench({ type: 'getDirectorOutput', input: { exportId: accepted.id } })).toEqual(source)
      expect((await second.database.workbench({ type: 'getEntry', input: { entryId: recovered.entryId! } }))?.entry.source)
        .toEqual({ kind: 'director_export', exportId: accepted.id })
      expect(await readFile((await second.library.managed.resolve(original.content.id)).filePath)).toEqual(bytes)
      expect(await readFile((await second.library.managed.resolve(thumbnail.content.id)).filePath)).toEqual(thumbnailBytes)
      expect(publicationFacts(databasePath)).toEqual(beforeFacts)
      // Recovery legitimately calls the same idempotent publication once to finish
      // its durable acknowledgement. Count real effects separately from API calls.
      expect(counts.publicationCalls).toEqual([accepted.id, accepted.id])
      expect(new Set(counts.publicationCalls).size).toBe(1); expect(counts.renders).toBe(1)
      for (let poll = 0; poll < 3; poll += 1) {
        expect(await second.director.start(request)).toEqual(recovered)
        expect(await second.director.get(accepted.id)).toEqual(recovered)
      }
      const callsAfterRecovery = structuredClone(counts)
      await second.close()
      const third = await open()
      await third.director.initialize()
      expect(await third.director.start(request)).toEqual(recovered)
      expect(await third.director.list(scene.id)).toEqual([recovered])
      expect(publicationFacts(databasePath)).toEqual(beforeFacts)
      expect(counts).toEqual(callsAfterRecovery); expect(forbidden).not.toHaveBeenCalled()
      observed = { directory, request, accepted, before, source, recovered, facts: beforeFacts,
        original: { id: original.content.id, sha256: sha(bytes), sizeBytes: bytes.length },
        thumbnail: { id: thumbnail.content.id, sha256: sha(thumbnailBytes), sizeBytes: thumbnailBytes.length },
        counts, closes, oldConnectionClosed: true, allParticipatingNativeOwnersRecreated: true,
        distinctPublicationSources: 1, publicationApiCalls: 2, secondCompletedReopenStable: true }
      await third.close()
      await mkdir(output, { recursive: true })
      await writeFile(join(output, 'director-committed-publication-reopen.json'), JSON.stringify({ status: 'Passed',
        boundary: { deterministicNativeServices: 'Passed', actualSqliteAndManagedFiles: 'Passed', productionElectronMain: 'Unrun', packagedUi: 'Unrun', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun',
          details: 'Actual Director admission and output transaction, Library/CAS, normal native service dispose and SQLite close/reopen. Sharp is the local pixel producer; no Electron process or OS crash is claimed.' }, ...observed }, null, 2))
    } catch (error) {
      await mkdir(output, { recursive: true })
      await writeFile(join(output, `director-publication-reopen-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', ...observed, counts, closes, error: String(error), stack: error instanceof Error ? error.stack : undefined }, null, 2))
      throw error
    }
  }, 30000)
})
