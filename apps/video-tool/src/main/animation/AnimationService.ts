import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve, relative, sep, isAbsolute } from 'node:path'
import sharp from 'sharp'
import type { AnimationApi, AnimationAsset, AnimationAudioRead, AnimationAudioOriginal, AnimationCompilation, AnimationContent, AnimationCreate, AnimationDocument, AnimationEnvironment, AnimationEnvironmentManagement, AnimationEnvironmentSnapshot, AnimationPreview, AnimationRender, AnimationRenderRequest, AnimationSave } from '../../shared/animation/contracts'
import { AnimationError, animationIdentity, createAnimationContent, parseAnimationContent } from '../../shared/animation/model'
import { DirectorRawVideoEncoder, verifyDirectorVideo } from '../workbench/director/DirectorEncoder'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { animationAudioArguments, runAnimationFfmpeg, verifyAnimationAudio } from './AnimationAudio'
import { compileAnimation } from './AnimationCompiler'
import { AnimationRenderWindow, type AnimationFrameProducer } from './AnimationRenderWindow'
import type { AnimationPersistence, AnimationStoreCalls } from './AnimationStore'
import { animationSourceHash } from './SqliteAnimationStore'
import { AnimationEnvironmentManager } from './AnimationEnvironmentManager'
import { captureAnimationEnvironment } from './AnimationEnvironmentSnapshot'
import { markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'
import { atLocalCasBoundary, localCasRejection, notifyAfterLocalPublication } from '../creative/CreativeLocalCasRejection'
import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'

export type AnimationPublishResult = Readonly<{ contentId: string; entryId: string; previewUrl: string }>
export interface AnimationAssetPort {
  /** Resolve only managed originals and verify the snapshot hash; never accepts a renderer path. */
  read(asset: AnimationAsset, limits?: Readonly<{ maxBytes: number }>): Promise<{ bytes: Uint8Array; mimeType: string; path: string }>
  import(animation: AnimationDocument, operationId: string): Promise<AnimationAsset | undefined>
  publish(path: string, render: AnimationRender): Promise<AnimationPublishResult>
  exportFile(render: AnimationRender): Promise<void>
}
export type AnimationServiceOptions = Readonly<{
  persistence: AnimationPersistence; assets: AnimationAssetPort; directory: string; changed?: (animationId: string) => void
  createFrames?: (content: AnimationContent, javascript: string, assets: readonly { id: string; dataUrl: string; mimeType: string }[], signal: AbortSignal) => Promise<AnimationFrameProducer>
  inspectEnvironment?: (cache: Readonly<{ compiles: number; previews: number }>) => Promise<AnimationEnvironment>
  captureEnvironment?: () => Promise<AnimationEnvironmentSnapshot>
}>
/** Main owns compile jobs, immutable render snapshots, originals and cancellation.
 * Saving a new revision never changes a running render's source or adoption target. */
export class AnimationService implements AnimationApi {
  private tail = Promise.resolve()
  private admission = Promise.resolve()
  private readonly jobs = new Map<string, AbortController>()
  private readonly previews = new Map<string, AnimationPreview>()
  private readonly compiles = new Map<string, AnimationCompilation>()
  private readonly environmentManager: AnimationEnvironmentManager
  constructor(private readonly options: AnimationServiceOptions) {
    this.environmentManager = new AnimationEnvironmentManager({ directory: join(options.directory, 'environment'), cache: () => ({ compiles: this.compiles.size, previews: this.previews.size }), clear: () => { const counts = { compiles: this.compiles.size, previews: this.previews.size }; this.compiles.clear(); this.previews.clear(); return counts }, activeRenders: () => this.jobs.size, ...(options.inspectEnvironment ? { inspect: options.inspectEnvironment } : {}) })
  }
  private async store<K extends keyof AnimationStoreCalls>(type: K, input: AnimationStoreCalls[K]['input']): Promise<AnimationStoreCalls[K]['result']> { return await atLocalCasBoundary('animation', () => this.options.persistence.execute({ type, input } as Parameters<AnimationPersistence['execute']>[0])) as AnimationStoreCalls[K]['result'] }
  async recover(): Promise<number> { return this.store('recover', {}) }
  list() { return this.store('list', {}) }
  listCatalog(input: Parameters<AnimationApi['listCatalog']>[0]) { return this.store('listCatalog', input) }
  deletionImpact(animationId: string) { return this.store('deletionImpact', { animationId: animationIdentity(animationId) }) }
  editorLease(input: Parameters<AnimationApi['editorLease']>[0]) { return this.store('editorLease', input) }
  private async lifecycle<K extends 'rename' | 'duplicate' | 'trash' | 'restoreTrashed' | 'setProjects'>(action: K, input: AnimationStoreCalls[K]['input']): Promise<AnimationDocument> { const doc = await this.store(action, input); notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc }
  rename(input: Parameters<AnimationApi['rename']>[0]) { return this.lifecycle('rename', input) }
  duplicate(input: Parameters<AnimationApi['duplicate']>[0]) { return this.lifecycle('duplicate', input) }
  trash(input: Parameters<AnimationApi['trash']>[0]) { return this.lifecycle('trash', input) }
  restoreTrashed(input: Parameters<AnimationApi['restoreTrashed']>[0]) { return this.lifecycle('restoreTrashed', input) }
  setProjects(input: Parameters<AnimationApi['setProjects']>[0]) { return this.lifecycle('setProjects', input) }
  async purge(input: Parameters<AnimationApi['purge']>[0]) { const receipt = await this.store('purge', input); notifyAfterLocalPublication(() => this.options.changed?.(receipt.animationId)); return receipt }
  async get(animationId: string): Promise<AnimationDocument> { const doc = await this.store('get', { animationId: animationIdentity(animationId) }); if (!doc || doc.deletedAt) throw new AnimationError('animation_missing', 'The animation is unavailable.'); return doc }
  async create(input: AnimationCreate): Promise<AnimationDocument> {
    nativeDomainPreflight('animation', () => { if (!['title', 'product', 'information'].includes(input.template)) throw new AnimationError('animation_template_invalid', 'Choose an installed animation example.'); animationIdentity(input.operationId) })
    const key = workbenchFingerprint(['animation', animationIdentity(input.operationId)]).slice(0, 32)
    const base = nativeDomainPreflight('animation', () => createAnimationContent(input.title, input.template, (label) => `${key}-${label}`))
    const frameCount = input.frameCount ?? base.frameCount, width = input.width ?? base.width, height = input.height ?? base.height
    const content = nativeDomainPreflight('animation', () => parseAnimationContent({ ...base, width, height, frameCount, layers: base.layers.map(layer => ({ ...layer, endFrame: frameCount, width: Math.max(1, layer.width * width / base.width), height: Math.max(1, layer.height * height / base.height), fontSize: Math.max(8, Math.min(500, layer.fontSize * Math.min(width / base.width, height / base.height))), transform: { ...layer.transform, x: layer.transform.x * width / base.width, y: layer.transform.y * height / base.height }, keyframes: Object.fromEntries(Object.entries(layer.keyframes).map(([property, frames]) => [property, frames?.map(keyframe => ({ ...keyframe, frame: Math.min(frameCount - 1, Math.round(keyframe.frame * frameCount / base.frameCount)), value: keyframe.value * (property === 'x' ? width / base.width : property === 'y' ? height / base.height : 1) }))])) })) }))
    const doc = await this.store('create', { operationId: input.operationId, animationId: `animation-${key}`, content })
    notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc
  }
  async save(input: AnimationSave): Promise<AnimationDocument> { const content = nativeDomainPreflight('animation', () => parseAnimationContent(input.content)); const doc = await this.store('save', { ...input, content }); notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc }
  async saveFade(input: AnimationStoreCalls['saveFade']['input']): Promise<AnimationDocument> {
    const doc = await this.store('saveFade', input)
    notifyAfterLocalPublication(() => this.options.changed?.(doc.id))
    return doc
  }
  versions(animationId: string) { return this.store('versions', { animationId: animationIdentity(animationId) }) }
  async restore(input: Parameters<AnimationApi['restore']>[0]): Promise<AnimationDocument> { const doc = await this.store('restore', input); notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc }
  async compile(input: { animationId: string; expectedRevision: number }): Promise<AnimationCompilation> { const doc = await this.current(input); return this.compiled(doc.content.source) }
  async readAudio(input: AnimationAudioRead): Promise<AnimationAudioOriginal> {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['animationId', 'expectedRevision', 'assetId'].includes(key))) throw new AnimationError('animation_audio_input_invalid', 'Choose an audio track in the current animation.')
    const doc = await this.current(input), assetId = animationIdentity(input.assetId)
    const asset = doc.content.assets.find(item => item.id === assetId)
    if (!asset || !/^audio\/(mpeg|wav|x-wav|mp4|ogg)$/u.test(asset.mimeType) || !doc.content.audio.some(track => track.assetId === assetId)) throw new AnimationError('animation_audio_original_missing', 'The current animation does not contain this audio track.')
    const maxBytes = 64 * 1024 ** 2, data = await this.options.assets.read(asset, { maxBytes })
    if (!data.bytes.byteLength || data.bytes.byteLength > maxBytes || data.mimeType !== asset.mimeType || createHash('sha256').update(data.bytes).digest('hex') !== asset.sha256) throw new AnimationError('animation_audio_original_invalid', 'The managed audio original does not match the current animation.')
    return { animationId: doc.id, revision: doc.revision, assetId, contentId: asset.contentId, mimeType: asset.mimeType, bytes: new Uint8Array(data.bytes) }
  }
  async preview(input: { animationId: string; expectedRevision: number; frame: number }): Promise<AnimationPreview> {
    const doc = await this.current(input), frame = input.frame
    nativeDomainPreflight('animation', () => {
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= doc.content.frameCount) throw new AnimationError('animation_frame_invalid', 'Choose a frame in the animation timeline.')
    }, '$.frame')
    const key = `${doc.id}:${doc.revision}:${frame}`, existing = this.previews.get(key)
    if (existing) return existing
    const controller = new AbortController(), compiled = await this.compiled(doc.content.source)
    if (!compiled.ok) throw new AnimationError('animation_compile_failed', 'The current source did not compile. The previous preview belongs to its displayed revision.')
    const assets = await this.preparedAssets(doc.content)
    const producer = await (this.options.createFrames ?? AnimationRenderWindow.open)(doc.content, compiled.javascript, assets, controller.signal)
    try {
      const pixels = await producer.frame(frame), preview: AnimationPreview = { animationId: doc.id, revision: doc.revision, sourceHash: compiled.sourceHash, frame, dataUrl: `data:image/png;base64,${Buffer.from(pixels.png).toString('base64')}` }
      if (this.previews.size > 20) this.previews.delete(this.previews.keys().next().value!)
      this.previews.set(key, preview); return preview
    } finally { await producer.dispose() }
  }
  render(input: AnimationRenderRequest): Promise<AnimationRender> {
    const work = this.admission.then(() => this.startRender(input))
    this.admission = work.then(() => {}, () => {})
    return work
  }
  private async startRender(input: AnimationRenderRequest): Promise<AnimationRender> {
    const id = nativeDomainPreflight('animation', () => animationIdentity(input.operationId)), existing = await this.store('renderGet', { renderId: id })
    if (existing) {
      if (existing.animationId !== input.animationId || existing.sourceRevision !== input.expectedRevision || existing.format !== input.format || existing.format === 'png' && (existing.frame ?? 0) !== (input.frame ?? 0)) throw new AnimationError('animation_operation_conflict', 'This render identity already belongs to a different request.')
      return existing
    }
    const doc = await this.current(input)
    const frame = nativeDomainPreflight('animation', () => {
      if (input.format !== 'mp4' && input.format !== 'png' || input.format === 'mp4' && input.frame !== undefined) throw new AnimationError('animation_format_invalid', 'Choose MP4 or PNG; a still frame applies only to PNG.')
      const selected = input.frame ?? 0
      if (!Number.isSafeInteger(selected) || selected < 0 || selected >= doc.content.frameCount) throw new AnimationError('animation_frame_invalid', 'Choose a frame in the animation timeline.')
      return selected
    })
    const environmentSnapshot = await (this.options.captureEnvironment ?? captureAnimationEnvironment)()
    const fingerprint = workbenchFingerprint([input, doc.content]), at = new Date().toISOString()
    const record: AnimationRender = { id, animationId: doc.id, sourceRevision: doc.revision, sourceHash: animationSourceHash(doc.content.source), environment: `hoodmagic-canvas2d-1/sha256:${environmentSnapshot.fingerprint}`, environmentSnapshot, ...(input.format === 'png' ? { frame } : {}), format: input.format, snapshot: doc.content, state: 'queued', completedFrames: 0, totalFrames: input.format === 'png' ? 1 : doc.content.frameCount, createdAt: at, updatedAt: at }
    await this.store('renderPut', { requestFingerprint: fingerprint, render: record, ...(input.editorId ? { editorId: input.editorId } : {}) })
    const controller = new AbortController(); this.jobs.set(id, controller)
    const work = this.tail.then(() => this.perform(record, fingerprint, frame, controller.signal))
    this.tail = work.catch(() => {})
    void work.finally(() => this.jobs.delete(id)).catch(() => {})
    return record
  }
  renders(animationId: string) { return this.store('renders', { animationId: animationIdentity(animationId) }) }
  async cancel(renderId: string): Promise<AnimationRender> {
    const id = animationIdentity(renderId), record = await this.store('renderGet', { renderId: id })
    if (!record) throw new AnimationError('animation_export_missing', 'The animation render is unavailable.')
    const job = this.jobs.get(id)
    if (job) { job.abort(); return { ...record, error: 'animation_cancel_requested' } }
    if (record.state === 'interrupted') { const reviewed = await this.store('reviewInterrupted', { renderId: id, expectedUpdatedAt: record.updatedAt }); notifyAfterLocalPublication(() => this.options.changed?.(reviewed.animationId)); return reviewed }
    return record
  }
  async importAsset(input: Parameters<AnimationApi['importAsset']>[0]): Promise<AnimationDocument> {
    const doc = await this.current(input), asset = await this.options.assets.import(doc, animationIdentity(input.operationId))
    if (!asset) return doc
    const next = parseAnimationContent({ ...doc.content, assets: [...doc.content.assets.filter((item) => item.id !== asset.id), asset] })
    return this.save({ ...input, content: next })
  }
  async exportFile(renderId: string): Promise<void> { const record = await this.store('renderGet', { renderId: animationIdentity(renderId) }); if (!record || record.state !== 'succeeded' || !record.contentId) throw new AnimationError('animation_export_missing', 'Choose a completed animation export.'); await this.options.assets.exportFile(record) }
  environment(): Promise<AnimationEnvironment> { return this.environmentManager.check() }
  manageEnvironment(input: AnimationEnvironmentManagement) {
    const work = this.admission.then(() => this.environmentManager.manage(input))
    this.admission = work.then(() => {}, () => {})
    return work
  }
  environmentLogs() { return this.environmentManager.logs() }
  async dispose(): Promise<void> { for (const job of this.jobs.values()) job.abort(); await this.tail }
  private async current(input: { animationId: string; expectedRevision: number }): Promise<AnimationDocument> { const doc = await this.get(input.animationId); if (doc.revision !== input.expectedRevision) throw localCasRejection(markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'The animation changed. Re-read before continuing.'), 'animation'), 'animation'); return doc }
  private async compiled(source: string): Promise<AnimationCompilation> {
    const hash = animationSourceHash(source), previous = this.compiles.get(hash)
    if (previous) return previous
    const result = await compileAnimation(source)
    if (!result.ok) await this.environmentManager.record('compile', 'failed', 'animation_compile_diagnostics', { diagnostics: result.diagnostics.length })
    if (this.compiles.size > 30) this.compiles.delete(this.compiles.keys().next().value!)
    this.compiles.set(hash, result); return result
  }
  private async preparedAssets(content: AnimationContent): Promise<readonly { id: string; dataUrl: string; mimeType: string }[]> {
    let total = 0
    const values = []
    for (const asset of content.assets) {
      if (asset.mimeType.startsWith('audio/')) continue
      const data = await this.options.assets.read(asset)
      total += data.bytes.byteLength
      if (total > 64 * 1024 ** 2 || data.mimeType !== asset.mimeType || createHash('sha256').update(data.bytes).digest('hex') !== asset.sha256) throw new AnimationError('animation_asset_invalid', 'The animation original is too large or does not match its snapshot.')
      values.push({ id: asset.id, dataUrl: `data:${asset.mimeType};base64,${Buffer.from(data.bytes).toString('base64')}`, mimeType: asset.mimeType })
    }
    return values
  }
  private async perform(initial: AnimationRender, fingerprint: string, frame: number, signal: AbortSignal): Promise<void> {
    let record = initial, producer: AnimationFrameProducer | undefined, encoder: DirectorRawVideoEncoder | undefined
    const progress = async (state: AnimationRender['state'], completedFrames = record.completedFrames, extra: Partial<AnimationRender> = {}) => {
      record = { ...record, ...extra, state, completedFrames, updatedAt: new Date().toISOString() }
      await this.store('renderPut', { requestFingerprint: fingerprint, render: record }); this.options.changed?.(record.animationId)
    }
    try {
      signal.throwIfAborted(); await progress('compiling')
      const compiled = await this.compiled(record.snapshot.source)
      if (!compiled.ok) throw new AnimationError('animation_compile_failed', 'The current source did not compile. Export does not use an older preview.')
      const content = record.snapshot, directory = this.renderDirectory(record.id)
      await mkdir(directory, { recursive: true })
      const info = await lstat(directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new AnimationError('animation_directory_invalid', 'The render directory is unsafe.')
      const original = join(directory, `original.${record.format}`), silent = join(directory, 'video-silent.mp4')
      const assets = await this.preparedAssets(content)
      producer = await (this.options.createFrames ?? AnimationRenderWindow.open)(content, compiled.javascript, assets, signal)
      const spec = { width: content.width, height: content.height, fps: content.fps, frameCount: content.frameCount }
      await progress('rendering', 0)
      if (record.format === 'mp4') encoder = new DirectorRawVideoEncoder(spec, content.audio.length ? silent : original, signal)
      for (let index = 0; index < record.totalFrames; index++) {
        signal.throwIfAborted()
        const pixels = await producer.frame(record.format === 'png' ? frame : index)
        if (record.format === 'png') await writeFile(original, pixels.png, { flag: 'wx' })
        else await encoder!.writeFrame(index, pixels.rgba)
        if (index === 0) await writeFile(join(directory, 'representative.png'), pixels.png, { flag: 'wx' })
        if ((index + 1) % content.fps === 0 || index === record.totalFrames - 1) await progress('rendering', index + 1)
      }
      await producer.dispose(); producer = undefined
      if (encoder) { await progress('encoding'); await encoder.finish(); encoder = undefined }
      if (record.format === 'mp4' && content.audio.length) {
        const paths: string[] = []
        for (const track of content.audio) {
          const asset = content.assets.find((entry) => entry.id === track.assetId)!
          const data = await this.options.assets.read(asset)
          if (createHash('sha256').update(data.bytes).digest('hex') !== asset.sha256) throw new AnimationError('animation_asset_invalid', 'The audio original changed after the render snapshot.')
          paths.push(data.path)
        }
        await runAnimationFfmpeg(animationAudioArguments(content, silent, paths, original), signal)
      }
      await progress('verifying'); signal.throwIfAborted()
      if (record.format === 'mp4') { await verifyDirectorVideo(original, spec, signal); if (content.audio.length) await verifyAnimationAudio(original, signal) }
      else { const metadata = await sharp(original).metadata(); if (metadata.width !== content.width || metadata.height !== content.height || metadata.format !== 'png') throw new AnimationError('animation_output_invalid', 'The rendered PNG does not match the frozen dimensions.') }
      await progress('publishing'); signal.throwIfAborted()
      const published = await this.options.assets.publish(original, record)
      await progress('succeeded', record.totalFrames, published)
      await this.environmentManager.record('render', 'passed', 'animation_render_verified', { renderId: record.id, animationId: record.animationId, sourceRevision: record.sourceRevision, frames: record.totalFrames, environmentFingerprint: record.environmentSnapshot?.fingerprint ?? 'legacy' }).catch(() => {})
    } catch (error) { const code = error instanceof AnimationError ? error.code : 'animation_render_failed'; await progress(signal.aborted ? 'cancelled' : 'failed', record.completedFrames, { error: code }); await this.environmentManager.record('render', signal.aborted ? 'blocked' : 'failed', signal.aborted ? 'animation_render_cancelled' : code, { renderId: record.id, animationId: record.animationId, sourceRevision: record.sourceRevision, completedFrames: record.completedFrames }).catch(() => {}) }
    finally { await Promise.allSettled([producer?.dispose(), encoder?.cancel()]) }
  }
  private renderDirectory(renderId: string): string {
    const root = resolve(this.options.directory), child = resolve(root, workbenchFingerprint(['animation-render', animationIdentity(renderId)])), rel = relative(root, child)
    if (!rel || rel === '..' || isAbsolute(rel) || rel.startsWith(`..${sep}`)) throw new AnimationError('animation_directory_invalid', 'The render directory is outside the owned root.')
    return child
  }
}
