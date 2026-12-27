import { copyFile, lstat, mkdir, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { AssetItem } from '@hoodmagic/video-core'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import {
  CANVAS_MEDIA_WINDOW_CHANNELS as C,
  type CanvasMediaLocalAssetImportRequest,
  canvasMediaIdentifier,
} from '../../../shared/ipc/canvasMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'
import { subscribeVideoToolDataCommitted } from '../../persistence/VideoToolDataEvents'
import { withWindowCloseDecision } from '../../security/ElectronWindowCloseBarrier'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import { broadcastMediaPlayback } from '../MediaPlaybackArbitration'
import { createLegacyCanvasPickBinding } from './CanvasLegacyPickBinding'
import { createCanvasMediaGeneration } from './CanvasMediaWindowGeneration'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import {
  CANVAS_MEDIA_COMMAND_LIMIT,
  type CanvasMediaWindowJournal,
  CanvasMediaWindowService,
  canvasMediaFail as fail,
  canvasMediaRecord as record,
} from './CanvasMediaWindowService'
import { createCanvasMediaSourceResolver } from './CanvasMediaWindowSource'
import {
  CanvasVideoAnnotationTargetService,
  parseCanvasAnnotationTargetJournal,
} from './CanvasVideoAnnotationTargetService'
import { projectCanvasMediaWindowAsset } from './CanvasMediaAssetProjection'
import { createMediaSessionOwnerHost } from './MediaSessionOwnerHost'
import { registerCanvasMediaWindowIpc } from './registerCanvasMediaWindowIpc'
import {
  createAnnotationJournalStore,
  targetIdentifier,
  targetRecord,
  targetSource,
} from './VideoAnnotationTargetSupport'

const inside = (root: string, target: string) => {
  const path = relative(root, target)
  return !path || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
}
/** Separate Canvas-native host; only stateless bounds, asset projection and playback arbitration are reused. */
export function createCanvasMediaWindowRuntime(options: {
  core: MainCoreRuntime
  workflows: MainWorkflowRuntime
  mainModuleDirectory: string
  isTrustedMain: WorkflowRuntimeSenderTrustPolicy
}) {
  const { core, workflows } = options
  const preferences = async () => {
    const catalog = await core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
    const data = await core.readVideoToolData()
    return {
      theme: data.settings.appearanceTheme ?? 'dark',
      language: data.settings.interfaceLanguage ?? 'zh',
      models: catalog.models,
    }
  }
  const resolveSource = createCanvasMediaSourceResolver({ core, workflows })
  const resolveCanvasWorkspace = async (workspaceItemId: string) => {
    const { workspaceItems } = await core.readVideoToolData(), items = workspaceItems.filter(item => item.id === workspaceItemId), item = items[0]
    if (items.length !== 1 || item?.kind !== 'canvas' || workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === item.workflowOwnerId).length !== 1) return fail('The Canvas annotation owner is unavailable or ambiguous.')
    return { workspaceItemId, workflowId: createPrimaryWorkflow(item.workflowOwnerId).id, workflowOwnerId: item.workflowOwnerId }
  }
  const generation = createCanvasMediaGeneration({ core, workflows, resolveSource })
  const annotationTargets = new CanvasVideoAnnotationTargetService({
    store: createAnnotationJournalStore(
      join(core.getVideoToolDataDir(), 'canvas-annotation-targets'),
      parseCanvasAnnotationTargetJournal,
    ),
    repository: workflows.getWorkflowRepository(),
    resolveCanvasWorkspace,
    resolveSource,
    save: (request) => core.getVideoAnnotationService().saveWithMaterials(request),
    project: (reference) => core.getVideoAnnotationService().project(reference),
    getAsset: async (id) => (await core.readVideoToolData()).assetCache.items.find((item) => item.id === id),
    published: (event) => {
      for (const window of BrowserWindow.getAllWindows())
        if (
          !window.isDestroyed() &&
          !window.webContents.isDestroyed() &&
          options.isTrustedMain({ sender: window.webContents, senderFrame: window.webContents.mainFrame })
        )
          window.webContents.send(C.annotationSaved, event)
    },
  })
  const directory = join(core.getVideoToolDataDir(), 'canvas-media-drafts')
  const journalPath = (key: string) => {
    if (!/^[a-f0-9]{64}$/u.test(key)) return fail('Invalid Canvas editor storage identity.')
    return join(directory, `${key}.json`)
  }
  const readJournalFile = async (file: string): Promise<CanvasMediaWindowJournal | undefined> => {
    const info = await lstat(file).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    })
    if (!info) return undefined
    try {
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid journal file.')
      const value = record(JSON.parse((await readBoundedRegularFile(file, 12 * 1024 * 1024)).toString('utf8')), [
        'version',
        'revision',
        'draftRevision',
        'draft',
        'targetNodeId',
        'targetFingerprint',
        'commandId',
        'fingerprint',
        'submission',
        'sourceChanged',
        'commands',
      ])
      if (
        value.version !== 1 ||
        typeof value.revision !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(value.revision) ||
        !Number.isSafeInteger(value.draftRevision) ||
        Number(value.draftRevision) < 0
      )
        throw new Error('Invalid journal header.')
      if (value.draft !== undefined) {
        const draft = record(value.draft)
        if (draft.kind === 'image') {
          record(draft, ['kind', 'modelConfigId', 'prompt', 'size', 'quality', 'outputFormat', 'mask'])
          if (draft.mask !== undefined) record(draft.mask, ['base64', 'mimeType'])
        } else if (draft.kind === 'video') {
          record(draft, ['kind', 'operationDraft'])
          record(draft.operationDraft, [
            'source',
            'modelConfigId',
            'prompt',
            'duration',
            'resolution',
            'aspectRatio',
            'outputFormat',
            'direction',
            'referenceAssetIds',
            'attachments',
            'annotationDocument',
            'annotationPrompt',
            'editRange',
            'generateAudio',
            'watermark',
            'cameraFixed',
            'seed',
            'enableWebSearch',
            'returnLastFrame',
          ])
        } else throw new Error('Invalid saved editor draft.')
      }
      const validateSubmission = (input: unknown) => {
        const submission = record(input, [
          'status',
          'commandId',
          'runId',
          'taskId',
          'workflowId',
          'nodeId',
          'runStatus',
          'artifactIds',
          'error',
        ])
        if (!['idle', 'submitting', 'accepted', 'acceptance_unknown', 'failed'].includes(submission.status as string))
          throw new Error('Invalid command status.')
        for (const field of ['commandId', 'runId', 'taskId', 'workflowId', 'nodeId'])
          if (submission[field] !== undefined && !canvasMediaIdentifier(submission[field]))
            throw new Error('Invalid command identity.')
        if (
          submission.error !== undefined &&
          (typeof submission.error !== 'string' ||
            !/^(Canvas generation could not start\.|Acceptance is unknown\.)/u.test(submission.error))
        )
          throw new Error('Invalid saved diagnostic.')
        if (
          submission.artifactIds !== undefined &&
          (!Array.isArray(submission.artifactIds) || submission.artifactIds.some((id) => !canvasMediaIdentifier(id)))
        )
          throw new Error('Invalid saved results.')
      }
      if (value.submission !== undefined) validateSubmission(value.submission)
      if (value.commands !== undefined) {
        const commands = record(value.commands)
        if (Object.keys(commands).length > CANVAS_MEDIA_COMMAND_LIMIT) throw new Error('Command journal is too large.')
        for (const [id, input] of Object.entries(commands)) {
          if (!canvasMediaIdentifier(id)) throw new Error('Invalid saved command.')
          const receipt = record(input, ['fingerprint', 'command', 'submission'])
          const command = record(receipt.command, [
            'commandId',
            'graphCommandId',
            'targetNodeId',
            'targetFingerprint',
            'targetMustExist',
          ])
          if (command.targetMustExist !== undefined && typeof command.targetMustExist !== 'boolean')
            throw new Error('Invalid saved target admission.')
          if (
            ![command.commandId, command.graphCommandId, command.targetNodeId].every(canvasMediaIdentifier) ||
            typeof receipt.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/u.test(receipt.fingerprint)
          )
            throw new Error('Invalid saved command.')
          validateSubmission(receipt.submission)
        }
      }
      return value as CanvasMediaWindowJournal
    } catch {
      return fail('Saved Canvas editor draft cannot be read. It has not been overwritten.')
    }
  }
  let service!: CanvasMediaWindowService
  const ownerHost = createMediaSessionOwnerHost({
    isTrustedMain: options.isTrustedMain,
    hasUnsavedEdits: (owner) => service.hasDirtyOwner(owner),
    closeOwner: (owner) => service.closeOwner(owner),
    readLanguage: async () => (await preferences()).language,
    unavailable: () => fail('The media owner window is closed or untrusted.'),
  })
  const windowFor = ownerHost.windowFor
  service = new CanvasMediaWindowService({
    resolveSource,
    readEnvironment: preferences,
    ...generation,
    saveAnnotationTarget: (request, source, input, legacyDraft, targetNodeId) =>
      annotationTargets.save(request, source, input, legacyDraft, targetNodeId),
    projectAnnotation: (reference) => core.getVideoAnnotationService().project(reference),
    loadJournal: (key) => serializeJsonPathOperation(journalPath(key), () => readJournalFile(journalPath(key))),
    mutateJournal: (key, update) => {
      const file = journalPath(key)
      return serializeJsonPathOperation(file, async () => {
        const journal = update(await readJournalFile(file))
        await mkdir(directory, { recursive: true })
        await atomicWriteJson(file, journal)
        return structuredClone(journal)
      })
    },
    assertOwnerActive: (owner) => {
      windowFor(owner)
    },
    publish: (owner, session) => {
      ownerHost.publish(owner, C.changed, session)
    },
    exportOriginal: async (id, request, captured, sessionId) => {
      const owner = windowFor(id)
      const extension =
        captured.kind === 'image'
          ? captured.mimeType === 'image/jpeg'
            ? 'jpg'
            : captured.mimeType === 'image/webp'
              ? 'webp'
              : 'png'
          : extname(captured.filePath ?? '').slice(1) || 'mp4'
      return withWindowCloseDecision(owner, async () => {
        const destination = await dialog.showSaveDialog(owner, {
          defaultPath: `canvas-original.${extension}`,
          filters: [{ name: captured.kind === 'image' ? 'Image' : 'Video', extensions: [extension] }],
        })
        if (destination.canceled || !destination.filePath) return { cancelled: true }
        await service.assertSession(id, sessionId)
        if (inside(core.getVideoToolDataDir(), destination.filePath))
          return fail('Choose an export location outside managed application data.')
        const current = await resolveSource(request)
        if (current.revision !== captured.revision || windowFor(id) !== owner)
          return fail('The Canvas original changed or its download window closed.')
        // Source verification also awaits IO. Recheck this exact live session
        // immediately before starting the file write, never a newly opened one.
        service.assertOwnedSession(id, sessionId)
        if (current.kind === 'image' && current.bytes) await writeFile(destination.filePath, current.bytes)
        else if (current.filePath) await copyFile(current.filePath, destination.filePath)
        else return fail('The original Canvas media is missing.')
        return { cancelled: false }
      })
    },
    captureAnnotation: (source, timestamp) => core.getVideoAnnotationService().capture({ source, timestamp }),
    loadAnnotation: (ref) => core.getVideoAnnotationService().load(ref),
    saveAnnotation: (request) => core.getVideoAnnotationService().save(request),
  })
  const imports = new Set<number>()
  const guardedImport = async <T>(
    id: number,
    sessionId: string,
    operation: (owner: BrowserWindow) => Promise<T>,
  ): Promise<T> => {
    if (imports.has(id)) return fail('A reference import is already pending in this Canvas window.')
    imports.add(id)
    try {
      const before = await service.read(id, sessionId),
        owner = windowFor(id)
      if (before.kind !== 'video' || before.mode !== 'edit' || before.availability !== 'available')
        return fail('Open the available Canvas video editor before importing references.')
      const result = await withWindowCloseDecision(owner, () => operation(owner))
      const after = await service.read(id, sessionId)
      if (
        windowFor(id) !== owner ||
        before.sessionId !== after.sessionId ||
        after.mode !== 'edit' ||
        after.availability !== 'available' ||
        !isDeepStrictEqual(before.source, after.source) ||
        !isDeepStrictEqual(before.primarySource, after.primarySource)
      )
        return fail('The importing Canvas editor source changed. Your existing draft is retained.')
      return result
    } finally {
      imports.delete(id)
    }
  }
  const registration = registerCanvasMediaWindowIpc(ipcMain, {
    listAnnotationSaves: (input) => annotationTargets.list(input),
    saveNodeAnnotation: async (input) => {
      const value = targetRecord(input, [
        'workflowId',
        'nodeId',
        'source',
        'operationId',
        'expectedAnnotationDocument',
        'annotation',
      ])
      if (!targetIdentifier(value.workflowId) || !targetIdentifier(value.nodeId))
        throw new TypeError('Invalid Canvas annotation target.')
      const source = targetSource(value.source),
        workflow = await workflows.getWorkflowRepository().getWorkflow(value.workflowId)
      const node = workflow.nodes.find((item) => item.id === value.nodeId)
      if (
        node?.type !== 'video_generation' ||
        node.data.functionMode !== 'video_editor' ||
        !isDeepStrictEqual(node.data.primarySource, source)
      )
        return fail('The Canvas editing target source changed or was removed.')
      const { workspaceItems } = await core.readVideoToolData(), owners = workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId), owner = owners[0]
      if (owners.length !== 1 || !owner) return fail('The Canvas annotation owner is unavailable or ambiguous.')
      const request: OpenCanvasMediaWindowRequest = {
        workspaceItemId: owner.id,
        workflowId: workflow.id,
        nodeId: source.kind === 'asset' ? node.id : (node.data.primarySourceNodeId ?? node.id),
        source,
        target: { kind: 'existing', nodeId: node.id },
        initialMode: 'edit',
      }
      const captured = await resolveSource(request)
      return annotationTargets.save(request, captured, {
        operationId: value.operationId,
        expectedAnnotationDocument: value.expectedAnnotationDocument,
        annotation: value.annotation,
      })
    },
    service,
    preparePick: createLegacyCanvasPickBinding(core, workflows),
    isMain: (event) =>
      options.isTrustedMain({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) }),
    playback: (event, input) => {
      const value = record(input, ['playerId', 'playing'])
      if (!canvasMediaIdentifier(value.playerId) || typeof value.playing !== 'boolean')
        throw new TypeError('Invalid Canvas media playback intent.')
      if (value.playing) broadcastMediaPlayback({ playerId: value.playerId, webContentsId: event.sender.id })
    },
    listAssets: async (id, sessionId) => {
      await service.read(id, sessionId)
      return (await core.readVideoToolData()).assetCache.items
        .filter((asset) => asset.status === 'Active')
        .map(projectCanvasMediaWindowAsset)
    },
    importDocument: (id, sessionId) =>
      guardedImport(id, sessionId, async (owner) => {
        const result = await core.getVideoDocumentService().import(owner)
        if (result.cancelled) return { cancelled: true }
        const document = result.document
        if (
          !document ||
          !canvasMediaIdentifier(document.assetId) ||
          !document.name.trim() ||
          document.name.length > 255 ||
          /[/\\]/u.test(document.name)
        )
          return fail('The imported document reference is unavailable.')
        return { cancelled: false, document: { assetId: document.assetId, name: document.name } }
      }),
    importLocalAssets: (id, sessionId, request: Required<CanvasMediaLocalAssetImportRequest>) =>
      guardedImport(id, sessionId, async (owner) => {
        const result = await core.getLocalAssetUploadService().importLocalAssets(request, owner)
        if (result.cancelled) return { cancelled: true, items: [] }
        if (
          result.items.length > (request.allowMultiple ? 20 : 1) ||
          result.items.some(
            (asset: AssetItem) =>
              !canvasMediaIdentifier(asset.id) ||
              asset.status !== 'Active' ||
              asset.libraryKind !== 'local' ||
              asset.assetType !== request.assetType,
          )
        )
          return fail('The imported reference does not match the selected local media type.')
        return { cancelled: false, items: result.items.map(projectCanvasMediaWindowAsset) }
      }),
  })
  const unsubscribeData = subscribeVideoToolDataCommitted((path) => {
    if (path === core.getVideoToolDataStore().dataPath) void service.synchronize()
  })
  const unsubscribeRuns = workflows.getGenerationRuntimeHost().registerRunUpdatedListener(() => {
    void service.synchronize()
  })
  return {
    service,
    dispose: () => {
      unsubscribeData()
      unsubscribeRuns()
      registration.dispose()
      service.dispose()
      ownerHost.dispose()
    },
  }
}
