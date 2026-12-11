import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'
import { parseBuffer } from 'music-metadata'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import type { StoryboardApi, StoryboardCellAddress, StoryboardCellVersion, StoryboardCommandReceipt, StoryboardMediaSource, StoryboardReferenceRole, StoryboardDraftReference } from '../../../shared/workbench/storyboardContracts'
import { parseStoryboardAddress, storyboardEnum, storyboardIdentity, storyboardInteger, storyboardRecord, StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { STORYBOARD_REFERENCE_ROLES } from '../../../shared/workbench/storyboardContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { managedContentUrl } from '../library/ManagedContentStore'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { ResolvedStoryboardOriginal } from './StoryboardShotCompiler'
import { extractStoryboardDocumentContext, STORYBOARD_DOCUMENT_EXTENSIONS } from './StoryboardDocumentText'

type Attach = { requestFingerprint?: string; commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; role: StoryboardReferenceRole; slotId?: string }
type DraftAttach = { requestFingerprint: string; commandId: string; target: StoryboardCellAddress; expectedDraftRevision: number }
const mediaExtensions = { image: ['png', 'jpg', 'jpeg', 'webp'], audio: ['wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus'], video: ['mp4', 'mov', 'webm', 'mkv'] } as const
export class StoryboardMediaService {
  private readonly pending = new Map<string, { fingerprint: string; task: Promise<StoryboardCommandReceipt | undefined> }>()
  constructor(private readonly store: WorkbenchStorePort, private readonly library: WorkbenchLibraryService, private readonly changed: (receipt: StoryboardCommandReceipt) => void) {}
  readonly import: StoryboardApi['importStoryboardCellMedia'] = request => this.serial(request.commandId, workbenchFingerprint(request), async () => {
    storyboardRecord(request, ['commandId', 'target', 'expectedValueRevision', 'role', 'slotId'])
    const input = { ...this.parse(request), requestFingerprint: workbenchFingerprint(request) }, existing = await this.receipt(input)
    if (existing) return existing
    await this.requireTarget(input); await this.library.initialize()
    const document = await this.store.workbench({ type: 'getStoryboardBook', input: { bookId: input.target.bookId } })
    const kind = document.columns.find(column => column.columnId === input.target.columnId)?.kind
    const mediaKind = kind === 'motion' ? 'video' : kind
    const extensions = mediaKind === 'image' || mediaKind === 'audio' || mediaKind === 'video' ? [...mediaExtensions[mediaKind]] : [...mediaExtensions.image, ...mediaExtensions.audio, ...mediaExtensions.video]
    const selected = await this.library.dependencies.dialog.showOpenDialog({ properties: input.slotId ? ['openFile'] : ['openFile', 'multiSelections'], filters: [{ name: 'Storyboard media', extensions }] })
    if (selected.canceled || !selected.filePaths[0]) return undefined
    if (input.slotId) return this.attachFile(input, selected.filePaths[0], basename(selected.filePaths[0]))
    if (selected.filePaths.length > 100) throw new StoryboardInputError('storyboard_input_invalid', 'Select at most 100 originals at once.')
    const versions: StoryboardCellVersion[] = []
    for (const [index, filePath] of selected.filePaths.entries()) versions.push(await this.importVersion(input, filePath, basename(filePath), undefined, ':' + index))
    const receipt = await this.store.workbench({ type: 'attachStoryboardMediaBatch', input: { ...input, requestFingerprint: input.requestFingerprint!, versions } })
    this.changed(receipt); return receipt
  })
  readonly importDraftReference: StoryboardApi['importStoryboardDraftReference'] = request => this.serial(request.commandId, workbenchFingerprint(request), async () => {
    storyboardRecord(request, ['commandId', 'target', 'expectedDraftRevision', 'mediaKind'])
    const input = this.parseDraftAttach(request), kind = storyboardEnum(request.mediaKind, ['image', 'video', 'audio', 'file'])
    const existing = await this.draftReceipt(input); if (existing) return existing
    await this.requireDraftTarget(input); await this.library.initialize()
    if(kind==='file'){
      const document=await this.store.workbench({type:'getStoryboardBook',input:{bookId:input.target.bookId}})
      if(!document.columns.some(column=>column.columnId===input.target.columnId&&['text','motion'].includes(column.kind)&&!column.deletedAt))throw new StoryboardInputError('storyboard_cell_type_mismatch','General files can only be attached to a text generation draft.')
    }
    const selected = await this.library.dependencies.dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Generation reference', extensions: kind==='file'?[...STORYBOARD_DOCUMENT_EXTENSIONS,...mediaExtensions.image,...mediaExtensions.audio,...mediaExtensions.video]:[...mediaExtensions[kind]] }] })
    if (selected.canceled || !selected.filePaths[0]) return undefined
    return this.attachDraftFile(input, selected.filePaths[0], basename(selected.filePaths[0]), kind==='file'?undefined:kind)
  })
  readonly attachDraftLibrary: StoryboardApi['attachStoryboardDraftLibrarySelection'] = async request => {
    storyboardRecord(request, ['commandId', 'target', 'expectedDraftRevision', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'])
    const input = this.parseDraftAttach(request), existing = await this.draftReceipt(input); if (existing) return existing
    await this.requireDraftTarget(input); await this.library.initialize()
    const selected = await this.library.sources.requireEntry(storyboardIdentity(request.entryId)), placementId = storyboardIdentity(request.placementId)
    if (selected.entry.revision !== storyboardInteger(request.expectedEntryRevision) || !selected.placements.some(item => item.id === placementId && !item.deletedAt)) throw new StoryboardInputError('storyboard_selection_changed', 'Select the current library original again.')
    const placementRevision = request.expectedPlacementRevision === undefined ? selected.placements.find(item => item.id === placementId && item.scope.kind === 'local')?.revision : storyboardInteger(request.expectedPlacementRevision)
    const source = await this.checkedLibrarySelection(() => this.library.sources.resolveSelection(selected.entry.id, placementId, selected.entry.revision, placementRevision))
    const validateSelection = async () => { await this.checkedLibrarySelection(() => this.library.sources.requireSelection(selected.entry.id, placementId, selected.entry.revision, placementRevision)) }
    if ('text' in source) {
      const content = await this.library.managed.importText(selected.entry.title, source.text, source.mimeType === 'text/markdown' ? 'markdown' : 'plain', 'storyboard-draft-import:' + input.commandId)
      const original = await this.library.managed.resolve(content.id)
      return this.attachDraftFile(input, original.filePath, source.originalName, undefined, { entryId: selected.entry.id, placementId }, validateSelection)
    }
    return this.attachDraftFile(input, source.filePath, source.originalName, undefined, { entryId: selected.entry.id, placementId }, validateSelection)
  }
  readonly draftReferencePreviews: StoryboardApi['getStoryboardDraftReferencePreviews'] = async input => {
    const target = parseStoryboardAddress(input), cell = await this.store.workbench({ type: 'getStoryboardCell', input: { target } })
    const result: { referenceId: string; source: StoryboardMediaSource }[] = []
    for (const reference of [...cell.draft.references ?? []].sort((a, b) => a.order - b.order)) {
      const source = reference.source
      if (source.kind !== 'managed' && source.kind !== 'library') continue
      let original: ResolvedStoryboardOriginal | undefined
      try { original = await this.original(source.contentId) } catch (error) { if (!['content_missing', 'ENOENT'].includes((error as { code?: string }).code ?? '')) throw error }
      result.push({ referenceId: reference.referenceId, source: { contentId: source.contentId, mediaKind: source.mediaKind, name: source.name, availability: original ? 'available' : 'missing', ...(original ? { previewUrl: managedContentUrl(source.contentId), width: original.width, height: original.height, durationMs: original.durationMs } : {}) } })
    }
    return result
  }
  readonly documentReferenceText:StoryboardApi['getStoryboardDocumentReferenceText']=async request=>{
    storyboardRecord(request,['target','referenceId'])
    const target=parseStoryboardAddress(request.target),referenceId=storyboardIdentity(request.referenceId)
    const cell=await this.store.workbench({type:'getStoryboardCell',input:{target}}),source=cell.draft.references?.find(reference=>reference.referenceId===referenceId)?.source
    if(source?.kind!=='document')throw new StoryboardInputError('storyboard_reference_missing','This document reference is unavailable in the current cell.')
    const original=await this.library.managed.resolve(source.textContentId)
    if(original.content.contentKind!=='text')throw new StoryboardInputError('storyboard_reference_missing','The extracted document text is unavailable.')
    return {name:source.name,text:new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedRegularFile(original.filePath,2*1024**2))}
  }
  readonly attachLibrary: StoryboardApi['attachStoryboardLibrarySelection'] = async request => {
    storyboardRecord(request, ['commandId', 'target', 'expectedValueRevision', 'role', 'slotId', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'])
    const input = { ...this.parse(request), requestFingerprint: workbenchFingerprint(request) }, existing = await this.receipt(input); if (existing) return existing
    await this.requireTarget(input); await this.library.initialize()
    const selected = await this.library.sources.requireEntry(storyboardIdentity(request.entryId))
    if (selected.entry.revision !== storyboardInteger(request.expectedEntryRevision) || !selected.placements.some(item => item.id === storyboardIdentity(request.placementId) && !item.deletedAt)) throw new StoryboardInputError('storyboard_selection_changed', 'Select the current library original again.')
    const placementId = storyboardIdentity(request.placementId)
    const placementRevision = request.expectedPlacementRevision === undefined ? selected.placements.find(item => item.id === placementId && item.scope.kind === 'local')?.revision : storyboardInteger(request.expectedPlacementRevision)
    const source = await this.checkedLibrarySelection(() => this.library.sources.resolveSelection(selected.entry.id, placementId, selected.entry.revision, placementRevision))
    if (!('filePath' in source)) throw new StoryboardInputError('storyboard_reference_missing', 'The selected item has no available local media original.')
    return this.attachFile(input, source.filePath, source.originalName, undefined, async () => { await this.checkedLibrarySelection(() => this.library.sources.requireSelection(selected.entry.id, placementId, selected.entry.revision, placementRevision)) })
  }
  readonly attachDirector: StoryboardApi['attachStoryboardDirectorExport'] = async request => {
    storyboardRecord(request, ['commandId', 'target', 'expectedValueRevision', 'role', 'slotId', 'exportId'])
    const input = { ...this.parse(request), requestFingerprint: workbenchFingerprint(request) }, existing = await this.receipt(input); if (existing) return existing
    await this.requireTarget(input); await this.library.initialize()
    const output = await this.store.workbench({ type: 'getDirectorOutput', input: { exportId: storyboardIdentity(request.exportId) } })
    if (!output) throw new StoryboardInputError('storyboard_reference_missing', 'The frozen director export is unavailable.')
    const source = await this.library.managed.resolve(output.contentId)
    const snapshot = output.snapshot
    return this.attachFile(input, source.filePath, source.content.originalName, { exportId: output.exportId, sceneId: snapshot.sceneId, sceneRevision: snapshot.sceneRevision, shotId: snapshot.shotId, cameraId: snapshot.cameraId })
  }
  readonly previews: StoryboardApi['getStoryboardCellPreviews'] = async input => {
    const target = parseStoryboardAddress(input)
    const cell = await this.store.workbench({ type: 'getStoryboardCell', input: { target } })
    if (cell.value.kind !== 'media' && cell.value.kind !== 'motion') return []
    const previews: { slotId: string; versionId: string; source: StoryboardMediaSource }[] = []
    for (const slot of cell.value.slots) {
      if (!slot.selectedVersionId) continue
      const version = await this.store.workbench({ type: 'getStoryboardVersion', input: { versionId: slot.selectedVersionId } })
      if (!version || version.cellId !== target.cellId || !version.mediaSource) continue
      const source = version.mediaSource
      let available = false
      try { await this.library.managed.resolve(source.contentId); available = true } catch (error) { if (!['content_missing', 'ENOENT'].includes((error as { code?: string }).code ?? '')) throw error }
      const { previewUrl: _storedUrl, ...safeSource } = source
      previews.push({ slotId: slot.slotId, versionId: version.versionId, source: { ...safeSource, availability: available ? 'available' : 'missing', ...(available ? { previewUrl: managedContentUrl(source.contentId) } : {}) } })
    }
    return previews
  }
  async original(contentId: string): Promise<ResolvedStoryboardOriginal | undefined> {
    try {
      const { content, filePath } = await this.library.managed.resolve(contentId)
      if (content.contentKind !== 'image' && content.contentKind !== 'video' && content.contentKind !== 'audio') return undefined
      // A stored audio original is not yet a video-model reference. Preserve supported
      // generated formats; the selected model applies its own codec/size policy later.
      const facts = content.contentKind === 'audio'
        ? await (async () => {
          const bytes = await readBoundedRegularFile(filePath, 100 * 1024 * 1024)
          const metadata = await parseBuffer(bytes, { mimeType: content.mimeType }, { duration: true, skipCovers: true })
          if (!Number.isFinite(metadata.format.duration) || (metadata.format.duration ?? 0) <= 0) throw new StoryboardInputError('storyboard_original_invalid', 'The audio original has no verified duration.')
          return { durationSeconds: metadata.format.duration, width: undefined, height: undefined, displayWidth: undefined, displayHeight: undefined }
        })()
        : await inspectVideoInputFile(filePath, content.contentKind === 'image' ? 'Image' : 'Video')
      return { contentId: content.id, sha256: content.sha256, mediaKind: content.contentKind, mimeType: content.mimeType, sizeBytes: content.sizeBytes, ...(facts.displayWidth ?? facts.width ? { width: facts.displayWidth ?? facts.width } : {}), ...(facts.displayHeight ?? facts.height ? { height: facts.displayHeight ?? facts.height } : {}), ...(facts.durationSeconds === undefined ? {} : { durationMs: facts.durationSeconds * 1000 }) }
    } catch (error) { if ((error as { code?: string }).code === 'content_missing' || (error as { code?: string }).code === 'ENOENT') return undefined; throw error }
  }
  private async attachFile(input: Attach, filePath: string, name: string, director?: StoryboardMediaSource['director'], validateSelection?: () => Promise<void>): Promise<StoryboardCommandReceipt> {
    const version = await this.importVersion(input, filePath, name, director)
    await validateSelection?.()
    const receipt = await this.store.workbench({ type: 'attachStoryboardMedia', input: { ...input, version } })
    this.changed(receipt); return receipt
  }
  private async importVersion(input: Attach, filePath: string, name: string, director?: StoryboardMediaSource['director'], identitySuffix = ''): Promise<StoryboardCellVersion> {
    const imported = await this.library.managed.importFile(filePath, { ownerOperationId: 'storyboard-import:' + input.commandId, originalName: name })
    const original = await this.original(imported.content.id)
    if (!original) throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Choose a supported image, video or audio original.')
    const source: StoryboardMediaSource = { contentId: original.contentId, mediaKind: original.mediaKind, name, availability: 'available', previewUrl: managedContentUrl(original.contentId), ...(original.width === undefined ? {} : { width: original.width }), ...(original.height === undefined ? {} : { height: original.height }), ...(original.durationMs === undefined ? {} : { durationMs: original.durationMs }), ...(director ? { director } : {}) }
    // Original bytes may be shared by many cells; history belongs to this upload event.
    return { versionId: 'sbv-' + createHash('sha256').update(input.commandId + identitySuffix + ':' + original.contentId).digest('hex'), cellId: input.target.cellId, origin: 'import', mediaSource: source, createdAt: new Date().toISOString() }
  }
  private parseDraftAttach(request: { commandId: string; target: StoryboardCellAddress; expectedDraftRevision: number }): DraftAttach {
    return { commandId: storyboardIdentity(request.commandId), target: parseStoryboardAddress(request.target), expectedDraftRevision: storyboardInteger(request.expectedDraftRevision), requestFingerprint: workbenchFingerprint(request) }
  }
  private async checkedLibrarySelection<T>(action: () => Promise<T>): Promise<T> {
    try { return await action() }
    catch (error) {
      if (['library_selection_changed', 'preview_identity_changed'].includes((error as { code?: string })?.code ?? '')) throw new StoryboardInputError('storyboard_selection_changed', 'Select the current library original again.')
      throw error
    }
  }
  private async requireDraftTarget(input: DraftAttach): Promise<void> {
    const cell = await this.store.workbench({ type: 'getStoryboardCell', input: { target: input.target } })
    if (cell.draftRevision !== input.expectedDraftRevision) throw new StoryboardInputError('storyboard_revision_conflict', 'The generation draft changed before selecting a reference.')
  }
  private draftReceipt(input: DraftAttach) { return this.store.workbench({ type: 'getStoryboardCommandReceipt', input: { commandId: input.commandId, bookId: input.target.bookId, requestFingerprint: input.requestFingerprint } }) }
  private async attachDraftFile(input: DraftAttach, filePath: string, name: string, expectedKind?: 'image' | 'video' | 'audio', library?: { entryId: string; placementId: string }, validateSelection?: () => Promise<void>): Promise<StoryboardCommandReceipt> {
    const imported = await this.library.managed.importFile(filePath, { ownerOperationId: 'storyboard-draft-import:' + input.commandId, originalName: name })
    if(!expectedKind&&STORYBOARD_DOCUMENT_EXTENSIONS.includes(extname(name).slice(1).toLowerCase())){
      const document=await this.store.workbench({type:'getStoryboardBook',input:{bookId:input.target.bookId}})
      if(!document.columns.some(column=>column.columnId===input.target.columnId&&!column.deletedAt&&['text','motion'].includes(column.kind)))throw new StoryboardInputError('storyboard_reference_unsupported','Documents can only be attached to text generation drafts.')
      const original=await this.library.managed.resolve(imported.content.id)
      const context=await extractStoryboardDocumentContext(original.filePath,name)
      const text=context.text || 'PDF 中没有可提取的文字；生成时将读取原文件的页面图像。'
      const extracted=await this.library.managed.importText(name,text,'plain','storyboard-draft-import:'+input.commandId)
      const reference:StoryboardDraftReference={referenceId:'sbr-'+createHash('sha256').update(input.commandId+':'+original.content.id).digest('hex'),order:0,source:{kind:'document',contentId:original.content.id,textContentId:extracted.id,name}}
      await validateSelection?.()
      const receipt=await this.store.workbench({type:'attachStoryboardDraftReference',input:{...input,reference}});this.changed(receipt);return receipt
    }
    const original = await this.original(imported.content.id)
    if (!original || expectedKind && original.mediaKind !== expectedKind) throw new StoryboardInputError('storyboard_cell_type_mismatch', 'Choose an original of the selected reference media kind.')
    const media = { contentId: original.contentId, mediaKind: original.mediaKind, name }
    const reference: StoryboardDraftReference = { referenceId: 'sbr-' + createHash('sha256').update(input.commandId + ':' + original.contentId).digest('hex'), order: 0, role: original.mediaKind === 'audio' ? 'reference_audio' : original.mediaKind === 'video' ? 'reference_video' : 'reference_image', source: library ? { ...media, kind: 'library', ...library } : { ...media, kind: 'managed' } }
    await validateSelection?.()
    const receipt = await this.store.workbench({ type: 'attachStoryboardDraftReference', input: { ...input, reference } })
    this.changed(receipt); return receipt
  }
  private parse(input: Attach): Attach {
    return { commandId: storyboardIdentity(input.commandId), target: parseStoryboardAddress(input.target), expectedValueRevision: storyboardInteger(input.expectedValueRevision), role: storyboardEnum(input.role, STORYBOARD_REFERENCE_ROLES), ...(input.slotId === undefined ? {} : { slotId: storyboardIdentity(input.slotId) }) }
  }
  private async requireTarget(input: Attach): Promise<void> {
    const cell = await this.store.workbench({ type: 'getStoryboardCell', input: { target: input.target } })
    if (cell.valueRevision !== input.expectedValueRevision) throw new StoryboardInputError('storyboard_revision_conflict', 'The cell changed before media selection.')
  }
  private receipt(input: Attach) { return this.store.workbench({ type: 'getStoryboardCommandReceipt', input: { commandId: input.commandId, bookId: input.target.bookId, ...(input.requestFingerprint === undefined ? {} : { requestFingerprint: input.requestFingerprint }) } }) }
  private serial(commandId: string, fingerprint: string, action: () => Promise<StoryboardCommandReceipt | undefined>): Promise<StoryboardCommandReceipt | undefined> {
    const previous = this.pending.get(commandId); if (previous) { if (previous.fingerprint !== fingerprint) throw new StoryboardInputError('storyboard_command_conflict', 'The command identity already has different input.'); return previous.task }
    const task = action(); this.pending.set(commandId, { fingerprint, task }); void task.finally(() => { if (this.pending.get(commandId)?.task === task) this.pending.delete(commandId) }).catch(() => {})
    return task
  }
}
