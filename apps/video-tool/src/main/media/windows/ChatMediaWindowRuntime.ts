import { createMediaSessionOwnerHost } from './MediaSessionOwnerHost'
import { createAnnotationJournalStore } from './VideoAnnotationTargetSupport'
import { ChatVideoOperationDraftService, parseChatVideoOperationJournal } from './ChatVideoOperationDraftService'
import { copyFile, lstat, mkdir, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { generationOwnerForExecution } from '@hoodmagic/generation-core'
import { canRegenerateHistoricalVideo } from '../../../shared/videoHistoryReplay'
import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { CHAT_MEDIA_WINDOW_CHANNELS as C, type ChatMediaSource, type ChatMediaWindowDraft } from '../../../shared/ipc/chatMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { toControlledImageArtifactUrl } from '../../images/registerImageArtifactProtocol'
import { toControlledMediaArtifactUrl } from '../registerMediaArtifactProtocol'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'
import { subscribeVideoToolDataCommitted } from '../../persistence/VideoToolDataEvents'
import { withWindowCloseDecision } from '../../security/ElectronWindowCloseBarrier'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import { broadcastMediaPlayback } from '../MediaPlaybackArbitration'
import { ChatMediaWindowService, ChatMediaWindowInputError, type ChatMediaWindowJournal, type ResolvedChatMedia } from './ChatMediaWindowService'
import { registerChatMediaWindowIpc } from './registerChatMediaWindowIpc'
import { createChatMediaWindowLocalAssetImporter, projectChatMediaWindowReferenceAssets } from './ChatMediaWindowLocalAssetImport'
import { createChatMediaWindowDocumentImporter } from './ChatMediaWindowDocumentImport'
import { resolveChatVideoAssetOriginal } from './ChatVideoAssetOriginal'

const inside = (root: string, target: string) => {
  const rel = relative(root, target)
  return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

export function createChatMediaWindowRuntime(options: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; mainModuleDirectory: string; isTrustedMain: WorkflowRuntimeSenderTrustPolicy }) {
  const { core, workflows } = options
  const preferences = async () => {
    const catalog = await core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
    // Catalog loading may await other work; read preferences only afterwards.
    const data = await core.readVideoToolData()
    return { theme: data.settings.appearanceTheme ?? 'dark', language: data.settings.interfaceLanguage ?? 'zh', models: catalog.models }
  }
  const assertChat = async (workspaceItemId: string) => {
    const data = await core.readVideoToolData()
    if (!data.workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat')) throw new ChatMediaWindowInputError('The originating Chat project is unavailable. Your saved draft is retained.')
    return data
  }
  const resolveSource = async (workspaceItemId: string, source: ChatMediaSource): Promise<ResolvedChatMedia> => {
    const data = await assertChat(workspaceItemId)
    if (source.kind === 'asset') return (await resolveChatVideoAssetOriginal(
      data.assetCache.items.find(item => item.id === source.assetId), core,
    )).source
    if (source.kind === 'image_artifact') {
      const artifact = data.imageArtifacts.find(item => item.id === source.artifactId)
      const task = artifact && data.imageTasks.find(item => item.id === artifact.taskId)
      if (!artifact || !task || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== workspaceItemId || !task.result?.artifactIds.includes(artifact.id)) throw new ChatMediaWindowInputError('Image source does not belong to this Chat.')
      const available = await core.getImageReferenceStagingService().readOwnedArtifact(artifact).then(() => true, () => false)
      return {
        kind: 'image', mediaUrl: toControlledImageArtifactUrl(artifact.id), title: task.request.prompt,
        revision: artifact.contentHash, width: artifact.width, height: artifact.height,
        modelConfigId: task.request.modelConfigId, availability: available ? 'available' : 'missing',
      }
    }
    if (source.kind === 'video_task') {
      const task = data.tasks.find(item => item.id === source.taskId)
      if (!task || task.conversationId !== workspaceItemId || task.origin?.kind === 'workflow' || task.status !== 'succeeded') throw new ChatMediaWindowInputError('Video source does not belong to this Chat or is not complete.')
      const info = task.localFilePath ? await stat(task.localFilePath).catch(() => undefined) : undefined
      const available = !!info?.isFile()
      const facts = available ? await inspectVideoInputFile(task.localFilePath!, 'Video').catch(() => undefined) : undefined
      const revision = available ? await sha256LocalFile(task.localFilePath!, info!.size) : `unavailable:${task.id}`
      return {
        kind: 'video', mediaUrl: toControlledMediaArtifactUrl(task.id), title: task.prompt ?? '',
        primarySource: { kind: 'video_task', taskId: task.id }, revision,
        width: facts?.width, height: facts?.height, durationSeconds: facts?.durationSeconds ?? task.outputDurationSeconds,
        modelConfigId: task.modelConfigId, availability: available ? 'available' : task.localSaveStatus === 'failed' ? 'local_save_failed' : 'missing',
      }
    }
    const host = workflows.getGenerationRuntimeHost(), run = await host.queries.getRun(source.runId)
    if (!run || run.status !== 'succeeded' || !run.artifactIds.includes(source.artifactId)) throw new ChatMediaWindowInputError('The generation source is unavailable.')
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || owner.workspaceItemId !== workspaceItemId) throw new ChatMediaWindowInputError('Generation artifact does not belong to this Chat.')
    const artifact = (await host.queries.getArtifacts(run.id)).find(a => a.id === source.artifactId && a.runId === run.id && a.nodeId === run.nodeId && a.availability === 'available')
    if (!artifact || artifact.mediaKind !== 'video') throw new ChatMediaWindowInputError('This Chat generation artifact is not a supported video original.')
    const original = await core.resolveVideoGenerationArtifact(artifact.id, artifact.contentIdentity)
    if (!original) throw new ChatMediaWindowInputError('The generation original is missing.')
    const facts = await inspectVideoInputFile(original.filePath, 'Video')
    return { kind: 'video', mediaUrl: toControlledMediaArtifactUrl(artifact.id), title: '', revision: original.sha256, primarySource: source, width: facts.width, height: facts.height, durationSeconds: facts.durationSeconds, modelConfigId: typeof run.configurationSnapshot.modelConfigId === 'string' ? run.configurationSnapshot.modelConfigId : undefined, availability: 'available' }
  }
  const publishPlayback = (caller: number, playerId: string) => {
    broadcastMediaPlayback({ playerId, webContentsId: caller })
  }
  const directory = join(core.getVideoToolDataDir(), 'chat-media-drafts')
  const journalPath = (key: string) => {
    if (!/^[a-f0-9]{64}$/u.test(key)) throw new ChatMediaWindowInputError('Invalid editor storage key.')
    return join(directory, `${key}.json`)
  }
  const readJournalFile = async (file: string): Promise<ChatMediaWindowJournal | undefined> => {
    const info = await lstat(file).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    if (!info) return undefined
    if (!info.isFile() || info.isSymbolicLink()) throw new ChatMediaWindowInputError('Saved editor draft cannot be read. It has not been overwritten.')
    try {
      const value: unknown = JSON.parse((await readBoundedRegularFile(file, 12 * 1024 * 1024)).toString('utf8'))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid saved draft.')
      return value as ChatMediaWindowJournal
    }
    catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined; throw new ChatMediaWindowInputError('Saved editor draft cannot be read. It has not been overwritten.') }
  }
  const operationDrafts = new ChatVideoOperationDraftService({
    store: createAnnotationJournalStore(join(core.getVideoToolDataDir(), 'chat-video-operation-drafts'), parseChatVideoOperationJournal),
    verify: async identity => {
      const resolved = await resolveSource(identity.workspaceItemId, identity.source)
      if (resolved.kind !== 'video' || resolved.availability !== 'available') throw new ChatMediaWindowInputError('The Chat video original is unavailable.')
      return { revision: resolved.revision }
    },
    save: request => core.getVideoAnnotationService().saveWithMaterials(request),
    project: reference => core.getVideoAnnotationService().project(reference),
    changed: event => {
      for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed() && !window.webContents.isDestroyed() &&
        options.isTrustedMain({ sender: window.webContents, senderFrame: window.webContents.mainFrame })) window.webContents.send(C.operationDraftChanged, event)
    },
  })
  let service!: ChatMediaWindowService
  const ownerHost = createMediaSessionOwnerHost({
    isTrustedMain: options.isTrustedMain,
    hasUnsavedEdits: owner => service.hasDirtyOwner(owner),
    closeOwner: owner => service.closeOwner(owner),
    readLanguage: async () => (await preferences()).language,
    unavailable: (() => { throw new ChatMediaWindowInputError('The media owner window is closed or untrusted.') }),
  })
  const windowFor = ownerHost.windowFor
  service = new ChatMediaWindowService({
    resolveSource, readEnvironment: preferences,
    readOperationDraft: (workspaceItemId, source) => operationDrafts.read({ workspaceItemId, source }),
    saveAnnotationTarget: (workspaceItemId, source, request, legacyDraft) => operationDrafts.save({ workspaceItemId, source, ...request }, legacyDraft),
    projectAnnotation: reference => core.getVideoAnnotationService().project(reference),
    loadJournal: key => {
      const file = journalPath(key)
      return serializeJsonPathOperation(file, () => readJournalFile(file))
    },
    mutateJournal: (key, update) => {
      const file = journalPath(key)
      return serializeJsonPathOperation(file, async () => {
        const journal = update(await readJournalFile(file))
        await mkdir(directory, { recursive: true })
        await atomicWriteJson(file, journal)
        return structuredClone(journal)
      })
    },
    assertOwnerActive: owner => { windowFor(owner) },
    publish: (owner, session) => { ownerHost.publish(owner, C.changed, session) },
    exportOriginal: async (ownerId, workspaceItemId, source, sessionId) => {
      const captured = await resolveSource(workspaceItemId, source)
      const data = await assertChat(workspaceItemId)
      const image = source.kind === 'image_artifact' ? data.imageArtifacts.find(a => a.id === source.artifactId) : undefined
      const task = source.kind === 'video_task' ? data.tasks.find(t => t.id === source.taskId) : undefined
      const asset = source.kind === 'asset' ? data.assetCache.items.find(item => item.id === source.assetId) : undefined
      const originalAsset = source.kind === 'asset' ? await resolveChatVideoAssetOriginal(asset, core) : undefined
      const extension = image ? image.mimeType === 'image/png' ? 'png' : image.mimeType === 'image/jpeg' ? 'jpg' : 'webp' : task?.localFilePath ? extname(task.localFilePath).slice(1) : originalAsset ? extname(originalAsset.original.filePath).slice(1) : 'mp4'
      const owner = windowFor(ownerId)
      if (!owner || owner.isDestroyed()) throw new ChatMediaWindowInputError('Download window closed.')
      const destination = await dialog.showSaveDialog(owner, { defaultPath: `${image?.id ?? task?.id ?? asset?.id ?? 'video'}.${extension}`, filters: [{ name: image ? 'Image' : 'Video', extensions: [extension] }] })
      if (destination.canceled || !destination.filePath) return { cancelled: true }
      windowFor(ownerId)
      await service.assertSession(ownerId, sessionId)
      const current = await resolveSource(workspaceItemId, source)
      if (captured.availability === 'available' && current.revision !== captured.revision)
        throw new ChatMediaWindowInputError('The original changed while selecting the export destination.')
      if (inside(core.getVideoToolDataDir(), destination.filePath)) throw new ChatMediaWindowInputError('Choose an export location outside managed application data.')
      if (image) {
        // The existing original reader verifies ownership, MIME, size and content before export.
        const bytes = await core.getImageReferenceStagingService().readOwnedArtifact(image)
        const { writeFile } = await import('node:fs/promises')
        await writeFile(destination.filePath, bytes)
      } else {
        const original = source.kind === 'asset'
          ? (await resolveChatVideoAssetOriginal((await assertChat(workspaceItemId)).assetCache.items.find(item => item.id === source.assetId), core)).original
          : task ? await core.getVideoTaskCoordinator().downloadTask(task.id)
          : source.kind === 'generation_artifact' ? await core.resolveVideoGenerationArtifact(source.artifactId) : undefined
        if (!original) throw new ChatMediaWindowInputError('The original is missing and could not be recovered.')
        await copyFile(original.filePath, destination.filePath)
      }
      return { cancelled: false }
    },
    submit: async (workspaceItemId, source, draft, taskId) => {
      const data = await assertChat(workspaceItemId)
      await resolveSource(workspaceItemId, source)
      if (draft.kind === 'image') {
        if (source.kind !== 'image_artifact') throw new ChatMediaWindowInputError('Invalid image editor source.')
        const artifact = data.imageArtifacts.find(a => a.id === source.artifactId)!
        const binding = await core.getMediaConfigurationV5Service().resolveRuntimeBinding(draft.modelConfigId, 'image')
        const reference = await core.getImageReferenceStagingService().stageArtifact(artifact)
        const stagedIds = [reference.referenceId]
        try {
          const mask = draft.mask ? await core.getImageReferenceStagingService().stageBytes({ name: 'edit-mask.png', mimeType: 'image/png', bytes: Buffer.from(draft.mask.base64, 'base64') }) : undefined
          if (mask) stagedIds.push(mask.referenceId)
          const created = await core.getImageTaskCoordinator().create({
            providerProfileId: binding.providerProfileId, modelConfigId: draft.modelConfigId,
            prompt: draft.prompt, size: draft.size, quality: draft.quality, outputFormat: draft.outputFormat, count: 1,
            origin: { kind: 'chat', workspaceItemId }, referenceImages: [{ source: 'staged_file', referenceId: reference.referenceId }],
            editMode: mask ? 'masked_edit' : 'reference', ...(mask ? { mask: { source: 'staged_file', referenceId: mask.referenceId } } : {}),
          }, { taskId })
          return { taskId: created.id }
        } finally { await core.getImageReferenceStagingService().release(stagedIds).catch(() => {}) }
      }
      const operation = draft.operationDraft
      const referenceIds = operation.referenceAssetIds ?? []
      const references = referenceIds.map(id => {
        const asset = data.assetCache.items.find(a => a.id === id && a.status === 'Active')
        if (!asset) throw new ChatMediaWindowInputError('A reference original is unavailable.')
        if (operation.source?.kind === 'asset' && operation.source.assetId === id) throw new ChatMediaWindowInputError('The primary video cannot also be an auxiliary reference.')
        return asset
      })
      const { source: primarySource, duration, aspectRatio, referenceAssetIds: _ids, direction: _direction, enableWebSearch, ...parameters } = operation
      const request: VideoGenerationRequest = {
        ...parameters, primarySource: primarySource!, mode: 'edit', conversationId: workspaceItemId, model: '',
        duration, ratio: aspectRatio ?? 'adaptive', generateAudio: operation.generateAudio ?? false,
        ...(enableWebSearch ? { tools: [{ type: 'web_search' }] } : {}),
        content: [{ type: 'text', text: operation.prompt }, ...references.map(asset => asset.assetType === 'Image' ? { type: 'image_url' as const, image_url: { url: asset.assetUrl }, role: 'reference_image' as const } : asset.assetType === 'Video' ? { type: 'video_url' as const, video_url: { url: asset.assetUrl }, role: 'reference_video' as const } : { type: 'audio_url' as const, audio_url: { url: asset.assetUrl }, role: 'reference_audio' as const })],
      }
      const created = await core.getVideoTaskCoordinator().createTask(request, { kind: 'quick_generate', conversationId: workspaceItemId }, { taskId })
      return { taskId: created.id }
    },
    findSubmission: async taskId => {
      const data = await core.readVideoToolData(), video = data.tasks.find(t => t.id === taskId), image = data.imageTasks.find(t => t.id === taskId)
      if (!video && !image) return undefined
      const videoUnknown = !!video && (
        (video.status === 'failed' && !canRegenerateHistoricalVideo(video)) ||
        (!video.providerTaskId && !['succeeded','failed','cancelled','expired'].includes(video.status))
      )
      const rejected = !!video && video.status === 'failed' && !video.providerTaskId && !videoUnknown
      return { taskId, status: image?.status === 'submission_unknown' || videoUnknown ? 'acceptance_unknown' as const : rejected ? 'failed' as const : 'accepted' as const }
    },
    captureAnnotation: (source, timestamp) => core.getVideoAnnotationService().capture({ source, timestamp }),
    loadAnnotation: ref => core.getVideoAnnotationService().load(ref),
    saveAnnotation: request => core.getVideoAnnotationService().save(request),
  })
  const pendingImports = new Set<number>()
  const importLocalAssets = createChatMediaWindowLocalAssetImporter({
    readSession: (child, sessionId) => service.read(child, sessionId),
    windowFor: child => windowFor(child),
    importAssets: (request, owner) => withWindowCloseDecision(owner, () => core.getLocalAssetUploadService().importLocalAssets(request, owner)),
    pendingImports,
  })
  const importDocument = createChatMediaWindowDocumentImporter({
    readSession: (child, sessionId) => service.read(child, sessionId),
    windowFor: child => windowFor(child),
    importDocument: owner => withWindowCloseDecision(owner, () => core.getVideoDocumentService().import(owner)),
    pendingImports,
  })
  const registration = registerChatMediaWindowIpc(ipcMain, {
    readOperationDraft: async input => {
      const value = input as { workspaceItemId?: unknown }
      if (typeof value?.workspaceItemId !== 'string') throw new TypeError('Invalid Chat video draft owner.')
      await assertChat(value.workspaceItemId)
      return operationDrafts.read(input)
    },
    writeOperationDraft: input => operationDrafts.write(input),
    saveOperationAnnotation: input => operationDrafts.save(input),
    service,
    isMain: event => options.isTrustedMain({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) }),
    playback: (event, value) => {
      if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['playerId','playing'].includes(key)) || !('playerId' in value) || typeof value.playerId !== 'string' || value.playerId.length > 256 || !('playing' in value) || typeof value.playing !== 'boolean') throw new TypeError('Invalid media playback intent.')
      if (value.playing) publishPlayback(event.sender.id, value.playerId)
    },
    listAssets: async (child, sessionId) => {
      await service.read(child, sessionId)
      return projectChatMediaWindowReferenceAssets((await core.readVideoToolData()).assetCache.items)
    },
    importDocument,
    importLocalAssets,
  })
  const unsubscribe = subscribeVideoToolDataCommitted(path => {
    if (path === core.getVideoToolDataStore().dataPath) void service.synchronize()
  })
  return { service, dispose: () => { unsubscribe(); registration.dispose(); service.dispose(); ownerHost.dispose() } }
}
