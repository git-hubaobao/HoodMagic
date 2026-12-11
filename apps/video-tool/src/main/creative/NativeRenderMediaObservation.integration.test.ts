import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { DirectorExport, DirectorScene } from '../../shared/workbench/director'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { freezeAnimationEnvironment } from '../animation/AnimationEnvironmentSnapshot'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { DirectorExportCoordinator } from '../workbench/director/DirectorExportCoordinator'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { createProductionNativeMediaObservation } from './tools/createProductionNativeMediaObservation'
import { nativeObservationRuntimeFiles, type NativeMediaObservationRequest, type NativeObservationResult, type NativeObservationSourceRef } from './tools/NativeMediaObservation'

type Domain = 'animation' | 'director'
type Rendered = Readonly<{ record: AnimationRender | DirectorExport; ref: NativeObservationSourceRef; contentId: string | undefined }>
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/render-media-observation')
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const boundary = {
  deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Real SQLite, DirectorExportCoordinator/AnimationService lifecycle, native managed publication, production Main observation reader and verified runtime image files. Deterministic local pixel callbacks replace Chromium/GPU rendering. Animation MP4 uses the bundled native encoder and actual native frame extraction. Owner read links are granted through Main commits; no Library entry link is seeded. No model, supplier, HTTP, cloud, OAuth, dialog or user profile is used.',
} as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, `${name}.json`), JSON.stringify(value, null, 2)) }
const environment = () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'deterministic-observation-fixture', chromium: 'deterministic-observation-fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'local-observation-fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })
const metadata = (result: NativeObservationResult) => ({ observation: result.observation, media: result.media.map(({ data, ...item }) => ({ ...item, decodedBytes: Buffer.from(data, 'base64').length })) })

async function fixture(domain: Domain) {
  const parent = resolve('../../tmp/creative-harness/native-render-observation'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, `${domain}-`)), databasePath = join(root, 'generation.sqlite')
  const data = new VideoToolDataStore(join(root, 'data.json')); await data.transact(current => current)
  const store = new SqliteGenerationRepository(databasePath); cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No model, supplier, network, cloud or dialog is authorized by native render observation tests.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
  cleanup.push(() => library.dispose()); await library.initialize()
  let failNextPixels = false
  const scenes = new DirectorSceneService(store, () => {})
  const directorPixels = vi.fn(async () => { if (failNextPixels) throw new Error('deterministic_native_director_pixel_failure') })
  const exports = new DirectorExportCoordinator({ dataDirectory: root, store, managed: library.managed, verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => library.notifyContentPublished(),
    render: async (snapshot, directory, signal, progress) => {
      signal.throwIfAborted(); await directorPixels(); await progress({ state: 'rendering', completedFrames: 1 })
      const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
      await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
      await sharp(originalPath).resize({ width: 80, height: 80, fit: 'inside' }).png().toFile(thumbnailPath)
      await progress({ state: 'verifying', completedFrames: 1 }); return { originalPath, thumbnailPath }
    },
  }); cleanup.push(() => exports.dispose())
  const png = await sharp({ create: { width: 32, height: 24, channels: 4, background: '#247860' } }).png().toBuffer(), rgba = await sharp(png).raw().toBuffer()
  const animationPixels = vi.fn(async () => { if (failNextPixels) throw new Error('deterministic_native_animation_pixel_failure'); return { frame: async () => ({ rgba, png }), dispose: async () => {} } })
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library, store, dialog, dataDirectory: root }), directory: join(root, 'animation'), captureEnvironment: async () => environment(), createFrames: animationPixels })
  cleanup.push(() => animation.dispose())
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getVideoToolDataDir: () => root, getWorkbenchLibraryService: () => library, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: store, store }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: { requireRun: forbidden, getArtifacts: forbidden } }) } as unknown as MainWorkflowRuntime
  const service = createProductionNativeMediaObservation({ core, workflows, projects })
  const raw = await projects.createProject({ operationId: `${domain}-observation-project`, title: 'Exact native render observation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const created = { projectId: raw.projectId, sessionId: raw.sessionId }, scope: CreativeToolScope = { ...created, operationId: `${domain}-observe` }
  let owner: AnimationDocument | DirectorScene
  if (domain === 'animation') {
    const initial = await animation.create({ operationId: 'animation-observation-create', title: 'Observable native Animation', template: 'title' })
    owner = await animation.save({ operationId: 'animation-observation-save', animationId: initial.id, expectedRevision: initial.revision, content: { ...initial.content, width: 32, height: 24, fps: 24, frameCount: 24, layers: [], audio: [], source: 'function render(context: AnimationContext) {}' } })
  } else owner = await scenes.create({ operationId: 'director-observation-create', title: 'Observable native Director' })
  const ownerLinkId = `${domain}-owner-read-link`
  await projects.commit(`${domain}-grant-owner-read`, {}, [{ kind: 'link', id: ownerLinkId, projectId: created.projectId, expectedRevision: 0, value: { objectKind: domain === 'animation' ? 'animation' : 'director_scene', objectId: owner.id, relation: 'reference', access: 'read' } }], null)
  const produce = async (operationId: string, format: 'png' | 'mp4' = 'png', expectedState = domain === 'animation' ? 'succeeded' : 'completed'): Promise<Rendered> => {
    const accepted = domain === 'animation'
      ? await animation.render({ operationId, animationId: owner.id, expectedRevision: owner.revision, format, ...(format === 'png' ? { frame: 0 } : {}) })
      : await exports.start({ operationId, sceneId: owner.id, expectedRevision: owner.revision, shotId: (owner as DirectorScene).content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
    let record!: AnimationRender | DirectorExport
    await vi.waitFor(async () => { record = domain === 'animation' ? (await animation.renders(owner.id)).find(item => item.id === accepted.id)! : await exports.get(accepted.id); expect(record.state).toBe(expectedState) }, { timeout: 20000, interval: 20 })
    return { record, ref: { kind: domain === 'animation' ? 'animation_render' : 'director_export', id: record.id, parentId: owner.id, revision: domain === 'animation' ? (record as AnimationRender).sourceRevision : (record as DirectorExport).sceneRevision }, contentId: record.contentId }
  }
  const original = async (source: Rendered) => { if (!source.contentId) throw new Error('The actual terminal render must have published a managed original.'); const resolved = await library.managed.resolve(source.contentId); return { ...resolved, bytes: await readFile(resolved.filePath) } }
  const request = (source: Rendered, hash: string, patch: Partial<NativeMediaObservationRequest> = {}): NativeMediaObservationRequest => ({ source: source.ref, expectedContentHash: hash, method: 'original', scope, ...patch })
  const humanSave = async () => {
    if (domain === 'animation') { const current = owner as AnimationDocument; owner = await animation.save({ operationId: `human-animation-save-${current.revision}`, animationId: current.id, expectedRevision: current.revision, content: { ...current.content, title: `${current.content.title} human edit` } }) }
    else { const current = owner as DirectorScene; owner = await scenes.save({ operationId: `human-director-save-${current.revision}`, sceneId: current.id, expectedRevision: current.revision, content: { ...current.content, title: `${current.content.title} human edit` } }) }
    return owner
  }
  const ownerState = () => domain === 'animation' ? animation.get(owner.id) : scenes.get(owner.id)
  const pixels = () => directorPixels.mock.calls.length + animationPixels.mock.calls.length
  return { domain, root, databasePath, data, store, projects, library, forbidden, service, created, scope, ownerLinkId, produce, original, request, humanSave, ownerState, pixels, setPixelFailure: (value: boolean) => { failNextPixels = value } }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(domain: Domain, name: string, action: (f: Fixture) => Promise<unknown>) {
  const f = await fixture(domain)
  try { const details = await action(f); expect(f.forbidden).not.toHaveBeenCalled(); await evidence(name, { status: 'Passed', boundary, profileDirectory: f.root, databasePath: f.databasePath, details }) }
  catch (error) { await evidence(`${name}-failure-${Date.now()}`, { status: 'Failed', boundary, profileDirectory: f.root, error: String(error), stack: error instanceof Error ? error.stack : undefined }); throw error }
}

describe('production Main observation of exact native render originals', () => {
  it.each(['director', 'animation'] as const)('delivers actual %s PNG bytes to an image-capable runtime without granting Library access or changing native objects', async domain => run(domain, `${domain}-exact-png`, async f => {
    const source = await f.produce(`${domain}-exact-png-render`), original = await f.original(source), input = f.request(source, original.content.sha256)
    const before = { owner: await f.ownerState(), links: await f.projects.list('link', f.created.projectId), operations: await f.projects.list('operation', f.created.projectId), entry: await f.library.sources.requireEntry(source.record.entryId!) }, pixels = f.pixels()
    expect(before.links.some(link => link.value.objectKind === 'library_entry')).toBe(false)
    const result = await f.service.observe(input)
    expect(result.observation).toMatchObject({ sourceRef: source.ref, sourceHash: digest(original.bytes), sourceSizeBytes: original.bytes.length, method: 'original', limitations: [] })
    expect(result.media).toHaveLength(1); expect(result.media[0]).toMatchObject({ sourceRef: source.ref, sourceRevision: source.ref.revision, sourceHash: original.content.sha256, contentHash: original.content.sha256, mimeType: 'image/png', method: 'original_image' })
    expect(Buffer.from(result.media[0]!.data, 'base64')).toEqual(original.bytes)
    const transport = nativeObservationRuntimeFiles(result, true)
    expect(transport.files).toHaveLength(1); expect(transport.files[0]!.url).toBe(`data:image/png;base64,${original.bytes.toString('base64')}`)
    expect(nativeObservationRuntimeFiles(result, false)).toMatchObject({ files: [], limitations: [expect.stringContaining('no visual observation was delivered')] })
    expect({ owner: await f.ownerState(), links: await f.projects.list('link', f.created.projectId), operations: await f.projects.list('operation', f.created.projectId), entry: await f.library.sources.requireEntry(source.record.entryId!) }).toEqual(before)
    expect(f.pixels()).toBe(pixels)
    return { result: metadata(result), nativeStateUnchanged: true, libraryEntryLinks: 0, runtimeImageFiles: transport.files.length, noRenderingOrResubmission: true }
  }), 60_000)

  it.each(['director', 'animation'] as const)('refuses wrong %s owner, frozen version, hash, scope and revoked owner permission', async domain => run(domain, `${domain}-identity-permission`, async f => {
    const source = await f.produce(`${domain}-identity-render`), original = await f.original(source), input = f.request(source, original.content.sha256), pixels = f.pixels()
    for (const changed of [
      { ...input, source: { ...source.ref, parentId: 'different-native-owner' } },
      { ...input, source: { ...source.ref, revision: source.ref.revision! + 1 } },
      { ...input, expectedContentHash: '0'.repeat(64) },
    ]) await expect(f.service.observe(changed)).rejects.toMatchObject({ code: 'native_observation_original_unavailable', outcome: 'not_executed' })
    const other = await f.projects.createProject({ operationId: `${domain}-other-scope`, title: 'No native owner grant', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await expect(f.service.observe({ ...input, scope: { projectId: f.created.projectId, sessionId: other.sessionId, operationId: 'mismatched-session' } })).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    await expect(f.service.observe({ ...input, scope: { projectId: other.projectId, sessionId: other.sessionId, operationId: 'foreign-project' } })).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    const link = (await f.projects.get('link', f.ownerLinkId))!
    await f.projects.commit(`${domain}-revoke-owner`, {}, [{ kind: 'link', id: link.id, projectId: f.created.projectId, expectedRevision: link.revision, value: { ...link.value, unlinkedAt: '2026-11-13T00:00:00Z' } }], null)
    await expect(f.service.observe(input)).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    const revoked = (await f.projects.get('link', link.id))!, { unlinkedAt: _unlinkedAt, ...restored } = revoked.value
    await f.projects.commit(`${domain}-restore-owner`, {}, [{ kind: 'link', id: link.id, projectId: f.created.projectId, expectedRevision: revoked.revision, value: restored }], null)
    expect(Buffer.from((await f.service.observe(input)).media[0]!.data, 'base64')).toEqual(original.bytes)
    expect(f.pixels()).toBe(pixels); expect((await f.projects.list('link', f.created.projectId)).some(item => item.value.objectKind === 'library_entry')).toBe(false)
    return { source: source.ref, rejected: ['owner', 'frozen_revision', 'hash', 'session_project_mismatch', 'project_without_owner_grant', 'revoked_owner_link'], exactOwnerGrantRestored: true, noRenderingOrResubmission: true }
  }), 60_000)

  it.each(['director', 'animation'] as const)('rejects an actual failed %s render without substituting another successful original', async domain => run(domain, `${domain}-failed-terminal`, async f => {
    const successful = await f.produce(`${domain}-successful-before-failure`), original = await f.original(successful)
    f.setPixelFailure(true)
    const failed = await f.produce(`${domain}-actual-pixel-failure`, 'png', 'failed'); f.setPixelFailure(false)
    expect(failed.record.state).toBe('failed'); expect(failed.contentId).toBeUndefined()
    const pixels = f.pixels()
    await expect(f.service.observe(f.request(failed, original.content.sha256))).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    expect((await f.service.observe(f.request(successful, original.content.sha256))).observation.sourceRef).toEqual(successful.ref)
    expect(f.pixels()).toBe(pixels)
    return { successfulSource: successful.ref, failedSource: failed.ref, failedState: failed.record.state, noFallbackToSuccessfulOriginal: true, noRenderingOrResubmission: true }
  }), 60_000)

  it.each(['director', 'animation'] as const)('refuses changed and missing %s original bytes, then reads only the restored exact original', async domain => run(domain, `${domain}-changed-missing-original`, async f => {
    const source = await f.produce(`${domain}-original-integrity-render`), original = await f.original(source), input = f.request(source, original.content.sha256), pixels = f.pixels()
    const changed = Buffer.from(original.bytes); changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
    await writeFile(original.filePath, changed)
    try { await expect(f.service.observe(input)).rejects.toMatchObject({ code: 'native_observation_original_unavailable' }) }
    finally { await writeFile(original.filePath, original.bytes) }
    expect(Buffer.from((await f.service.observe(input)).media[0]!.data, 'base64')).toEqual(original.bytes)
    const missingPath = `${original.filePath}.observation-fixture-missing`
    await rename(original.filePath, missingPath)
    let missingError: unknown
    try { await f.service.observe(input) } catch (error) { missingError = error }
    finally { await rename(missingPath, original.filePath) }
    expect(missingError).toBeInstanceOf(KnownToolRejectionError)
    expect(missingError).toMatchObject({ code: 'native_observation_original_missing', outcome: 'failed', diagnostics: [{ code: 'native_observation_original_missing', category: 'observation', path: '$.source', operationId: input.scope.operationId, effect: 'none', recovery: 'after_reread', messageZh: expect.any(String), messageEn: 'The exact render original file is missing; no media content was observed.' }] })
    expect(Buffer.from((await f.service.observe(input)).media[0]!.data, 'base64')).toEqual(original.bytes)
    expect(f.pixels()).toBe(pixels)
    const missing = missingError as KnownToolRejectionError
    return { source: source.ref, originalHash: original.content.sha256, sameLengthChangedBytesRejected: true, missingOriginalRejected: true, missingError: { name: missing.name, message: missing.message, code: missing.code, outcome: missing.outcome, diagnostics: missing.diagnostics }, exactOriginalRestorationPassed: true, noRenderingOrResubmission: true }
  }), 60_000)

  it.each(['director', 'animation'] as const)('keeps separate %s render identities when human source edits produce the same content hash', async domain => run(domain, `${domain}-same-hash-distinct-render`, async f => {
    const first = await f.produce(`${domain}-same-hash-first`), original = await f.original(first), changed = await f.humanSave()
    expect(changed.revision).toBeGreaterThan(first.ref.revision!)
    const second = await f.produce(`${domain}-same-hash-second`), secondOriginal = await f.original(second)
    expect(second.ref.id).not.toBe(first.ref.id); expect(second.ref.revision).toBe(changed.revision); expect(secondOriginal.content.sha256).toBe(original.content.sha256); expect(secondOriginal.bytes).toEqual(original.bytes)
    const firstResult = await f.service.observe(f.request(first, original.content.sha256)), secondResult = await f.service.observe(f.request(second, original.content.sha256))
    expect(firstResult.observation.sourceRef).toEqual(first.ref); expect(secondResult.observation.sourceRef).toEqual(second.ref)
    for (const [render, wrongRevision] of [[first, second.ref.revision!], [second, first.ref.revision!]] as const) await expect(f.service.observe(f.request(render, original.content.sha256, { source: { ...render.ref, revision: wrongRevision } }))).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    expect((await f.ownerState()).revision).toBe(changed.revision)
    return { first: metadata(firstResult), second: metadata(secondResult), humanSourceRevision: changed.revision, identicalBytesRetainDistinctRenderIdentities: true, crossedFrozenVersionsRejected: true, oldFrozenOriginalRemainsReadable: true }
  }), 60_000)

  it('encodes a real Animation MP4 and observes only explicit bounded actual PNG frames', async () => run('animation', 'animation-mp4-frames', async f => {
    const source = await f.produce('animation-actual-mp4', 'mp4'), original = await f.original(source), input = f.request(source, original.content.sha256, { method: 'video_frames', frameTimesSeconds: [0, 0.26] }), pixels = f.pixels()
    expect(original.content.contentKind).toBe('video'); expect(original.content.mimeType).toBe('video/mp4')
    const result = await f.service.observe(input)
    expect(result.media).toHaveLength(2); expect(result.observation.limitations).toEqual(['Only the listed frames were observed; video motion and audio were not observed.'])
    for (const [index, item] of result.media.entries()) {
      const bytes = Buffer.from(item.data, 'base64')
      expect(item).toMatchObject({ type: 'image', mimeType: 'image/png', sourceRef: source.ref, sourceRevision: source.ref.revision, sourceHash: original.content.sha256, contentHash: digest(bytes), method: 'sampled_video_frame', requestedFrameTimeSeconds: input.frameTimesSeconds![index] })
      expect(item.frameTimeSeconds).toBeGreaterThanOrEqual(item.requestedFrameTimeSeconds!); expect(item.frameTimeSeconds).toBeLessThan(1)
      expect(await sharp(bytes).metadata()).toMatchObject({ width: 32, height: 24, format: 'png' })
    }
    expect(result.media[1]!.frameTimeSeconds).not.toBe(result.media[1]!.requestedFrameTimeSeconds)
    expect(nativeObservationRuntimeFiles(result, true).files).toHaveLength(2)
    await expect(f.service.observe({ ...input, frameTimesSeconds: [1] })).rejects.toMatchObject({ code: 'native_observation_original_unavailable' })
    await expect(f.service.observe(f.request(source, original.content.sha256))).rejects.toMatchObject({ code: 'native_observation_rejected', diagnostics: [{ path: '$.method' }] })
    expect(f.pixels()).toBe(pixels)
    return { result: metadata(result), nativeEncoderAndExtractor: 'Passed', exactTimestampAtOrAfterRequested: true, outOfDurationRejected: true, wholeVideoOriginalRefused: true, noRenderingOrResubmission: true }
  }), 60_000)

  it.each(['director', 'animation'] as const)('rejects incomplete or unrelated %s observation parameters before Main authorization and original I/O', async domain => run(domain, `${domain}-conditional-schema`, async f => {
    const input = { source: { kind: domain === 'director' ? 'director_export' : 'animation_render', id: 'schema-only-render', parentId: 'schema-only-owner', revision: 2 }, expectedContentHash: 'a'.repeat(64), method: 'original', scope: f.scope }
    const authorize = vi.spyOn(f.projects, 'requireProject'), originalIo = vi.spyOn(f.library.managed, 'resolve')
    const { parentId: _parent, ...noParent } = input.source, { revision: _revision, ...noRevision } = input.source, { expectedContentHash: _hash, ...noHash } = input
    const cases: readonly [unknown, string][] = [
      [{ ...input, source: noParent }, '$.source.parentId'], [{ ...input, source: noRevision }, '$.source.revision'], [noHash, '$.expectedContentHash'],
      [{ ...input, artifactId: 'invented-library-artifact' }, '$.artifactId'], [{ ...input, expectedEntryRevision: 0 }, '$.expectedEntryRevision'], [{ ...input, expectedPlacementRevision: 0 }, '$.expectedPlacementRevision'],
      [{ ...input, method: 'video_frames' }, '$.frameTimesSeconds'], [{ ...input, method: 'video_frames', frameTimesSeconds: [0, 0] }, '$.frameTimesSeconds'], [{ ...input, method: 'video_frames', frameTimesSeconds: [0, 1, 2, 3, 4] }, '$.frameTimesSeconds'],
      [{ ...input, filePath: 'C:/unrelated/private.png' }, '$.filePath'], [{ ...input, url: 'https://unrelated.invalid/media.png' }, '$.url'],
    ]
    for (const [request, path] of cases) await expect(f.service.observe(request as NativeMediaObservationRequest)).rejects.toMatchObject({ code: 'native_observation_rejected', outcome: 'not_executed', diagnostics: [{ path, effect: 'none' }] })
    expect(authorize).not.toHaveBeenCalled(); expect(originalIo).not.toHaveBeenCalled(); expect(f.pixels()).toBe(0)
    return { rejectedFields: cases.map(([, path]) => path), authorizationCalls: 0, originalIoCalls: 0, renderCalls: 0 }
  }), 60_000)
})
