import { isSceneProject } from '../../shared/animation/remotionProject'
import { sceneLibraries } from './remotion/SceneModules'
import { createHash } from 'node:crypto'
import { motionTools, installBlender, cancelBlenderInstall } from './MotionTools'
import { lstat, mkdir, mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { AnimationApi, AnimationAsset, AnimationAudioRead, AnimationAudioOriginal, AnimationCompilation, AnimationContent, AnimationCreate, AnimationDocument, AnimationEnvironment, AnimationEnvironmentManagement, AnimationEnvironmentSnapshot, AnimationPreview, AnimationRender, AnimationRenderRequest, AnimationSave } from '../../shared/animation/contracts'
import { titleProps } from './remotion/TrustedTitle'
import { importAnimationLibraryAsset } from './AnimationLibraryImport'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { isRemotionSource, REMOTION_TITLE, AnimationError, animationIdentity, createAnimationContent, parseAnimationContent } from '../../shared/animation/model'
import { DirectorRawVideoEncoder, verifyDirectorVideo } from '../workbench/director/DirectorEncoder'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { animationAudioArguments, runAnimationFfmpeg, verifyAnimationAudio } from './AnimationAudio'
import { compileAnimation } from './AnimationCompiler'
import { AnimationRenderWindow, type AnimationFrameProducer } from './AnimationRenderWindow'
import type { AnimationMedia } from './AnimationWindowMedia'
import { animationPreviewSize } from '../../shared/animation/limits'
import type { AnimationPersistence, AnimationStoreCalls } from './AnimationStore'
import { animationSourceHash } from './SqliteAnimationStore'
import { AnimationEnvironmentManager } from './AnimationEnvironmentManager'
import { captureAnimationEnvironment, freezeAnimationEnvironment } from './AnimationEnvironmentSnapshot'
import { markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'
import { atLocalCasBoundary, localCasRejection, notifyAfterLocalPublication } from '../creative/CreativeLocalCasRejection'
import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'
import { blenderScene, motionProbe, prepareMotionScene, type MotionScene } from './MotionScene'
import { blenderFrames } from './MotionBlender'
import { publishSound, soundSearch, type SoundRecipe } from './MotionSound'

export type AnimationPublishResult = Readonly<{ contentId: string; entryId: string; previewUrl: string }>
export interface AnimationAssetPort {
  /** Resolve only managed originals and verify the snapshot hash; never accepts a renderer path. */
  read(asset: AnimationAsset, limits?: Readonly<{ maxBytes: number }>): Promise<{ bytes: Uint8Array; mimeType: string; path: string }>
  import(animation: AnimationDocument, operationId: string): Promise<AnimationAsset | undefined>
  publish(path: string, render: AnimationRender): Promise<AnimationPublishResult>
  exportFile(render: AnimationRender): Promise<void>
}
export type AnimationServiceOptions = Readonly<{
  defaultSize?: () => Promise<{ width: number; height: number }>
  library?: WorkbenchLibraryService
  persistence: AnimationPersistence; assets: AnimationAssetPort; directory: string; changed?: (animationId: string) => void
  createFrames?: (content: AnimationContent, javascript: string, assets: readonly AnimationMedia[], signal: AbortSignal, preview?: boolean) => Promise<AnimationFrameProducer>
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
  private previewQueue = Promise.resolve()
  private previewWindow?: { key:string; producer:AnimationFrameProducer; timer?:NodeJS.Timeout } | undefined
  private readonly previewLifetime = new AbortController()
  private readonly compiles = new Map<string, AnimationCompilation>()
  private readonly environmentManager: AnimationEnvironmentManager
  constructor(private readonly options: AnimationServiceOptions) {
    this.environmentManager = new AnimationEnvironmentManager({ directory: join(options.directory, 'environment'), cache: () => ({ compiles: this.compiles.size, previews: this.previews.size }), clear: () => { const counts = { compiles: this.compiles.size, previews: this.previews.size }; this.compiles.clear(); this.previews.clear(); void this.releasePreview().catch(()=>{}); return counts }, activeRenders: () => this.jobs.size, ...(options.inspectEnvironment ? { inspect: options.inspectEnvironment } : {}) })
  }
  private async store<K extends keyof AnimationStoreCalls>(type: K, input: AnimationStoreCalls[K]['input']): Promise<AnimationStoreCalls[K]['result']> { return await atLocalCasBoundary('animation', () => this.options.persistence.execute({ type, input } as Parameters<AnimationPersistence['execute']>[0])) as AnimationStoreCalls[K]['result'] }
  async recover(): Promise<number> { return this.store('recover', {}) }
  motionProbe() { return motionProbe() }
  async soundSearch(input:Parameters<typeof soundSearch>[1]) {
    if (!this.options.library) throw new AnimationError('animation_library_unavailable','The local sound library is unavailable.')
    return soundSearch(this.options.library,input)
  }
  async motionScene(input: { animationId:string; expectedRevision:number; operationId:string; scene:MotionScene; editorId?:string }) {
    const {scene,...guard} = input
    const current = await this.current(guard)
    return this.save({...guard,content:await prepareMotionScene(current.content,scene)})
  }
  async soundCreate(input: {operationId:string;recipe:SoundRecipe}) {
    if (!this.options.library) throw new AnimationError('animation_library_unavailable','The local sound library is unavailable.')
    return publishSound(this.options.library,this.options.directory,input.operationId,input.recipe)
  }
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
    nativeDomainPreflight('animation', () => { if (!['blank', 'title', 'product', 'information', 'remotion-title'].includes(input.template)) throw new AnimationError('animation_template_invalid', 'Choose an installed animation example.'); animationIdentity(input.operationId) })
    const key = workbenchFingerprint(['animation', animationIdentity(input.operationId)]).slice(0, 32)
    const base = nativeDomainPreflight('animation', () => createAnimationContent(input.title, input.template, (label) => `${key}-${label}`))
    const size = input.template === 'blank' && input.width === undefined && input.height === undefined
      ? await this.options.defaultSize?.() : undefined
    const fps = input.fps ?? base.fps
    const frameCount = input.frameCount ?? Math.max(1, Math.round(base.frameCount * fps / base.fps)), width = input.width ?? size?.width ?? base.width, height = input.height ?? size?.height ?? base.height
    const content = nativeDomainPreflight('animation', () => parseAnimationContent({ ...base, width, height, fps, frameCount, layers: base.layers.map(layer => ({ ...layer, endFrame: frameCount, width: Math.max(1, layer.width * width / base.width), height: Math.max(1, layer.height * height / base.height), fontSize: Math.max(8, Math.min(500, layer.fontSize * Math.min(width / base.width, height / base.height))), transform: { ...layer.transform, x: layer.transform.x * width / base.width, y: layer.transform.y * height / base.height }, keyframes: Object.fromEntries(Object.entries(layer.keyframes).map(([property, frames]) => [property, frames && [...new Map(frames.map(keyframe => {
      // Short compositions can collapse several keyframes onto the same frame.
      // Keep the final pose, including a visible title for single-frame stills.
      const frame = Math.min(frameCount - 1, Math.round(keyframe.frame * frameCount / base.frameCount))
      const scale = property === 'x' ? width / base.width : property === 'y' ? height / base.height : 1
      return [frame, { ...keyframe, frame, value: keyframe.value * scale }] as const
    })).values()]])) })) }))
    const doc = await this.store('create', { operationId: input.operationId, animationId: `animation-${key}`, content })
    notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc
  }
  async save(input: AnimationSave): Promise<AnimationDocument> {
    const content = nativeDomainPreflight('animation', () => parseAnimationContent(input.content))
    if (content.source === REMOTION_TITLE) titleProps(content)
    else if (content.source.startsWith('hoodmagic:') || (await this.get(input.animationId)).content.source === REMOTION_TITLE)
      throw new AnimationError('animation_template_invalid', 'Built-in compositions cannot be replaced with code.')
    const doc = await this.store('save', { ...input, content }); notifyAfterLocalPublication(() => this.options.changed?.(doc.id)); return doc }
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
  async preview(input: Parameters<AnimationApi['preview']>[0]): Promise<AnimationPreview> {
    const current = await this.current(input), frame = input.frame
    let doc = current
    if (input.sourceRevision !== undefined && input.sourceRevision !== current.revision) {
      const source = (await this.versions(current.id)).find(item => item.animationId === current.id && item.revision === input.sourceRevision)
      if (!source) throw new AnimationError('animation_version_missing', 'The requested revision is unavailable.')
      doc = { ...current, revision: source.revision, content: source.content }
    }
    nativeDomainPreflight('animation', () => {
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= doc.content.frameCount) throw new AnimationError('animation_frame_invalid', 'Choose a frame in the animation timeline.')
    }, '$.frame')
    const key = `${doc.id}:${doc.revision}:${frame}`, existing = this.previews.get(key)
    if (existing) {
      this.previews.delete(key)
      this.previews.set(key, existing)
      return existing
    }
    // Serialize uncached work, including compilation, to keep rapid scrubbing bounded.
    const work = this.previewQueue.then(async () => {
        const {signal}=this.previewLifetime
        signal.throwIfAborted()
        const cached=this.previews.get(key)
        if(cached) return cached
        const compiled = await this.compiled(doc.content.source)
        if (!compiled.ok) throw new AnimationError('animation_compile_failed', 'The current source did not compile. The previous preview belongs to its displayed revision.')
        if (doc.content.source === REMOTION_TITLE) titleProps(doc.content)
        if (blenderScene(doc.content)) {
          await this.releasePreview()
          const producer = await blenderFrames(this.options.directory, { ...doc.content, ...animationPreviewSize(doc.content) }, signal, frame)
          try { return await this.previewFrame(producer,doc,frame,key,compiled.sourceHash) }
          finally { await producer.dispose() }
        }
        const identity=JSON.stringify([doc.id,doc.revision,compiled.sourceHash])
        if(this.previewWindow?.key!==identity){
          await this.releasePreview()
          const assets=await this.preparedAssets(doc.content)
          signal.throwIfAborted()
          const producer=await (this.options.createFrames??AnimationRenderWindow.open)(doc.content,compiled.javascript,assets,signal,true)
          this.previewWindow={key:identity,producer}
        }
        const surface=this.previewWindow
        clearTimeout(surface.timer)
        delete surface.timer
        try {
          const result=await this.previewFrame(surface.producer,doc,frame,key,compiled.sourceHash)
          surface.timer=setTimeout(()=>{if(this.previewWindow===surface) void this.releasePreview().catch(()=>{})},1500)
          surface.timer.unref()
          return result
        } catch(error) { await this.releasePreview(); throw error }
    })
    this.previewQueue=work.then(()=>{},()=>{})
    return work
  }
  private async previewFrame(producer:AnimationFrameProducer,doc:AnimationDocument,frame:number,key:string,sourceHash:string) {
    const pixels=await producer.frame(frame)
    const preview:AnimationPreview={animationId:doc.id,revision:doc.revision,sourceHash,frame,dataUrl:`data:image/png;base64,${Buffer.from(pixels.png).toString('base64')}`}
    // Cache short loops, evicting the least recently used previews first.
    const budget = 32 * 1024 ** 2
    let used = preview.dataUrl.length
    for (const entry of this.previews.values()) used += entry.dataUrl.length
    for (const [id, entry] of this.previews) {
      if (this.previews.size < 180 && used <= budget) break
      this.previews.delete(id)
      used -= entry.dataUrl.length
    }
    if (used <= budget) this.previews.set(key,preview)
    return preview
  }
  private async releasePreview() {
    const surface=this.previewWindow
    this.previewWindow=undefined
    if(!surface) return
    clearTimeout(surface.timer)
    await surface.producer.dispose()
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
    const environment = await (this.options.captureEnvironment ?? captureAnimationEnvironment)()
    const scene = isRemotionSource(doc.content.source)
    const remotion = scene || doc.content.source === REMOTION_TITLE
    if (!scene && remotion) titleProps(doc.content)
    const environmentSnapshot = remotion ? freezeAnimationEnvironment({ version:1, compiler:isSceneProject(doc.content.source) ? {name:'esbuild',version:'0.27.7'} : environment.compiler,
      renderer:{...environment.renderer,engine:'Remotion Player',version:'4.0.544'}, encoder:environment.encoder,fonts:environment.fonts,
      libraries:scene ? sceneLibraries : [{name:'@remotion/player',version:'4.0.544'},{name:'remotion',version:'4.0.544'}] },environment.capturedAt) : environment
    const fingerprint = workbenchFingerprint([input, doc.content]), at = new Date().toISOString()
    const record: AnimationRender = { id, animationId: doc.id, sourceRevision: doc.revision, sourceHash: animationSourceHash(doc.content.source), environment: `${scene ? 'remotion-player-scene-4.0.544' : remotion ? 'remotion-player-title-4.0.544' : 'hoodmagic-canvas2d-1'}/sha256:${environmentSnapshot.fingerprint}`, environmentSnapshot, ...(input.format === 'png' ? { frame } : {}), format: input.format, snapshot: doc.content, state: 'queued', completedFrames: 0, totalFrames: input.format === 'png' ? 1 : doc.content.frameCount, createdAt: at, updatedAt: at }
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
    if ('selection' in input) {
      const {selection,editorId,animationId,operationId,expectedRevision}=input
      const library=this.options.library
      if (!library || !selection || typeof selection!=='object' || Array.isArray(selection) ||
          Object.keys(selection).some(k=>!['entryId','placementId','expectedEntryRevision','expectedPlacementRevision'].includes(k))) {
        throw new AnimationError('animation_library_selection_invalid','Select a local library original.')
      }
      if (editorId!==undefined) animationIdentity(editorId)
      return importAnimationLibraryAsset({animation:this,library},{...selection,animationId,operationId,expectedRevision},editorId)
    }
    const doc = await this.current(input)
    const asset = await this.options.assets.import(doc, animationIdentity(input.operationId))
    if (!asset) return doc
    const next = parseAnimationContent({ ...doc.content, assets: [...doc.content.assets.filter((item) => item.id !== asset.id), asset] })
    return this.save({ ...input, content: next })
  }
  async exportFile(renderId: string): Promise<void> { const record = await this.store('renderGet', { renderId: animationIdentity(renderId) }); if (!record || record.state !== 'succeeded' || !record.contentId) throw new AnimationError('animation_export_missing', 'Choose a completed animation export.'); await this.options.assets.exportFile(record) }
  environment(): Promise<AnimationEnvironment> { return this.environmentManager.check() }
  motionTools = motionTools
  installBlender = installBlender
  cancelBlenderInstall = cancelBlenderInstall
  manageEnvironment(input: AnimationEnvironmentManagement) {
    const work = this.admission.then(() => this.environmentManager.manage(input))
    this.admission = work.then(() => {}, () => {})
    return work
  }
  environmentLogs() { return this.environmentManager.logs() }
  async dispose(): Promise<void> {
    this.previewLifetime.abort()
    for (const job of this.jobs.values()) job.abort()
    await Promise.all([this.tail,this.previewQueue])
    await this.releasePreview()
  }
  private async current(input: { animationId: string; expectedRevision: number }): Promise<AnimationDocument> { const doc = await this.get(input.animationId); if (doc.revision !== input.expectedRevision) throw localCasRejection(markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'The animation changed. Re-read before continuing.'), 'animation'), 'animation'); return doc }
  private async compiled(source: string): Promise<AnimationCompilation> {
    const hash = animationSourceHash(source), previous = this.compiles.get(hash)
    if (previous) return previous
    // A layer-only document has no script. Preserve the empty source and its hash.
    const result = !source.trim() ? {ok:true, sourceHash:hash, compiler:'HoodMagic layers', javascript:'function render() {}', diagnostics:[]} : source === REMOTION_TITLE ? { ok:true, sourceHash:hash, compiler:'@remotion/player 4.0.544 · title@1', javascript:'', diagnostics:[] } : await compileAnimation(source)
    if (!result.ok) await this.environmentManager.record('compile', 'failed', 'animation_compile_diagnostics', { diagnostics: result.diagnostics.length })
    let bytes = result.javascript.length * 2
    for (const entry of this.compiles.values()) bytes += entry.javascript.length * 2
    while (this.compiles.size && (this.compiles.size >= 30 || bytes > 32 * 1024 * 1024)) {
      const key = this.compiles.keys().next().value!
      bytes -= this.compiles.get(key)!.javascript.length * 2
      this.compiles.delete(key)
    }
    if (bytes > 32 * 1024 * 1024) return result
    this.compiles.set(hash, result); return result
  }
  private async preparedAssets(content: AnimationContent): Promise<readonly AnimationMedia[]> {
    let total = 0
    const values = []
    for (const asset of content.assets) {
      if (asset.mimeType.startsWith('audio/')) continue
      const maxBytes = 256 * 1024 ** 2 - total
      const data = await this.options.assets.read(asset, { maxBytes })
      total += data.bytes.byteLength
      if (!data.bytes.byteLength || data.bytes.byteLength > maxBytes || data.mimeType !== asset.mimeType || createHash('sha256').update(data.bytes).digest('hex') !== asset.sha256) throw new AnimationError('animation_asset_invalid', 'The animation original is too large or does not match its snapshot.')
      values.push({ id: asset.id, bytes: data.bytes, mimeType: asset.mimeType })
    }
    return values
  }
  private async perform(initial: AnimationRender, fingerprint: string, frame: number, signal: AbortSignal): Promise<void> {
    let record = initial, producer: AnimationFrameProducer | undefined, encoder: DirectorRawVideoEncoder | undefined
    let scratch: string | undefined, publicationPending = false
    const audioCopies = new Map<string, string>()
    const progress = async (state: AnimationRender['state'], completedFrames = record.completedFrames, extra: Partial<AnimationRender> = {}) => {
      record = { ...record, ...extra, state, completedFrames, updatedAt: new Date().toISOString() }
      await this.store('renderPut', { requestFingerprint: fingerprint, render: record }); this.options.changed?.(record.animationId)
    }
    try {
      signal.throwIfAborted(); await progress('compiling')
      const compiled = await this.compiled(record.snapshot.source)
      if (!compiled.ok) throw new AnimationError('animation_compile_failed', 'The current source did not compile. Export does not use an older preview.')
      const content = record.snapshot
      await mkdir(this.options.directory, { recursive: true })
      const info = await lstat(this.options.directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new AnimationError('animation_directory_invalid', 'The render directory is unsafe.')
      // Short, unique, Main-owned names keep FFmpeg inside Windows path limits.
      const directory = scratch = await mkdtemp(join(this.options.directory, 'job-'))
      const original = join(directory, `original.${record.format}`), silent = join(directory, 'video-silent.mp4')
      // A running preview has no timer. Release only an idle surface before
      // allocating another copy of the managed media for export.
      if (this.previewWindow?.timer) await this.releasePreview()
      if (content.source === REMOTION_TITLE) titleProps(content)
      const assets = await this.preparedAssets(content)
      producer = blenderScene(content)
        ? await blenderFrames(this.options.directory,content,signal,record.format==='png'?frame:undefined)
        : await (this.options.createFrames ?? AnimationRenderWindow.open)(content, compiled.javascript, assets, signal)
      const spec = { profile: 'animation' as const, width: content.width, height: content.height, fps: content.fps, frameCount: content.frameCount }
      await progress('rendering', 0)
      if (record.format === 'mp4') encoder = new DirectorRawVideoEncoder(spec, content.audio.length ? silent : original, signal)
      for (let index = 0; index < record.totalFrames; index++) {
        signal.throwIfAborted()
        if (record.format === 'png') await writeFile(original, (await producer.frame(frame)).png, { flag: 'wx' })
        else await encoder!.writeFrame(index, producer.rawFrame ? await producer.rawFrame(index) : (await producer.frame(index)).rgba)
        if ((index + 1) % content.fps === 0 || index === record.totalFrames - 1) await progress('rendering', index + 1)
      }
      await producer.dispose(); producer = undefined
      if (encoder) { await progress('encoding'); await encoder.finish(); encoder = undefined }
      if (record.format === 'mp4' && content.audio.length) {
        const paths: string[] = []
        for (const track of content.audio) {
          signal.throwIfAborted()
          const asset = content.assets.find((entry) => entry.id === track.assetId)!
          let local = audioCopies.get(asset.id)
          if (!local) {
            const data = await this.options.assets.read(asset)
            if (data.mimeType !== asset.mimeType || createHash('sha256').update(data.bytes).digest('hex') !== asset.sha256) throw new AnimationError('animation_asset_invalid', 'The audio original changed after the render snapshot.')
            // Give FFmpeg the checked bytes, never a second read of a mutable path.
            local = 'audio-' + audioCopies.size
            audioCopies.set(asset.id, local)
            await writeFile(join(directory, local), data.bytes, { flag: 'wx', signal })
          }
          paths.push(join(directory, local))
        }
        await runAnimationFfmpeg(animationAudioArguments(content, silent, paths, original), signal)
      }
      await progress('verifying'); signal.throwIfAborted()
      if (record.format === 'mp4') { await verifyDirectorVideo(original, spec, signal); if (content.audio.length) await verifyAnimationAudio(original, signal) }
      else { const metadata = await sharp(original).metadata(); if (metadata.width !== content.width || metadata.height !== content.height || metadata.format !== 'png') throw new AnimationError('animation_output_invalid', 'The rendered PNG does not match the frozen dimensions.') }
      await progress('publishing'); signal.throwIfAborted()
      publicationPending = true
      const published = await this.options.assets.publish(original, record)
      await progress('succeeded', record.totalFrames, published)
      publicationPending = false
      await this.environmentManager.record('render', 'passed', 'animation_render_verified', { renderId: record.id, animationId: record.animationId, sourceRevision: record.sourceRevision, frames: record.totalFrames, environmentFingerprint: record.environmentSnapshot?.fingerprint ?? 'legacy' }).catch(() => {})
    } catch (error) { const code = error instanceof AnimationError ? error.code : 'animation_render_failed'; await progress(signal.aborted ? 'cancelled' : 'failed', record.completedFrames, { error: code }); await this.environmentManager.record('render', signal.aborted ? 'blocked' : 'failed', signal.aborted ? 'animation_render_cancelled' : code, { renderId: record.id, animationId: record.animationId, sourceRevision: record.sourceRevision, completedFrames: record.completedFrames }).catch(() => {}) }
    finally {
      await Promise.allSettled([producer?.dispose(), encoder?.cancel()])
      // Remove only files this job could create in its unique scratch directory.
      // Retain any verified output if publication or its receipt is uncertain.
      if (scratch) await this.releaseScratch(scratch, record, publicationPending, audioCopies.values()).catch(async () => {
        await this.environmentManager.record('render', 'failed', 'animation_scratch_cleanup_failed', { renderId: record.id }).catch(() => {})
      })
    }
  }
  private async releaseScratch(directory: string, record: AnimationRender, publicationPending: boolean, copies: Iterable<string>) {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('animation_directory_invalid')
    const remove = (name: string) => unlink(join(directory, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
    for (const name of copies) await remove(name)
    if (record.format === 'mp4' && record.snapshot.audio.length) await remove('video-silent.mp4')
    if (!publicationPending) {
      await remove(`original.${record.format}`)
      await rmdir(directory)
    }
  }
}
