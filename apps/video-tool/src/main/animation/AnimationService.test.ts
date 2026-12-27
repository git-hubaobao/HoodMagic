import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationRender } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import { ANIMATION_SCHEMA_SQL } from './AnimationStore'
import { ANIMATION_LIFECYCLE_SQL } from './AnimationLifecycleSchema'
import { AnimationService } from './AnimationService'
import { SqliteAnimationStore } from './SqliteAnimationStore'
import { freezeAnimationEnvironment } from './AnimationEnvironmentSnapshot'
import { schemaForNativeResult } from '../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
const environment = () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'fixture', chromium: 'fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'ffmpeg version fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
async function terminal(service: AnimationService, animationId: string, id: string): Promise<AnimationRender> {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) { const value = (await service.renders(animationId)).find(item => item.id === id); if (value && ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.state)) { validateNativeDomainSchema(schemaForNativeResult('animation_render')!,value);return value }; await new Promise(done => setTimeout(done, 10)) }
  throw new Error('Animation did not settle within the test deadline.')
}
async function fixture() {
  const parent = resolve('../../tmp/creative-harness/animation-service'); await mkdir(parent, { recursive: true }); const directory = await mkdtemp(join(parent, 'run-'))
  const db = new DatabaseSync(join(directory, 'animation.sqlite')); cleanup.push(() => db.close())
  db.exec(`CREATE TABLE workbench_managed_content(id TEXT PRIMARY KEY,content_hash TEXT,mime_type TEXT); CREATE TABLE workbench_content_roots(owner_kind TEXT,owner_id TEXT,reference_id TEXT,content_id TEXT,PRIMARY KEY(owner_kind,owner_id,reference_id)); ${ANIMATION_SCHEMA_SQL} ${ANIMATION_LIFECYCLE_SQL}`)
  const store = new SqliteAnimationStore(db, () => new Date().toISOString()), png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#00ff00' } }).png().toBuffer(), pixels = await sharp(png).raw().toBuffer(), hanging = deferred<void>(), disposed: string[] = []
  const publish = vi.fn(async (_path: string, render: AnimationRender) => ({ contentId: `${render.id}.png`, entryId: `entry-${render.id}`, previewUrl: `hoodmagic-media://workbench/${render.id}.png` })), captureEnvironment = vi.fn(async () => environment())
  const createFrames = vi.fn(async (content: Parameters<NonNullable<ConstructorParameters<typeof AnimationService>[0]['createFrames']>>[0], _javascript: string, _assets: unknown, signal: AbortSignal) => ({ frame: async () => { if (content.source.includes('HANG')) { hanging.resolve(); await new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => reject(new AnimationError('animation_cancelled', 'Fixture task cancelled.')), { once: true }); if (signal.aborted) reject(new AnimationError('animation_cancelled', 'Fixture task cancelled.')) }) } return { rgba: pixels, png } }, dispose: async () => { disposed.push(content.title) } }))
  const service = new AnimationService({ persistence: { execute: async request => { db.exec('BEGIN IMMEDIATE'); try { const result = store.execute(request); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } } }, directory, captureEnvironment, createFrames, assets: { read: async () => { throw new Error('No original is used by this fixture.') }, import: async () => undefined, publish, exportFile: async () => {} } }); cleanup.push(() => service.dispose())
  let doc = await service.create({ operationId: 'create', title: 'Source', template: 'title' })
  doc = await service.save({ operationId: 'prepare', animationId: doc.id, expectedRevision: doc.revision, content: { ...doc.content, width: 16, height: 16, frameCount: 2, layers: [], source: 'function render(context: AnimationContext) {}' } })
  return { service, store, db, doc, publish, captureEnvironment, createFrames, hanging, disposed }
}
describe('native animation cancellation, snapshots and independent receipts', () => {
  it('shares a serial Remotion surface only inside a single revision, then disposes it',async()=>{
    const f=await fixture()
    const scene=await f.service.create({operationId:'preview-scene',template:'remotion-title',title:'First'})
    const target={animationId:scene.id,expectedRevision:scene.revision}
    await Promise.all([0,1,3].map(frame=>f.service.preview({...target,frame})))
    expect(f.createFrames).toHaveBeenCalledTimes(1)
    const changed=await f.service.save({...target,operationId:'change-scene',content:{...scene.content,title:'Second'}})
    await f.service.preview({...target,expectedRevision:changed.revision,frame:0})
    expect(f.disposed).toEqual(['First'])
    expect(f.createFrames).toHaveBeenCalledTimes(2)
    await f.service.dispose()
    expect(f.disposed).toEqual(['First','Second'])
  })
  it('publishes explicit compile, diagnostics, preview and retained versions through the shared result schemas',async()=>{
    const f=await fixture()
    for(const [name,result] of [
      ['animation_compile',await f.service.compile({animationId:f.doc.id,expectedRevision:f.doc.revision})],
      ['animation_preview',await f.service.preview({animationId:f.doc.id,expectedRevision:f.doc.revision,frame:0})],
      ['animation_versions',await f.service.versions(f.doc.id)],
      ['animation_list_catalog',await f.service.listCatalog({})],
    ] as const)expect(()=>validateNativeDomainSchema(schemaForNativeResult(name)!,result),name).not.toThrow()
    const broken=await f.service.save({operationId:'broken-source',animationId:f.doc.id,expectedRevision:f.doc.revision,content:{...f.doc.content,source:'function render(context: AnimationContext) { const = ; }'}})
    const compilation=await f.service.compile({animationId:broken.id,expectedRevision:broken.revision})
    expect(compilation.ok).toBe(false);expect(compilation.diagnostics.length).toBeGreaterThan(0)
    expect(()=>validateNativeDomainSchema(schemaForNativeResult('animation_compile')!,compilation)).not.toThrow()
  })
  it('explicitly settles a recovered interrupted render through production cancel without starting media work', async () => {
    const f = await fixture(), render: AnimationRender = { id: 'recovered-after-restart', animationId: f.doc.id, sourceRevision: f.doc.revision, sourceHash: 'frozen-source', environment: 'frozen-environment', format: 'png', snapshot: f.doc.content, state: 'queued', completedFrames: 0, totalFrames: 1, createdAt: '2026-11-09T00:00:00.000Z', updatedAt: '2026-11-09T00:00:00.000Z' }
    f.store.execute({ type: 'renderPut', input: { requestFingerprint: 'frozen-request', render } })
    expect(await f.service.recover()).toBe(1)
    expect((await f.service.deletionImpact(f.doc.id)).canTrash).toBe(false)
    const reviewed = await f.service.cancel(render.id)
    expect(reviewed).toMatchObject({ state: 'cancelled', error: 'animation_interrupted_reviewed', snapshot: f.doc.content })
    expect(await f.service.cancel(render.id)).toEqual(reviewed)
    expect(await f.service.render({ operationId: render.id, animationId: f.doc.id, expectedRevision: f.doc.revision, format: 'png' })).toEqual(reviewed)
    expect((await f.service.deletionImpact(f.doc.id)).canTrash).toBe(true)
    expect(f.createFrames).not.toHaveBeenCalled(); expect(f.publish).not.toHaveBeenCalled(); expect(f.captureEnvironment).not.toHaveBeenCalled()
  })
  it('cancels a stuck task, preserves human source and a prior output, then executes the separate queued task', async () => {
    const f = await fixture(), first = await f.service.render({ operationId: 'prior', animationId: f.doc.id, expectedRevision: f.doc.revision, format: 'png' })
    expect((await terminal(f.service, f.doc.id, first.id)).state).toBe('succeeded')
    const hung = await f.service.save({ operationId: 'prepare-hang', animationId: f.doc.id, expectedRevision: f.doc.revision, content: { ...f.doc.content, source: 'function render(context: AnimationContext) { /* HANG */ }' } })
    const active = await f.service.render({ operationId: 'cancel-own', animationId: hung.id, expectedRevision: hung.revision, format: 'png' }); await f.hanging.promise
    const human = await f.service.save({ operationId: 'human', animationId: hung.id, expectedRevision: hung.revision, content: { ...hung.content, title: 'Human source retained', source: f.doc.content.source } })
    const queued = await f.service.render({ operationId: 'separate-queued', animationId: human.id, expectedRevision: human.revision, format: 'png' })
    expect((await f.service.cancel(active.id)).error).toBe('animation_cancel_requested')
    const cancelled = await terminal(f.service, human.id, active.id), completed = await terminal(f.service, human.id, queued.id)
    expect(cancelled.state).toBe('cancelled'); expect(cancelled.snapshot.source).toContain('HANG'); expect(cancelled.contentId).toBeUndefined(); expect(cancelled.environmentSnapshot).toEqual(active.environmentSnapshot)
    expect(completed.state).toBe('succeeded'); expect(f.publish).toHaveBeenCalledTimes(2); expect(f.disposed).toHaveLength(3)
    expect((await f.service.get(human.id)).content.title).toBe('Human source retained'); expect((await f.service.renders(human.id)).find(value => value.id === first.id)?.state).toBe('succeeded')
    const attempts = f.createFrames.mock.calls.length
    expect(await f.service.render({ operationId: active.id, animationId: hung.id, expectedRevision: hung.revision, format: 'png' })).toEqual(cancelled)
    expect(f.createFrames).toHaveBeenCalledTimes(attempts); expect(f.captureEnvironment).toHaveBeenCalledTimes(3)
  })
  it('gives two legitimate same-tool calls separate render/publication receipts and rejects a changed PNG-frame replay', async () => {
    const f = await fixture(), request = { animationId: f.doc.id, expectedRevision: f.doc.revision, format: 'png' as const }
    const one = await f.service.render({ ...request, operationId: 'call-one', frame: 0 }), two = await f.service.render({ ...request, operationId: 'call-two', frame: 1 })
    const resultOne = await terminal(f.service, f.doc.id, one.id), resultTwo = await terminal(f.service, f.doc.id, two.id)
    expect(resultOne.state).toBe('succeeded'); expect(resultTwo.state).toBe('succeeded'); expect(resultOne.entryId).not.toBe(resultTwo.entryId); expect(resultOne.frame).toBe(0); expect(resultTwo.frame).toBe(1)
    expect(await f.service.render({ ...request, operationId: one.id, frame: 0 })).toEqual(resultOne); expect(await f.service.render({ ...request, operationId: two.id, frame: 1 })).toEqual(resultTwo)
    await expect(f.service.render({ ...request, operationId: one.id, frame: 1 })).rejects.toThrow('different request')
    expect(f.publish).toHaveBeenCalledTimes(2); expect(f.createFrames).toHaveBeenCalledTimes(2); expect(f.captureEnvironment).toHaveBeenCalledTimes(2)
    expect(() => f.store.execute({ type: 'renderPut', input: { requestFingerprint: String(f.db.prepare('SELECT request_fingerprint FROM animation_renders WHERE id=?').get(one.id)!.request_fingerprint), render: { ...resultOne, environmentSnapshot: { ...resultOne.environmentSnapshot!, fingerprint: 'changed' } } } })).toThrow('accepted source, environment or frame')
  })
})

it('previews a frozen frame without restoring or publishing the old version', async () => {
  const f = await fixture()
  const current = await f.service.save({operationId:'advance',animationId:f.doc.id,expectedRevision:f.doc.revision,content:{...f.doc.content,title:'Updated',frameCount:1}})
  const input = {animationId:f.doc.id,expectedRevision:current.revision,sourceRevision:f.doc.revision,frame:1}
  expect(await f.service.preview(input)).toMatchObject({revision:f.doc.revision,frame:1})
  expect(f.createFrames.mock.calls[0]![0]).toEqual(f.doc.content)
  await expect(f.service.preview({...input, sourceRevision:99999})).rejects.toThrow()
  await expect(f.service.preview({...input, expectedRevision:f.doc.revision})).rejects.toThrow()
  expect(await f.service.get(f.doc.id)).toEqual(current)
  expect(f.publish).not.toHaveBeenCalled()
})
