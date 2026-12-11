import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationRenderRequest } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort, WorkbenchStoreRequest } from '../workbench/WorkbenchStoreContracts'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { AnimationService } from './AnimationService'
import { createAnimationManagedAssets } from './AnimationManagedAssets'
import { freezeAnimationEnvironment } from './AnimationEnvironmentSnapshot'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/e03-publication-reopen')
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function isSourceSynchronization(request: WorkbenchStoreRequest): request is Extract<AnyWorkbenchStoreRequest, { type: 'syncSources' }> {
  return request.type === 'syncSources'
}
type Failure = 'before_succeeded_commit' | 'after_succeeded_commit_ack_loss'
const environment = () => freezeAnimationEnvironment({ version: 1,
  compiler: { name: 'typescript', version: '5.8.3' },
  renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'local-persistence-fixture', chromium: 'deterministic-pixels', platform: 'win32', arch: 'x64' },
  encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'unused-PNG-persistence-fixture', sha256: 'a'.repeat(64) },
  fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })

function publicationFacts(databasePath: string) {
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return {
      renders: db.prepare('SELECT id,animation_id,request_fingerprint FROM animation_renders ORDER BY id').all(),
      entries: db.prepare('SELECT id,source_key,source_json FROM workbench_library_entries ORDER BY id').all(),
      placements: db.prepare('SELECT id,entry_id,scope_key FROM workbench_library_placements ORDER BY id').all(),
      content: db.prepare('SELECT id,content_hash FROM workbench_managed_content ORDER BY id').all(),
      roots: db.prepare('SELECT owner_kind,owner_id,reference_id,content_id FROM workbench_content_roots ORDER BY owner_kind,owner_id,reference_id').all(),
      integrity: db.prepare('PRAGMA integrity_check').all(), foreignKeys: db.prepare('PRAGMA foreign_key_check').all(),
    }
  } finally { db.close() }
}

describe('real Animation publication before terminal persistence across all participating native owners closing', () => {
  it.each<Failure>(['before_succeeded_commit', 'after_succeeded_commit_ack_loss'])(
    'preserves the original render and published bytes after %s without rerendering or replacing its identity', async failure => {
      const parent = resolve('../../tmp/creative-harness/e03-publication-reopen')
      await mkdir(parent, { recursive: true })
      const directory = await mkdtemp(join(parent, `animation-${failure}-`)), databasePath = join(directory, 'generation.sqlite')
      const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#247860' } }).png().toBuffer()
      const rgba = await sharp(png).raw().toBuffer()
      const counts = { frameProducers: 0, frames: 0, producerDisposals: 0, environmentCaptures: 0, assetsPublishes: 0,
        librarySourcePublications: 0, succeededWriteAttempts: 0, terminalCorrectionAttempts: 0 }
      const closes: { owner: string; session: number }[] = []
      const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No model, supplier, network, cloud or user dialog is authorized by this native persistence test.') })
      let sequence = 0
      let published: { contentId: string; entryId: string; previewUrl: string } | undefined
      const open = async (injectFailure = false) => {
        const session = ++sequence, database = new SqliteGenerationRepository(databasePath), data = new VideoToolDataStore(join(directory, 'data.json'))
        const store: WorkbenchStorePort = { async workbench(request) {
          const result = await database.workbench(request)
          if (isSourceSynchronization(request) && request.input.sources.some(source => source.source.kind === 'managed_file')) counts.librarySourcePublications += 1
          return result
        } }
        const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
        const library = new WorkbenchLibraryService({ dataDirectory: directory, store,
          readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined,
          listCloudConnections: async () => [], listControlledArtifacts: async () => [...await database.listControlledArtifacts()],
          cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
        await library.initialize()
        const nativeAssets = createAnimationManagedAssets({ library, store, dialog, dataDirectory: directory })
        const animation = new AnimationService({ directory: join(directory, 'animation'),
          persistence: { async execute(request) {
            if (injectFailure && request.type === 'renderPut' && request.input.render.state === 'succeeded') {
              counts.succeededWriteAttempts += 1
              expect(published).toBeDefined()
              if (failure === 'before_succeeded_commit') throw new Error('Injected terminal persistence outage before succeeded commit')
              await store.workbench({ type: 'animationCall', input: request })
              throw new Error('Injected acknowledgement loss after succeeded commit')
            }
            if (injectFailure && published && request.type === 'renderPut' && ['failed', 'cancelled'].includes(request.input.render.state)) {
              counts.terminalCorrectionAttempts += 1
              // The before-commit window models a persistent DB outage, including
              // the catch-path terminal write. The committed case delegates to the
              // real terminal guard, which must not demote succeeded to failed.
              if (failure === 'before_succeeded_commit') throw new Error('Injected storage outage prevents a guessed terminal correction')
            }
            return store.workbench({ type: 'animationCall', input: request })
          } },
          assets: { ...nativeAssets, async publish(path, render) {
            counts.assetsPublishes += 1
            published = await nativeAssets.publish(path, render)
            return published
          } },
          captureEnvironment: async () => { counts.environmentCaptures += 1; return environment() },
          createFrames: async () => {
            counts.frameProducers += 1
            return { frame: async () => { counts.frames += 1; return { png, rgba } }, dispose: async () => { counts.producerDisposals += 1 } }
          } })
        let closed = false
        const close = async () => {
          if (closed) return
          await animation.dispose(); closes.push({ owner: 'AnimationService/frame producer/render tail', session })
          await library.dispose(); closes.push({ owner: 'WorkbenchLibraryService/managed readers', session })
          await database.close(); closes.push({ owner: 'SqliteGenerationRepository', session })
          closed = true
        }
        cleanup.push(close)
        return { session, database, data, library, animation, close }
      }
      let observed: Record<string, unknown> = { directory, failure }
      try {
        const first = await open(true)
        const created = await first.animation.create({ operationId: `create-${failure}`, title: 'Real publication source', template: 'title' })
        const source = await first.animation.save({ operationId: `save-${failure}`, animationId: created.id, expectedRevision: created.revision,
          content: { ...created.content, width: 16, height: 16, frameCount: 2, layers: [], source: 'function render(context: AnimationContext) {}' } })
        const request: AnimationRenderRequest = { operationId: `original-render-${failure}`, animationId: source.id,
          expectedRevision: source.revision, format: 'png', frame: 0 }
        const accepted = await first.animation.render(request)
        await vi.waitFor(() => { expect(counts.succeededWriteAttempts).toBe(1); expect(counts.terminalCorrectionAttempts).toBe(1) }, { timeout: 10000, interval: 20 })
        await first.animation.dispose()
        expect(published).toBeDefined()
        const before = (await first.animation.renders(source.id)).find(render => render.id === accepted.id)!
        expect(before.state).toBe(failure === 'before_succeeded_commit' ? 'publishing' : 'succeeded')
        expect(before).toMatchObject({ id: accepted.id, animationId: source.id, sourceRevision: source.revision,
          sourceHash: accepted.sourceHash, snapshot: source.content, environmentSnapshot: accepted.environmentSnapshot })
        if (failure === 'before_succeeded_commit') { expect(before.contentId).toBeUndefined(); expect(before.entryId).toBeUndefined() }
        else expect(before).toMatchObject({ contentId: published!.contentId, entryId: published!.entryId })
        const original = await first.library.managed.resolve(published!.contentId), bytes = await readFile(original.filePath)
        expect(bytes).toEqual(png); expect(sha(bytes)).toBe(original.content.sha256)
        const entry = await first.library.sources.requireEntry(published!.entryId)
        expect(entry.entry.source).toEqual({ kind: 'managed_file', fileId: original.content.id })
        const root = await first.database.workbench({ type: 'getManagedRoot', input: {
          ownerKind: 'project', ownerId: `animation-output:${accepted.id}`, referenceId: 'original' } })
        expect(root?.id).toBe(original.content.id)
        const beforeFacts = publicationFacts(databasePath)
        expect(beforeFacts.renders).toHaveLength(1); expect(beforeFacts.entries).toHaveLength(1); expect(beforeFacts.placements).toHaveLength(1)
        expect(beforeFacts.content).toHaveLength(1)
        expect(counts).toMatchObject({ frameProducers: 1, frames: 1, producerDisposals: 1, environmentCaptures: 1, assetsPublishes: 1, librarySourcePublications: 1 })

        await first.close()
        await expect(first.database.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: accepted.id } } })).rejects.toThrow(/closed/iu)
        const second = await open()
        expect(second.database).not.toBe(first.database); expect(second.library).not.toBe(first.library)
        expect(second.library.managed).not.toBe(first.library.managed); expect(second.animation).not.toBe(first.animation)
        expect(second.data).not.toBe(first.data)
        expect((await second.animation.renders(source.id)).find(render => render.id === accepted.id)).toEqual(before)
        expect(publicationFacts(databasePath)).toEqual(beforeFacts)
        expect(await readFile((await second.library.managed.resolve(original.content.id)).filePath)).toEqual(bytes)
        expect(await second.library.sources.requireEntry(entry.entry.id)).toEqual(entry)
        expect(await second.animation.recover()).toBe(failure === 'before_succeeded_commit' ? 1 : 0)
        const recovered = (await second.animation.renders(source.id)).find(render => render.id === accepted.id)!
        expect(recovered).toMatchObject({ id: accepted.id, animationId: source.id, sourceRevision: source.revision,
          sourceHash: accepted.sourceHash, snapshot: source.content, environmentSnapshot: accepted.environmentSnapshot })
        if (failure === 'before_succeeded_commit') {
          expect(recovered).toMatchObject({ state: 'interrupted', error: 'animation_app_restarted' })
          expect(recovered.contentId).toBeUndefined(); expect(recovered.entryId).toBeUndefined()
        } else expect(recovered).toEqual(before)
        // The native API has no automatic promotion of a published-but-unacknowledged
        // render. Replaying the exact request reads interrupted, never resubmits it.
        for (let poll = 0; poll < 3; poll += 1) expect(await second.animation.render(request)).toEqual(recovered)
        expect(await second.animation.recover()).toBe(0)
        expect(publicationFacts(databasePath)).toEqual(beforeFacts)
        const afterRecoveryCounts = structuredClone(counts)
        await second.close()
        const third = await open()
        expect(await third.animation.recover()).toBe(0)
        expect(await third.animation.render(request)).toEqual(recovered)
        expect(await readFile((await third.library.managed.resolve(original.content.id)).filePath)).toEqual(bytes)
        expect(await third.database.workbench({ type: 'getManagedRoot', input: {
          ownerKind: 'project', ownerId: `animation-output:${accepted.id}`, referenceId: 'original' } })).toEqual(root)
        expect(publicationFacts(databasePath)).toEqual(beforeFacts)
        expect(counts).toEqual(afterRecoveryCounts); expect(forbidden).not.toHaveBeenCalled()
        observed = { directory, failure, request, accepted, before, recovered, published, entry, root, facts: beforeFacts,
          original: { id: original.content.id, sha256: sha(bytes), sizeBytes: bytes.length }, counts, closes,
          oldConnectionClosed: true, allParticipatingNativeOwnersRecreated: true,
          recoveredState: recovered.state, terminalSuccessClaimed: recovered.state === 'succeeded',
          secondReopenStable: true, noNewRenderId: true, noNewRenderOrPublication: true }
        await third.close()
        await mkdir(output, { recursive: true })
        await writeFile(join(output, `animation-publication-${failure}-reopen.json`), JSON.stringify({ status: 'Passed',
          boundary: { deterministicNativeServices: 'Passed', actualSqliteAndManagedFiles: 'Passed', productionElectronMain: 'Unrun', packagedUi: 'Unrun', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun',
            details: 'Actual Animation compilation/render lifecycle, native managed publication, syncSources and retained project root; local deterministic Sharp frames replace Chromium. Real native service dispose and SQLite close/reopen, not an Electron process kill. Interrupted is preserved as interruption, never promoted to success.' }, ...observed }, null, 2))
      } catch (error) {
        await mkdir(output, { recursive: true })
        await writeFile(join(output, `animation-publication-${failure}-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', ...observed, counts, closes, error: String(error), stack: error instanceof Error ? error.stack : undefined }, null, 2))
        throw error
      }
    }, 30000)
})
