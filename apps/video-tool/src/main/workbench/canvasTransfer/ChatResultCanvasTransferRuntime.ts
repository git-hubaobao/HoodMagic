import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { GenerationArtifact, JsonObject } from '@hoodmagic/generation-core'
import type { AssetItem, VideoAnnotationDocumentRef, WorkflowEmbeddedAsset } from '@hoodmagic/video-core'
import {
  createCanvasPrimaryWorkflow,
  parseVideoAnnotationPrompt,
  rebindVideoAnnotationPrompt,
} from '@hoodmagic/video-core'
import {
  ChatResultCanvasTransferError,
  type ChatResultCanvasTransferredEvent,
} from '../../../shared/ipc/chatResultCanvasTransfer'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { managedContentUrl } from '../library/ManagedContentStore'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import { ChatResultCanvasTransferService, type PreparedChatResult } from './ChatResultCanvasTransferService'
import { resolveLegacyChatResultSource } from './ChatResultLegacySource'
import { ChatResultRecipeMapper, chatResultSnapshot } from './ChatResultRecipeMapper'
import { ChatResultSourceResolver } from './ChatResultSourceResolver'
import type {
  ChatResultDependency,
  ChatResultOriginal,
  ResolvedChatResult,
  RetainedChatResultDependency,
} from './ChatResultTransferContracts'

const record = (input: unknown): Record<string, unknown> =>
  input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const uuid = (value: string) => {
  const id = hash(value).slice(0, 32)
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`
}
const fail = (code: string): never => {
  throw new ChatResultCanvasTransferError(code)
}
const embedded = (asset: AssetItem): WorkflowEmbeddedAsset => ({
  assetId: asset.id,
  assetUrl: asset.assetUrl,
  name: asset.name,
  status: asset.status,
  namespace: 'hoodmagic',
})

/** Composition stays in Main; no filesystem locations or native resource readers enter Preload. */
export function createChatResultCanvasTransferRuntime(d: {
  core: MainCoreRuntime
  workflows: MainWorkflowRuntime
  publish(event: ChatResultCanvasTransferredEvent): void
}) {
  const { core, workflows } = d
  const root = resolve(core.getVideoToolDataDir()),
    repository = workflows.getWorkflowRepository()
  const storage = core.getGenerationStorageRuntime(),
    store = storage.workbenchStore
  if (!store || !storage.writable) return fail('transfer_storage_unavailable')
  const library = core.getWorkbenchLibraryService(),
    managed = library.managed
  const imageInputs = new ManagedImageInputStore(root)
  const dataStore = core.getVideoToolDataStore()
  const controlledArtifact = createControlledGenerationArtifactPathResolver(root)
  const roots = [
    'generated-results',
    'image-artifacts',
    'local-assets',
    'image-references',
    'generation-v2',
    'video-documents',
    'video-annotations',
    'workbench',
  ].map((name) => resolve(root, name))
  const readOriginal = async (
    path: string,
    mimeType: string,
    metadata: JsonObject = {},
  ): Promise<ChatResultOriginal> => {
    if (!isAbsolute(path)) return fail('transfer_original_missing')
    const info = await lstat(path),
      actual = await realpath(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 2 * 1024 ** 3)
      return fail('transfer_original_missing')
    let owned = false
    for (const candidate of roots) {
      const parent = await realpath(candidate).catch(() => undefined)
      if (!parent) continue
      const child = relative(parent, actual)
      if (child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)) {
        owned = true
        break
      }
    }
    if (!owned) return fail('transfer_original_missing')
    const digest = createHash('sha256')
    for await (const bytes of createReadStream(actual)) digest.update(bytes as Buffer)
    const contentHash = digest.digest('hex'),
      after = await lstat(actual)
    if (info.size !== after.size || info.mtimeMs !== after.mtimeMs) return fail('transfer_original_changed')
    return {
      filePath: actual,
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      mimeType,
      sizeBytes: info.size,
      metadata: { ...metadata, mimeType, sizeBytes: info.size },
    }
  }
  const originalArtifact = async (artifact: GenerationArtifact): Promise<ChatResultOriginal | undefined> => {
    if (artifact.mediaKind === 'audio') {
      const audio = await core.getAudioSharedExecutionServices().artifactStore.get(artifact.id)
      if (audio) return readOriginal(audio.filePath, audio.mimeType, chatResultSnapshot(audio.metadata))
    }
    if (artifact.mediaKind === 'video') {
      const original = await core.resolveVideoGenerationArtifact(artifact.id, artifact.contentIdentity)
      if (original)
        return readOriginal(
          original.filePath,
          typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : 'video/mp4',
          artifact.metadata,
        )
    }
    const path = await controlledArtifact(artifact)
    if (!path) return undefined
    return readOriginal(
      path,
      typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : `${artifact.mediaKind}/mp4`,
      artifact.metadata,
    )
  }
  const getAssetOriginal = async (id: string): Promise<ChatResultOriginal | undefined> => {
    const asset = (await dataStore.readStrict()).assetCache.items.find(
      (item) => item.id === id && item.status === 'Active',
    )
    if (!asset?.localFilePath) return undefined
    return readOriginal(
      asset.localFilePath,
      asset.mimeType ??
        (asset.assetType === 'Image' ? 'image/png' : asset.assetType === 'Audio' ? 'audio/mpeg' : 'video/mp4'),
      chatResultSnapshot({
        width: asset.width,
        height: asset.height,
        durationSeconds: asset.videoInputMediaFacts?.durationSeconds,
      }),
    )
  }
  const readDependency = async (dependency: ChatResultDependency): Promise<ChatResultOriginal | undefined> => {
    const value = record(dependency.source),
      nested = record(value.source)
    const kind = value.kind ?? nested.kind,
      id = value.assetId ?? nested.assetId
    if (dependency.rewrite.strategy === 'annotation_document') {
      const annotation = core.getVideoAnnotationService()
      const reference = value as unknown as VideoAnnotationDocumentRef
      const portable = await annotation.portable(reference)
      const bytes = Buffer.from(JSON.stringify(portable.payload)),
        contentHash = createHash('sha256').update(bytes).digest('hex')
      const path = join(root, 'workbench', 'staging', `chat-result-annotation-${contentHash}.txt`)
      await mkdir(join(root, 'workbench', 'staging'), { recursive: true })
      await publishPreparedProjectFile(root, path, { bytes })
      return readOriginal(
        path,
        'text/plain',
        chatResultSnapshot({ payload: portable.payload, frames: portable.originals }),
      )
    }
    if (dependency.rewrite.strategy === 'document_attachment' && typeof id === 'string') {
      const original = await core.getVideoDocumentService().original(id)
      // Workbench stores PDF as opaque original bytes, with its native validated
      // document descriptor separately retained for the video compiler.
      return readOriginal(
        original.filePath,
        original.record.extension === '.txt'
          ? 'text/plain'
          : original.record.extension === '.md'
            ? 'text/markdown'
            : 'application/octet-stream',
        chatResultSnapshot({ extension: original.record.extension, name: original.record.name }),
      )
    }
    const contentId = value.contentId ?? nested.contentId
    if (
      typeof contentId === 'string' &&
      (kind === 'workbench_content' || /^[a-f0-9]{64}\.[a-z0-9]+$/u.test(contentId))
    ) {
      const original = await managed.resolve(contentId)
      return readOriginal(original.filePath, original.content.mimeType)
    }
    const inputId = value.inputId ?? nested.inputId
    if (typeof inputId === 'string' && /^[a-f0-9]{64}$/u.test(inputId)) {
      const original = await imageInputs.resolve(inputId)
      return readOriginal(original.filePath, original.descriptor.mimeType, chatResultSnapshot(original.descriptor))
    }
    if (value.source === 'staged_file' && typeof value.referenceId === 'string') {
      const original = await core.getImageReferenceStagingService().readHistoricalReference(value.referenceId)
      return readOriginal(
        original.filePath,
        original.mimeType,
        chatResultSnapshot({ width: original.width, height: original.height }),
      )
    }
    const data = await dataStore.readStrict()
    const artifactId =
      value.artifactId ?? nested.artifactId ?? (value.source === 'artifact' ? value.referenceId : undefined)
    if (typeof artifactId === 'string') {
      const image = data.imageArtifacts.find((item) => item.id === artifactId)
      if (image) {
        await core.getImageReferenceStagingService().readOwnedArtifact(image)
        return readOriginal(
          image.filePath,
          image.mimeType,
          chatResultSnapshot({ width: image.width, height: image.height }),
        )
      }
      const runId = value.runId ?? nested.runId
      if (typeof runId === 'string') {
        const artifact = (await workflows.getGenerationRuntimeHost().queries.getArtifacts(runId)).find(
          (item) => item.id === artifactId,
        )
        if (artifact) return originalArtifact(artifact)
      }
    }
    const taskId = value.taskId ?? nested.taskId
    if (kind === 'video_task' && typeof taskId === 'string') {
      const task = data.tasks.find((item) => item.id === taskId)
      return task?.localFilePath ? readOriginal(task.localFilePath, 'video/mp4') : undefined
    }
    if (typeof id === 'string') return getAssetOriginal(id)
    if (value.source === 'asset' && typeof value.referenceId === 'string') return getAssetOriginal(value.referenceId)
    const sourceUrl =
      record(value.image_url).url ?? record(value.video_url).url ?? record(value.audio_url).url ?? value.url
    if (typeof sourceUrl === 'string') {
      const locator = parseManagedContentLocator(sourceUrl)
      if (locator) {
        const original = await managed.resolve(locator.id)
        return readOriginal(original.filePath, original.content.mimeType)
      }
      const asset = data.assetCache.items.find((item) => item.assetUrl === sourceUrl || item.url === sourceUrl)
      if (asset) return getAssetOriginal(asset.id)
      const image = data.imageArtifacts.find((item) => item.fileUrl === sourceUrl)
      if (image) {
        await core.getImageReferenceStagingService().readOwnedArtifact(image)
        return readOriginal(image.filePath, image.mimeType)
      }
    }
    return undefined
  }
  const resolver = new ChatResultSourceResolver({
    readData: () => dataStore.readStrict(),
    getRun: (id) => workflows.getGenerationRuntimeHost().queries.getRun(id),
    getArtifacts: (id) => workflows.getGenerationRuntimeHost().queries.getArtifacts(id),
    readAudioOutput: (target) => core.getChatAudioService().output(target),
    readImageOriginal: async (artifact) => {
      await core.getImageReferenceStagingService().readOwnedArtifact(artifact)
      return readOriginal(artifact.filePath, artifact.mimeType)
    },
    readVideoOriginal: async (task) => (task.localFilePath ? readOriginal(task.localFilePath, 'video/mp4') : undefined),
    readGenerationOriginal: originalArtifact,
    readDependency,
  })

  const retainAsset = async (
    dependency: ChatResultDependency,
    content: RetainedChatResultDependency,
    operationId: string,
    workspaceItemId: string,
  ): Promise<WorkflowEmbeddedAsset> => {
    const original = await managed.resolve(content.contentId)
    const assetId = `chat-input-${hash(`${operationId}:${dependency.key}`).slice(0, 48)}`
    const filePath = join(
      root,
      'local-assets',
      'chat-result-inputs',
      hash(workspaceItemId).slice(0, 32),
      `${assetId}${extname(original.content.relativePath)}`,
    )
    await publishPreparedProjectFile(root, filePath, {
      filePath: original.filePath,
      sha256: content.contentHash,
      sizeBytes: content.sizeBytes,
    })
    const assetType = dependency.mediaKind === 'audio' ? 'Audio' : dependency.mediaKind === 'video' ? 'Video' : 'Image'
    const mediaFacts = await inspectVideoInputFile(filePath, assetType)
    if (mediaFacts.mimeType !== content.mimeType || mediaFacts.sizeBytes !== content.sizeBytes)
      return fail('transfer_original_changed')
    const asset: AssetItem = {
      id: assetId,
      name: dependency.originalName.slice(0, 120),
      assetType,
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      assetUrl: managedContentUrl(content.contentId),
      url: managedContentUrl(content.contentId),
      localFilePath: filePath,
      fileName: basename(filePath),
      mimeType: content.mimeType,
      sizeBytes: content.sizeBytes,
      contentHash: content.contentHash,
      videoInputMediaFacts: mediaFacts,
      ...(mediaFacts.width !== undefined ? { width: mediaFacts.width } : {}),
      ...(mediaFacts.height !== undefined ? { height: mediaFacts.height } : {}),
      createdAt: original.content.createdAt,
      updatedAt: original.content.createdAt,
    }
    await core.getLocalAssetUploadService().registerImportedOwner(asset, {
      kind: 'canvas_input',
      workspaceItemId,
      operationId,
      dependencyKey: dependency.key,
    })
    return embedded(asset)
  }
  const prepare = async (
    frozen: unknown,
    operationId: string,
    workspaceItemId: string,
  ): Promise<PreparedChatResult> => {
    const source = frozen as ResolvedChatResult
    const imported = await managed.importFile(source.original.filePath, {
      ownerOperationId: operationId,
      originalName: `chat-result${extname(source.original.filePath) || '.bin'}`,
    })
    if (
      imported.content.sha256 !== source.original.contentHash ||
      imported.content.sizeBytes !== source.original.sizeBytes ||
      imported.content.contentKind !== source.mediaKind
    )
      return fail('transfer_original_changed')
    const contentIds = new Set([imported.content.id]),
      retained = new Map<string, RetainedChatResultDependency>()
    for (const dependency of source.dependencies) {
      if (dependency.status !== 'available' || !dependency.filePath) continue
      const copied = await managed.importFile(dependency.filePath, {
        ownerOperationId: operationId,
        originalName: `${dependency.key.replace(/[^A-Za-z0-9_-]/gu, '-')}${extname(dependency.filePath) || '.bin'}`,
      })
      if (
        copied.content.sha256 !== dependency.contentHash ||
        copied.content.sizeBytes !== dependency.sizeBytes ||
        copied.content.mimeType !== dependency.mimeType
      )
        return fail('transfer_original_changed')
      contentIds.add(copied.content.id)
      let copy: RetainedChatResultDependency = {
        contentId: copied.content.id,
        contentHash: copied.content.sha256,
        mimeType: copied.content.mimeType,
        sizeBytes: copied.content.sizeBytes,
      }
      if (dependency.rewrite.strategy === 'image_input') {
        const descriptor = await imageInputs.put(await readFile((await managed.resolve(copied.content.id)).filePath), {
          expectedMimeType: copied.content.mimeType,
        })
        copy = {
          ...copy,
          imageInput: {
            kind: 'managed_input',
            ...descriptor,
            role: dependency.role === 'mask' ? 'mask' : 'image',
            order: dependency.order,
          },
        }
        if (source.node.type === 'image_generation' && source.node.data.functionMode !== 'image_editor')
          copy = { ...copy, asset: await retainAsset(dependency, copy, operationId, workspaceItemId) }
      } else if (['video_reference', 'video_primary', 'audio_reference'].includes(dependency.rewrite.strategy)) {
        copy = { ...copy, asset: await retainAsset(dependency, copy, operationId, workspaceItemId) }
      } else if (dependency.rewrite.strategy === 'document_attachment') {
        const assetId = uuid(`${operationId}:${dependency.key}`)
        await core.getVideoDocumentService().installOriginal({
          assetId,
          name: dependency.originalName,
          extension: String(dependency.metadata.extension),
          contentHash: copied.content.sha256,
          filePath: (await managed.resolve(copied.content.id)).filePath,
        })
        copy = {
          ...copy,
          asset: { assetId, assetUrl: '', name: dependency.originalName, namespace: 'hoodmagic', status: 'Active' },
        }
      } else if (dependency.rewrite.strategy === 'annotation_document') {
        const primary = retained.get('video:primary')?.asset
        if (!primary) {
          retained.set(dependency.key, copy)
          continue
        }
        const primaryFile = (await dataStore.readStrict()).assetCache.items.find(
          (asset) => asset.id === primary.assetId,
        )?.localFilePath
        if (!primaryFile) return fail('transfer_original_missing')
        const frames = Array.isArray(dependency.metadata.frames) ? dependency.metadata.frames : []
        const frameContents = new Map<string, string>()
        for (const item of frames) {
          const frame = record(item)
          if (typeof frame.filePath !== 'string' || typeof frame.contentHash !== 'string')
            return fail('transfer_original_missing')
          const original = await readOriginal(frame.filePath, 'image/png')
          if (original.contentHash !== frame.contentHash) return fail('transfer_original_changed')
          const retainedFrame = await managed.importFile(original.filePath, {
            ownerOperationId: operationId,
            originalName: 'annotation-frame.png',
          })
          contentIds.add(retainedFrame.content.id)
          frameContents.set(original.contentHash, retainedFrame.content.id)
        }
        const annotationDocument = await core.getVideoAnnotationService().installPortable({
          payload: dependency.metadata.payload,
          sourceAssetId: primary.assetId,
          sourceFilePath: primaryFile,
          readOriginalFrame: async (frameHash) => {
            const contentId = frameContents.get(frameHash)
            if (!contentId) return fail('transfer_original_missing')
            return readFile((await managed.resolve(contentId)).filePath)
          },
        })
        const annotationPrompt = parseVideoAnnotationPrompt(source.configurationSnapshot.annotationPrompt)
        copy = {
          ...copy,
          annotationDocument,
          ...(annotationPrompt
            ? {
                annotationPrompt: rebindVideoAnnotationPrompt(
                  annotationPrompt,
                  await core.getVideoAnnotationService().load(annotationDocument),
                ),
              }
            : {}),
        }
      }
      retained.set(dependency.key, copy)
    }
    const rewritten = ChatResultRecipeMapper.rewriteDependencies(source, retained)
    return {
      mediaKind: rewritten.mediaKind,
      title: rewritten.title,
      sourceCreatedAt: rewritten.sourceCreatedAt,
      node: rewritten.node,
      inputSnapshot: rewritten.inputSnapshot,
      configurationSnapshot: rewritten.configurationSnapshot,
      artifact: {
        locator: { kind: 'controlled_local', url: managedContentUrl(imported.content.id) },
        contentIdentity: `sha256:${imported.content.sha256}`,
        metadata: chatResultSnapshot({
          ...source.original.metadata,
          ...imported.facts,
          contentId: imported.content.id,
          sha256: imported.content.sha256,
          mimeType: imported.content.mimeType,
          sizeBytes: imported.content.sizeBytes,
        }),
      },
      contentIds: [...contentIds],
    }
  }
  const service = new ChatResultCanvasTransferService({
    store,
    readData: () => dataStore.readStrict(),
    transactData: (update) => dataStore.transact(update),
    getCanvas: (id) => repository.getPrimaryWorkflow(id, createCanvasPrimaryWorkflow),
    getWorkflow: (id) => repository.getWorkflow(id),
    resolve: (source) => resolver.resolve(source),
    prepare,
    verifyPrepared: async (prepared) => {
      for (const contentId of prepared.contentIds) await managed.resolve(contentId)
    },
    applyCommand: (command) => repository.applyCanvasCommand(command, { notify: false }),
    registerVersion: async (input) => {
      const workflow = await repository.getWorkflow(input.workflowId)
      const data = await dataStore.readStrict()
      const target = data.workspaceItems.find((item) => item.id === input.workspaceItemId && item.kind === 'canvas')
      if (!target || target.kind !== 'canvas') return fail('transfer_target_missing')
      if (workflow.id !== input.workflowId || target.workflowOwnerId !== workflow.projectId)
        return fail('transfer_target_invalid')
      const prepared = input.prepared
      return workflows.getGenerationRuntimeHost().registerTransferredResult({
        commandId: input.commandId,
        workspaceItemId: target.id,
        workflowId: input.workflowId,
        nodeId: input.nodeId,
        expectedWorkflowRevision: input.expectedWorkflowRevision,
        mediaKind: prepared.mediaKind,
        inputSnapshot: prepared.inputSnapshot,
        configurationSnapshot: prepared.configurationSnapshot,
        sourceCreatedAt: prepared.sourceCreatedAt,
        sourceIdentity: chatResultSnapshot(input.source),
        artifact: {
          ...prepared.artifact,
          locator: prepared.artifact.locator as Extract<GenerationArtifact['locator'], { kind: 'controlled_local' }>,
          role: 'primary',
        },
      })
    },
    legacySource: (workflow, nodeId) =>
      resolveLegacyChatResultSource(workflow, nodeId, { store, readData: () => dataStore.readStrict() }),
    publish: d.publish,
    reportFailure: (code) => console.warn(`[chat-result-canvas] ${code}`),
  })
  return service
}
