import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, rename, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  type AssetItem,
  isVideoAnnotationDescription,
  isVideoAnnotationEntryId,
  parseVideoOperationParameters,
  type VideoAnnotationDocument,
  type VideoAnnotationDocumentRef,
  type VideoAnnotationFrame,
  type VideoAnnotationKeyframe,
  type VideoAnnotationMaterialProjection,
  type VideoAnnotationSaveRequest,
  type VideoAnnotationSaveResult,
  type VideoPrimarySourceIdentity,
  videoAnnotationDescription,
  videoAnnotationEntryId,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import {
  installPortableVideoAnnotation,
  type PortableVideoAnnotation,
  parsePortableVideoAnnotation,
} from './VideoAnnotationPortable'
import { composeVideoAnnotationImage, validateVideoAnnotationObjects } from './videoAnnotationRendering'
import { extractNativeVideoFrame } from './NativeVideoFrameExtraction'

type SourceFile = Readonly<{ filePath: string; contentHash?: string }>
type StoredFrame = Readonly<{ source: VideoPrimarySourceIdentity; frame: VideoAnnotationFrame; assetId: string }>
export type PreparedVideoAnnotations = Readonly<{
  frames: readonly Readonly<{
    assetId: string
    contentHash: string
    timestamp: number
    frameId: string
    entryId: string
    description: string
  }>[]
  editRange?: Readonly<{ startSeconds: number; endSeconds: number }>
}>
type Dependencies = Readonly<{
  directory: string
  allowedRoots: readonly string[]
  resolveSource(source: VideoPrimarySourceIdentity): Promise<SourceFile | undefined>
  transcoder?: string
}>
const hash = (input: string | Buffer): string => createHash('sha256').update(input).digest('hex')
const idPattern = /^[a-f0-9]{64}$/u
const fail = (): never => {
  throw new Error('视频标注资源无效或原视频已变化，请重新打开编辑器。')
}
const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b)
const sourceIdentity = (input: unknown): VideoPrimarySourceIdentity =>
  parseVideoOperationParameters({ primarySource: input })?.primarySource ?? fail()
const refValue = (input: unknown): VideoAnnotationDocumentRef => {
  const ref = input as VideoAnnotationDocumentRef
  if (
    !ref ||
    !idPattern.test(ref.id) ||
    !Number.isSafeInteger(ref.version) ||
    ref.version < 1 ||
    !idPattern.test(ref.sourceRevision) ||
    Object.keys(ref).length !== 3
  )
    return fail()
  return ref
}
const exists = async (path: string): Promise<boolean> => (await lstat(path).catch(() => undefined))?.isFile() === true

/** Main owns immutable documents, exact source frames and private derived images. */
export class VideoAnnotationService {
  private readonly pending = new Map<string, Promise<VideoAnnotationFrame>>()
  constructor(private readonly dependencies: Dependencies) {}
  private path(kind: string, id: string, extension = 'json'): string {
    if (!idPattern.test(id) || !['frames', 'documents', 'images', 'exports'].includes(kind)) return fail()
    return join(this.dependencies.directory, kind, `${id}.${extension}`)
  }
  private async write(kind: string, id: string, bytes: string | Buffer, extension = 'json'): Promise<void> {
    const directory = join(this.dependencies.directory, kind)
    await mkdir(directory, { recursive: true })
    const base = await realpath(this.dependencies.directory),
      target = await realpath(directory)
    if (relative(base, target) !== kind || (await lstat(directory)).isSymbolicLink()) return fail()
    const path = this.path(kind, id, extension)
    if (await exists(path)) return
    const temporary = join(directory, `${id}-${randomUUID()}.tmp`)
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, path)
  }
  private async read<T>(kind: string, id: string): Promise<T> {
    const bytes = await readBoundedRegularFile(this.path(kind, id), 8 * 1024 * 1024)
    return JSON.parse(bytes.toString('utf8')) as T
  }
  private async source(
    source: VideoPrimarySourceIdentity,
  ): Promise<{ filePath: string; revision: string; duration: number }> {
    const resolved = await this.dependencies.resolveSource(source)
    if (!resolved) return fail()
    const file = await realpath(resolved.filePath),
      info = await lstat(resolved.filePath)
    if (!info.isFile() || info.isSymbolicLink()) return fail()
    const roots = await Promise.all(this.dependencies.allowedRoots.map((root) => realpath(root).catch(() => root)))
    if (
      !roots.some((root) => {
        const rel = relative(root, file)
        return rel.length > 0 && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
      })
    )
      return fail()
    const bytes = await readBoundedRegularFile(file, 200 * 1024 * 1024),
      revision = hash(bytes)
    if (resolved.contentHash && resolved.contentHash !== revision) return fail()
    const facts = await inspectVideoInputFile(file, 'Video')
    if (!facts.durationSeconds || !Number.isFinite(facts.durationSeconds) || facts.durationSeconds <= 0)
      throw new Error('无法读取原视频时长。')
    return { filePath: file, revision, duration: facts.durationSeconds }
  }
  private async image(bytes: Buffer): Promise<string> {
    const identity = hash(bytes)
    await this.write('images', identity, bytes, 'png')
    return `video-annotation-${identity}`
  }
  async capture(input: unknown): Promise<VideoAnnotationFrame> {
    const request = input as { source: unknown; timestamp: number }
    if (
      !request ||
      Object.keys(request).some((key) => !['source', 'timestamp'].includes(key)) ||
      !Number.isFinite(request.timestamp) ||
      request.timestamp < 0
    )
      return fail()
    const source = sourceIdentity(request.source),
      original = await this.source(source)
    if (request.timestamp > original.duration) return fail()
    const timestamp = Math.min(request.timestamp, Math.max(0, original.duration - 0.05)),
      id = hash(JSON.stringify({ source, revision: original.revision, timestamp }))
    if (await exists(this.path('frames', id))) return (await this.read<StoredFrame>('frames', id)).frame
    const existing = this.pending.get(id)
    if (existing) return existing
    const operation = (async () => {
      const extracted = await extractNativeVideoFrame(original.filePath, timestamp, this.dependencies.transcoder)
      if (hash(await readBoundedRegularFile(original.filePath, 200 * 1024 * 1024)) !== original.revision) return fail()
      const metadata = await sharp(extracted.bytes).metadata()
      if (!metadata.width || !metadata.height) return fail()
      const assetId = await this.image(extracted.bytes)
      const frame: VideoAnnotationFrame = {
        id,
        sourceRevision: original.revision,
        timestamp: extracted.timestamp,
        requestedTimestamp: request.timestamp,
        width: metadata.width,
        height: metadata.height,
        durationSeconds: original.duration,
        previewUrl: `hoodmagic-image://generation-content/${assetId.slice('video-annotation-'.length)}`,
      }
      await this.write('frames', id, JSON.stringify({ source, frame, assetId } satisfies StoredFrame))
      return frame
    })()
    this.pending.set(id, operation)
    try {
      return await operation
    } finally {
      this.pending.delete(id)
    }
  }
  async load(input: unknown): Promise<VideoAnnotationDocument> {
    const reference = refValue(input),
      document = await this.read<VideoAnnotationDocument>('documents', reference.id)
    if (
      ![1, 2, 3].includes(document.schemaVersion) ||
      !same(document.reference, reference) ||
      !Array.isArray(document.keyframes) ||
      document.keyframes.length > 30
    )
      return fail()
    const source = sourceIdentity(document.source)
    const { reference: _reference, ...saved } = document
    if (hash(JSON.stringify({ ...saved, version: reference.version })) !== reference.id) return fail()
    // Keep immutable instructions and saved previews readable when originals are offline.
    // Capture/save/prepare still require and reverify the exact original.
    const resolved = await this.dependencies.resolveSource(source)
    const original = resolved && (await exists(resolved.filePath)) ? await this.source(source) : undefined
    if (original && original.revision !== reference.sourceRevision) return fail()
    const seen = new Set<string>()
    const keyframes = []
    for (const item of document.keyframes) {
      const entryId = videoAnnotationEntryId(item),
        description = videoAnnotationDescription(item)
      if (
        !isVideoAnnotationEntryId(entryId) ||
        !isVideoAnnotationDescription(description) ||
        seen.has(entryId) ||
        !item.frame ||
        !idPattern.test(item.frame.id) ||
        item.frame.sourceRevision !== reference.sourceRevision ||
        !Number.isFinite(item.frame.timestamp) ||
        item.frame.timestamp < 0 ||
        item.frame.timestamp > (original?.duration ?? item.frame.durationSeconds) ||
        (document.schemaVersion !== 1 && item.entryId === undefined) ||
        (document.schemaVersion === 2 && item.description === undefined)
      )
        return fail()
      seen.add(entryId)
      keyframes.push({ ...item, entryId, description, objects: validateVideoAnnotationObjects(item.objects) })
    }
    return { ...document, keyframes }
  }
  /** Main-only frozen editor snapshot. URLs and local paths stay out of the portable payload. */
  async portable(reference: VideoAnnotationDocumentRef): Promise<{
    payload: PortableVideoAnnotation
    originals: readonly { contentHash: string; filePath: string; sizeBytes: number; width: number; height: number }[]
  }> {
    const document = await this.load(reference),
      original = await this.source(document.source)
    const originals = [],
      frames = []
    for (const keyframe of document.keyframes) {
      const stored = await this.read<StoredFrame>('frames', keyframe.frame.id)
      if (!same(stored.source, document.source) || !same(stored.frame, keyframe.frame)) return fail()
      const asset = await this.getAsset(stored.assetId)
      if (!asset?.localFilePath || !asset.contentHash || !asset.sizeBytes || !asset.width || !asset.height)
        return fail()
      originals.push({
        contentHash: asset.contentHash,
        filePath: asset.localFilePath,
        sizeBytes: asset.sizeBytes,
        width: asset.width,
        height: asset.height,
      })
      const rendered = await this.renderLocal(keyframe, document.source)
      if (
        !rendered.localFilePath ||
        !rendered.contentHash ||
        !rendered.width ||
        !rendered.height ||
        !rendered.sizeBytes
      )
        return fail()
      originals.push({
        contentHash: rendered.contentHash,
        filePath: rendered.localFilePath,
        sizeBytes: rendered.sizeBytes,
        width: rendered.width,
        height: rendered.height,
      })
      frames.push({
        renderedContentHash: rendered.contentHash,
        entryId: videoAnnotationEntryId(keyframe),
        description: videoAnnotationDescription(keyframe),
        timestamp: keyframe.frame.timestamp,
        requestedTimestamp: keyframe.frame.requestedTimestamp,
        width: keyframe.frame.width,
        height: keyframe.frame.height,
        durationSeconds: keyframe.frame.durationSeconds,
        contentHash: asset.contentHash,
        objects: keyframe.objects,
      })
    }
    const payload = parsePortableVideoAnnotation({
      schemaVersion: 2,
      sourceRevision: reference.sourceRevision,
      version: reference.version,
      durationSeconds: original.duration,
      frames,
      ...(document.editRange ? { editRange: document.editRange } : {}),
    })
    return { payload, originals: [...new Map(originals.map((item) => [item.contentHash, item])).values()] }
  }
  async installPortable(
    input: Omit<Parameters<typeof installPortableVideoAnnotation>[0], 'directory'>,
  ): Promise<VideoAnnotationDocumentRef> {
    return installPortableVideoAnnotation({ ...input, directory: this.dependencies.directory })
  }
  async save(input: unknown): Promise<VideoAnnotationDocumentRef> {
    const request = input as VideoAnnotationSaveRequest
    if (
      !request ||
      Object.keys(request).some(
        (key) => !['source', 'previous', 'keyframes', 'editRange', 'schemaVersion'].includes(key),
      ) ||
      (request.schemaVersion !== undefined && request.schemaVersion !== 3) ||
      !Array.isArray(request.keyframes) ||
      request.keyframes.length > 30
    )
      return fail()
    const source = sourceIdentity(request.source),
      original = await this.source(source)
    const range = parseVideoOperationParameters({ editRange: request.editRange })
    if (!range || (range.editRange && range.editRange.endSeconds > original.duration)) return fail()
    const previous = request.previous ? await this.load(request.previous) : undefined
    if (previous && (!same(previous.source, source) || previous.reference.sourceRevision !== original.revision))
      return fail()
    const seen = new Set<string>()
    const entries = new Set<string>()
    const keyframes: VideoAnnotationKeyframe[] = []
    for (const inputFrame of request.keyframes) {
      if (
        !inputFrame ||
        Object.keys(inputFrame).some((key) => !['frameId', 'objects', 'entryId', 'description'].includes(key)) ||
        !idPattern.test(inputFrame.frameId) ||
        seen.has(inputFrame.frameId)
      )
        return fail()
      seen.add(inputFrame.frameId)
      const stored = await this.read<StoredFrame>('frames', inputFrame.frameId)
      if (!same(source, stored.source) || stored.frame.sourceRevision !== original.revision) return fail()
      const objects = validateVideoAnnotationObjects(inputFrame.objects)
      const existing = previous?.keyframes.find((item) =>
        inputFrame.entryId ? videoAnnotationEntryId(item) === inputFrame.entryId : item.frame.id === stored.frame.id,
      )
      const entryId = inputFrame.entryId ?? (existing ? videoAnnotationEntryId(existing) : `frame-${stored.frame.id}`)
      const unified = request.schemaVersion === 3 || previous?.schemaVersion === 3
      const description = unified ? '' : (inputFrame.description ?? existing?.description ?? '')
      if (
        !isVideoAnnotationEntryId(entryId) ||
        !isVideoAnnotationDescription(description) ||
        entries.has(entryId) ||
        (existing && entryId !== videoAnnotationEntryId(existing))
      )
        return fail()
      entries.add(entryId)
      // An explicitly retained saved entry keeps its image when only its prose is cleared.
      // Omission from keyframes is the deletion command; new empty captures stay unregistered.
      if (unified || existing || objects.length || description.trim())
        keyframes.push({ entryId, description, frame: stored.frame, objects })
    }
    if (request.schemaVersion !== 3 && previous?.schemaVersion !== 3)
      keyframes.sort((a, b) => a.frame.timestamp - b.frame.timestamp)
    const base = {
      schemaVersion: request.schemaVersion === 3 || previous?.schemaVersion === 3 ? (3 as const) : (2 as const),
      source,
      keyframes,
      ...(range.editRange ? { editRange: range.editRange } : {}),
    }
    // Build only local original-size images before publishing an immutable document.
    // A failed render cannot produce a successful save or require a model/upload.
    for (const keyframe of keyframes) await this.renderLocal(keyframe, source)
    if (previous && same({ ...previous, reference: undefined }, { ...base, reference: undefined }))
      return previous.reference
    const version = (previous?.reference.version ?? 0) + 1,
      id = hash(JSON.stringify({ ...base, version }))
    const reference = { id, version, sourceRevision: original.revision }
    await this.write('documents', id, JSON.stringify({ ...base, reference }))
    return reference
  }
  async getAsset(assetId: string): Promise<AssetItem | undefined> {
    const identity = /^video-annotation-([a-f0-9]{64})$/u.exec(assetId)?.[1]
    if (!identity) return undefined
    const filePath = this.path('images', identity, 'png')
    if (!(await exists(filePath))) return undefined
    const bytes = await readBoundedRegularFile(filePath, 64 * 1024 * 1024)
    if (hash(bytes) !== identity) return fail()
    const metadata = await sharp(bytes).metadata()
    return {
      id: assetId,
      name: '视频标注帧',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      assetUrl: `hoodmagic-image://artifact/${assetId}`,
      url: `hoodmagic-image://artifact/${assetId}`,
      localFilePath: filePath,
      mimeType: 'image/png',
      sizeBytes: bytes.length,
      contentHash: identity,
      width: metadata.width!,
      height: metadata.height!,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
  }
  async nativeContent(contentHash: string) {
    const asset = await this.getAsset(`video-annotation-${contentHash}`)
    if (!asset?.localFilePath) return undefined
    return {
      contentHash,
      mimeType: 'image/png' as const,
      sizeBytes: asset.sizeBytes!,
      bytes: await readBoundedRegularFile(asset.localFilePath, 64 * 1024 * 1024),
    }
  }
  private async renderLocal(keyframe: VideoAnnotationKeyframe, source: VideoPrimarySourceIdentity): Promise<AssetItem> {
    const stored = await this.read<StoredFrame>('frames', keyframe.frame.id)
    if (!same(stored.source, source) || !same(stored.frame, keyframe.frame)) return fail()
    // Description, entry ID, UI size and display scaling are deliberately excluded.
    const key = hash(
      JSON.stringify({
        sourceRevision: keyframe.frame.sourceRevision,
        original: stored.assetId,
        objects: keyframe.objects,
        renderer: 2,
      }),
    )
    let exported: { assetId: string } | undefined
    if (await exists(this.path('exports', key))) exported = await this.read('exports', key)
    const cached = exported ? await this.getAsset(exported.assetId) : undefined
    if (cached) return cached
    const original = await this.getAsset(stored.assetId)
    if (!original?.localFilePath)
      throw Object.assign(new Error('原始视频帧缺失，请恢复原件后重试。'), {
        code: 'video_annotation_original_missing',
      })
    const { width, height } = keyframe.frame
    const bytes = await composeVideoAnnotationImage(
      await readBoundedRegularFile(original.localFilePath, 64 * 1024 * 1024),
      keyframe.objects,
      width,
      height,
    )
    const assetId = await this.image(bytes)
    await this.write('exports', key, JSON.stringify({ assetId }))
    return (await this.getAsset(assetId)) ?? fail()
  }
  /** Local-only full-resolution materials. This never calls a provider or uploads. */
  async project(reference: unknown): Promise<readonly VideoAnnotationMaterialProjection[]> {
    const document = await this.load(reference)
    const materials = []
    for (const keyframe of document.keyframes) {
      const asset = await this.renderLocal(keyframe, document.source)
      materials.push({
        entryId: videoAnnotationEntryId(keyframe),
        frameId: keyframe.frame.id,
        timestamp: keyframe.frame.timestamp,
        imageAssetId: asset.id,
        previewUrl: `hoodmagic-image://generation-content/${asset.contentHash}`,
        description: videoAnnotationDescription(keyframe),
      })
    }
    return materials
  }
  async saveWithMaterials(input: unknown): Promise<VideoAnnotationSaveResult> {
    const document = await this.save(input)
    return { document, materials: await this.project(document) }
  }
  /** Submission-only derivative. Provider padding/scaling never changes editor originals. */
  async prepare(
    reference: VideoAnnotationDocumentRef,
    source: VideoPrimarySourceIdentity,
  ): Promise<PreparedVideoAnnotations> {
    const document = await this.load(reference)
    if (!same(document.source, source) || (await this.source(source)).revision !== reference.sourceRevision)
      return fail()
    const frames = []
    for (const keyframe of document.keyframes) {
      const local = await this.renderLocal(keyframe, source)
      const key = hash(JSON.stringify({ contentHash: local.contentHash, transport: 'seedance-2.5-v1' }))
      let exported: { assetId: string } | undefined
      if (await exists(this.path('exports', key))) exported = await this.read('exports', key)
      if (!exported || !(await this.getAsset(exported.assetId))) {
        const { width, height } = keyframe.frame
        const paddedWidth = Math.max(width, Math.ceil(height * 0.4)),
          paddedHeight = Math.max(height, Math.ceil(width / 2.5))
        const scale = Math.min(
          6000 / Math.max(paddedWidth, paddedHeight),
          Math.max(1, 300 / Math.min(paddedWidth, paddedHeight)),
        )
        const padded = await sharp(await readBoundedRegularFile(local.localFilePath!, 64 * 1024 * 1024))
          .extend({
            left: Math.floor((paddedWidth - width) / 2),
            right: Math.ceil((paddedWidth - width) / 2),
            top: Math.floor((paddedHeight - height) / 2),
            bottom: Math.ceil((paddedHeight - height) / 2),
            background: '#000000',
          })
          .png()
          .toBuffer()
        const bytes = await sharp(padded)
          .resize(Math.round(paddedWidth * scale), Math.round(paddedHeight * scale))
          .png()
          .toBuffer()
        if (bytes.length >= 30 * 1024 * 1024) throw new Error('标注参考图超过模型限制，请减少标记。')
        exported = { assetId: await this.image(bytes) }
        await this.write('exports', key, JSON.stringify(exported))
      }
      const asset = await this.getAsset(exported.assetId)
      if (!asset?.contentHash) return fail()
      frames.push({
        assetId: asset.id,
        contentHash: asset.contentHash,
        timestamp: keyframe.frame.timestamp,
        frameId: keyframe.frame.id,
        entryId: videoAnnotationEntryId(keyframe),
        description: videoAnnotationDescription(keyframe),
      })
    }
    return { frames, ...(document.editRange ? { editRange: document.editRange } : {}) }
  }
}
