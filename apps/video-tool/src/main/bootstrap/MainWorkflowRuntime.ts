import { removedProviderModelBindings } from '../media/ProviderModelRemoval'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { validateStoryboardCanvasReference } from '../features/generation/canvas/CanvasStoryboardReferenceValidation'
import { normalizeUploadedAssetArtifact } from '../features/generation/canvas/CanvasUploadedAssetArtifactMetadata'
import { validateCanvasReferenceModels } from '../workflows/CanvasReferenceModelValidation'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { resolveNativeSequenceMediaSource } from '../videos/NativeSequenceVideoProbe'
import { resolveManagedGenerationArtifactMediaFacts } from '../assets/ManagedGenerationArtifactMediaFacts'
import type { WorkflowEvent } from '@hoodmagic/video-core'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../images/validateImageBinary'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { BrowserWindow } from 'electron'
import { createCanvasGenerationOwnerResolver } from '../features/generation/canvas/CanvasGenerationOwnerResolver'
import { GenerationRuntimeHost, type TextGenerationRuntime } from '../media/registerCanvasGenerationIpc'
import { redactSensitiveValue } from '../observability/ObservabilityRedaction'
import {
  resolveDefaultVideoGenerationConfig,
  resolveHistoricalVideoTaskConfig,
  resolveVideoGenerationConfig,
} from '../videoGenerationConfig'
import { CanvasTextDocumentSaveService } from '../workflows/CanvasTextDocumentSaveService'
import { WORKFLOW_IPC_CHANNELS } from '../workflows/registerWorkflowIpc'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { LEGACY_GENERATION_WRITE_POLICY, WorkflowRunner } from '../workflows/workflowRunner'
import { createAssetPromotionWorkflowTransport, ProjectCleanupCoordinator } from './MainCoreAssetDependencies'
import type { MainCoreRuntime } from './MainCoreRuntime'
import {
  createMainVideoStaticAssetContentIdentityResolver,
  workflowImageRemoteDependencies,
} from './MainWorkflowRuntimeDependencies'
import { createMainCanvasLocalMedia } from './MainCanvasLocalMedia'
import { createMainWorkflowTextGenerationRuntime } from './MainWorkflowTextGenerationRuntime'

export const createMainWorkflowRuntime = (getCore: () => MainCoreRuntime) => {
  let canvasLocalMedia: ReturnType<typeof createMainCanvasLocalMedia> | undefined
  const getCanvasLocalMedia = () => canvasLocalMedia ??= createMainCanvasLocalMedia(getCore(), getWorkflowRepository())
  let workflowRepository: WorkflowRepository | undefined
  let workflowRunner: WorkflowRunner | undefined
  let generationRuntimeHost: GenerationRuntimeHost | undefined
  let textGenerationRuntime: TextGenerationRuntime | undefined
  let projectCleanupCoordinator: ProjectCleanupCoordinator | undefined

  const publishWorkflowEvent = (event: WorkflowEvent): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(WORKFLOW_IPC_CHANNELS.workflowEvent, event)
      }
    }
  }
  const getWorkflowRepository = (): WorkflowRepository => {
    const core = getCore()
    workflowRepository ??= new WorkflowRepository({
      dataDirectory: core.getVideoToolDataDir(),
      frameInputValidation: {
        resolveArchivedSequenceOutput: async (workflow, binding) => {
          const { filePath: _filePath, ...source } = await getCanvasLocalMedia().verifyFrozenOutput(workflow, binding)
          return source
        },
        resolveSequenceOutput: async (workflow, nodeId, ref, current) => {
          const { filePath: _filePath, ...source } = await getCanvasLocalMedia().resolveSequenceOutput(workflow, nodeId, ref, current)
          return source
        },
        resolveSequenceSource: async (workflow, nodeId) => {
          const library = core.getWorkbenchLibraryService()
          await library.initialize()
          const { filePath: _path, ...source } = await resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId }, {
            managed: library.managed,
            findAsset: async id => (await core.getVideoToolDataStore().readStrict()).assetCache.items.find(asset => asset.id === id),
          })
          return source
        },
        validateStoryboardReference: (workflow, edge) => validateStoryboardCanvasReference(core.getStoryboardRuntime(), workflow, edge),
        getPublishedImportReferences: id => core.getWorkbenchProjectRuntime().publishedReferences(id),
        resolveCanvasWorkspaceItemId: async ownerId => {
          const matches = (await core.getVideoToolDataStore().readStrict()).workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === ownerId)
          if (matches.length !== 1) throw new Error('The Canvas workspace owner is unavailable or ambiguous.')
          return matches[0]!.id
        },
        validateTargetReferences: async (workflow, targets, recovery) => {
          const assetFacts = async (assetId: string) => {
            const asset = await core.getLocalAssetUploadService().ensureImportedOwnerMediaFacts(assetId, { persist: false })
            if (!asset?.contentHash) throw Error('The controlled reference original is unavailable.')
            return { identity: `sha256:${asset.contentHash}`, durationSeconds: asset.videoInputMediaFacts?.durationSeconds }
          }
          await validateCanvasReferenceModels(workflow, targets, {
            getCatalog: () => core.getMediaConfigurationV5Service().listRuntimeCatalog({ persistUpgrades: false }),
            unavailableEdgeIds: recovery?.missingEdgeIds ?? [],
            unavailableAssetIds: recovery?.missingAssetIds ?? [],
            resolveAssetFacts: assetFacts,
            resolveFacts: async (document, edge) => {
              const source = document.nodes.find(node => node.id === edge.sourceNodeId)
              if (edge.binding?.mode === 'asset') return assetFacts(edge.binding.assetId)
              if (edge.binding?.mode === 'imported' || source?.type === 'imported_result') {
                const reference = edge.binding?.mode === 'imported' ? edge.binding : source!.type === 'imported_result' ? source!.data.reference : undefined
                if (!reference) throw Error('The imported reference is unavailable.')
                const results = core.getWorkbenchProjectRuntime().results
                const original = await results.originalFromWorkflow(document, reference, Boolean(recovery?.includePrepared))
                const facts = await inspectVideoInputFile(
                  original.filePath,
                  edge.sourceHandle === 'image' ? 'Image' : edge.sourceHandle === 'audio' ? 'Audio' : 'Video',
                )
                if (original.output.content.kind !== 'managed') throw Error('The imported original is unavailable.')
                return { identity: `sha256:${original.output.content.sha256}`, durationSeconds: facts.durationSeconds }
              }
              if (source && 'assetId' in source.data && edge.binding?.mode !== 'pinned') return assetFacts(source.data.assetId)
              const selection = edge.binding?.mode === 'pinned' ? edge.binding : await getGenerationRuntimeHost().queries.getSelection(document.id, edge.sourceNodeId)
              if (!selection?.runId || !selection.artifactId) throw Error('The source output is unavailable.')
              const artifact = (await getGenerationRuntimeHost().queries.getArtifacts(selection.runId)).find(item => item.id === selection.artifactId)
              if (!artifact?.contentIdentity) throw Error('The source original identity is unavailable.')
              const library = core.getWorkbenchLibraryService()
              await library.initialize()
              let facts = await resolveManagedGenerationArtifactMediaFacts(artifact, library.managed)
              if (!facts) {
                const path = await createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())(artifact)
                if (path) facts = await inspectVideoInputFile(
                  path,
                  artifact.mediaKind === 'image' ? 'Image' : artifact.mediaKind === 'audio' ? 'Audio' : 'Video',
                )
              }
              return { identity: artifact.contentIdentity, durationSeconds: facts?.durationSeconds }
            },
          })
        },
        getRun: (id) => getGenerationRuntimeHost().queries.getRun(id),
        getSelection: (workflowId, nodeId) => getGenerationRuntimeHost().queries.getSelection(workflowId, nodeId),
        getArtifacts: (id) => getGenerationRuntimeHost().queries.getArtifacts(id),
        verifyArtifactIdentity: async (artifact) => {
          if (artifact.origin === 'uploaded_asset') {
            const asset = (await core.readVideoToolData()).assetCache.items.find(item => item.id === artifact.metadata.assetId)
            const normalized = normalizeUploadedAssetArtifact(artifact, asset)
            if (normalized.kind !== 'normalized' || !asset || artifact.locator.kind !== 'controlled_local' || artifact.locator.url !== asset.assetUrl)
              return undefined
            const path = await createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())(normalized.artifact)
            if (!path) return undefined
            if (artifact.mediaKind === 'image') {
              const bytes = await readBoundedRegularFile(path, MAX_IMAGE_BINARY_BYTES)
              await validateImageBinary(bytes)
              return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
            }
            return normalized.artifact.contentIdentity
          }
          if (artifact.mediaKind !== 'image') {
            if (artifact.locator.kind === 'inline_text') return `sha256:${createHash('sha256').update(artifact.locator.text).digest('hex')}`
            const path = await createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())(artifact)
            if (!path) return undefined
            const hash = createHash('sha256')
            for await (const chunk of createReadStream(path)) hash.update(chunk)
            return `sha256:${hash.digest('hex')}`
          }
          // Migrated V1 originals retain their controlled locator instead of
          // being silently rebound to a newly generated native image.
          const legacyPath = artifact.legacyProjection
            ? await createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())(artifact) : undefined
          const bytes = legacyPath ? await readBoundedRegularFile(legacyPath, MAX_IMAGE_BINARY_BYTES) :
            await core.readImageGenerationArtifact(artifact)
          await validateImageBinary(bytes)
          return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
        },
        getAsset: async (id) => (await core.readVideoToolData()).assetCache.items.find(asset => asset.id === id),
        verifyAssetIdentity: async (_workflowId, id) => {
          const asset = (await core.readVideoToolData()).assetCache.items.find(item => item.id === id)
          if (!asset || asset.status !== 'Active' || !/^[a-f0-9]{64}$/u.test(asset.contentHash ?? '')) return undefined
          if (asset.localFilePath) {
            if (asset.assetType === 'Image') {
              const bytes = await readBoundedRegularFile(asset.localFilePath, MAX_IMAGE_BINARY_BYTES)
              await validateImageBinary(bytes)
              if (createHash('sha256').update(bytes).digest('hex') !== asset.contentHash) return undefined
            } else {
              const hash = createHash('sha256')
              for await (const chunk of createReadStream(asset.localFilePath)) hash.update(chunk)
              if (hash.digest('hex') !== asset.contentHash) return undefined
            }
          }
          return `sha256:${asset.contentHash}`
        },
        resolveImported: (workflow, source, nodeId, mediaKind, includePrepared) => core.getWorkbenchProjectRuntime().results.frameIdentity(workflow, source, nodeId, mediaKind, includePrepared),
      },
      generationRuntimeV2: LEGACY_GENERATION_WRITE_POLICY.generationRuntimeV2,
      legacyWorkflowRunReadEnabled: core.getGenerationStorageRuntime().mode !== 'sqlite',
      listGenerationRuntimeNodeIds: async (workflowId) =>
        (await core.getGenerationStorageRuntime().readModel.readAtomicProjection(workflowId)).runs.map(
          (run) => run.nodeId,
        ),
      assertProjectExists: (workflowOwnerId) =>
        core.getVideoToolDataStore().assertExistingWorkflowOwner(workflowOwnerId),
      onWorkflowUpdated: (workflow) => {
        publishWorkflowEvent({ type: 'document_updated', workflow })
        void core
          .cleanupAudioWorkflowReceipts(
            workflow.id,
            workflow.nodes.map((node) => node.id),
          )
          .catch(() => {
            console.error('[video-tool main] audio receipt cleanup failed')
          })
      },
      onRunUpdated: (run) => publishWorkflowEvent({ type: 'run_updated', run }),
      onSelectionUpdated: publishWorkflowEvent,
    })
    return workflowRepository
  }
  const getGenerationRuntimeHost = (): GenerationRuntimeHost => {
    if (generationRuntimeHost) return generationRuntimeHost
    const core = getCore()
    generationRuntimeHost ??= new GenerationRuntimeHost({
      dataDirectory: core.getVideoToolDataDir(),
      store: core.getGenerationStorageRuntime().store,
      providerAdmission: core.mediaProviderAdmission,
      withWorkflowLock: (workflowId, operation) => getWorkflowRepository().withWorkflowLock(workflowId, operation),
      resolveCanvasOwner: createCanvasGenerationOwnerResolver(async () => (await core.getVideoToolDataStore().readStrict()).workspaceItems),
      resolveCanvasWorkspaceItemId: async ownerId => {
        const matches = (await core.getVideoToolDataStore().readStrict()).workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === ownerId)
        if (matches.length !== 1) throw new Error('The Canvas workspace owner is unavailable or ambiguous.')
        return matches[0]!.id
      },
      getWorkflow: async (workflowId, targetNodeId) => {
        const workflow = await getWorkflowRepository().getWorkflow(workflowId)
        if (!targetNodeId || !workflow.nodes.some((node) => node.type === 'imported_result' || ('importedSelection' in node && node.importedSelection) || (node.type === 'video_generation' && node.data.frameInputs?.slots.some(slot => slot.source.kind === 'imported'))) && !workflow.edges.some((edge) => edge.binding?.mode === 'imported')) return workflow
        return core.getWorkbenchProjectRuntime().results.executionWorkflow(workflow, targetNodeId)
      },
      getRuntimeCatalog: () => core.getMediaConfigurationV5Service().listRuntimeCatalog(),
      getRemovedModelBindings: async () => removedProviderModelBindings(await core.getVideoToolDataStore().read()),
      // Static canvas assets reach Renderer with controlled locators only. Bind
      // a V2 video run to the Main-owned hash for locally verified bytes; an
      // unverified remote asset deliberately fails closed at graph acceptance.
      resolveVideoStaticAssetContentIdentity: createMainVideoStaticAssetContentIdentityResolver(core.readVideoToolData),
      onRunUpdated: (run) => {
        const outcome =
          run.status === 'succeeded' ||
          run.status === 'failed' ||
          run.status === 'cancelled' ||
          run.status === 'interrupted'
            ? run.status
            : undefined
        if (!outcome) return
        core.getObservabilityComposition().metrics.recordRunTerminal({
          mediaKind: run.mediaKind,
          ...(run.providerBinding ? { provider: run.providerBinding.provider } : {}),
          outcome,
          ...(run.error ? { errorCode: run.error.providerCode ?? run.error.code } : {}),
        })
      },
      onExecutionStarted: ({ scheduledAt, startedAt }) => {
        core.getObservabilityComposition().metrics.recordLatency('queue_wait', Math.max(0, startedAt - scheduledAt))
      },
      onExecutionError: (error, runId) => {
        console.error(`[video-tool main] durable generation failed for ${runId}`, redactSensitiveValue(error))
      },
    })
    const textDocumentSaves = new CanvasTextDocumentSaveService({
      workflows: getWorkflowRepository(),
      generationHost: generationRuntimeHost,
    })
    // Host construction precedes lifecycle recovery; IPC registration runs later.
    generationRuntimeHost.registerPreRecoveryHook(() => textDocumentSaves.recover())
    return generationRuntimeHost
  }
  const getTextGenerationRuntime = (): TextGenerationRuntime => {
    if (textGenerationRuntime) return textGenerationRuntime
    const core = getCore()
    textGenerationRuntime = createMainWorkflowTextGenerationRuntime({
      core,
      getGenerationRuntimeHost,
      getWorkflowRepository,
    })
    return textGenerationRuntime
  }
  const getProjectCleanupCoordinator = (): ProjectCleanupCoordinator => {
    const core = getCore()
    projectCleanupCoordinator ??= new ProjectCleanupCoordinator({
      dataStore: core.getVideoToolDataStore(),
      repository: getWorkflowRepository(),
      beforeChatDeleted: async (workspaceItemId) => {
        const data = await core.getVideoToolDataStore().readStrict()
        for (const task of data.imageTasks) if (task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === workspaceItemId && ['queued', 'running'].includes(task.status)) await core.getImageTaskCoordinator().cancel(task.id)
      },
      afterChatDeleted: () => core.getChatAudioService().synchronizeDeletedOwners(),
      afterWorkspaceDeleted:async()=>{const store=core.getGenerationStorageRuntime().workbenchStore;if(store)await new CreativeProjectService(store,core.getVideoToolDataStore()).synchronizeDeletedTasks()},
      onWorkflowDeleted: (workflowId) => core.cleanupAudioWorkflowReceipts(workflowId),
    })
    return projectCleanupCoordinator
  }
  const getWorkflowRunner = (): WorkflowRunner => {
    const core = getCore()
    workflowRunner ??= new WorkflowRunner({
      repository: getWorkflowRepository(),
      dataStore: core.getVideoToolDataStore(),
      coordinator: core.getVideoTaskCoordinator(),
      taskEventBus: core.taskEventBus,
      imageCoordinator: core.getImageTaskCoordinator(),
      imageTaskEventBus: core.getImageTaskEventBus(),
      imageStagingService: core.getImageReferenceStagingService(),
      getImageArtifact: core.lookupImageArtifact,
      ...workflowImageRemoteDependencies,
      downloadSafeRemoteImage: core.downloadRemoteAsset,
      remoteVideoReferenceProbe: core.probeRemoteReference,
      imageArtifactReferenceResolver: core.getImageArtifactReferenceResolver(),
      resolveVideoGenerationConfig: (modelConfigId) =>
        resolveVideoGenerationConfig(modelConfigId, {
          resolveRuntimeBinding: (id, mediaKind) =>
            core.getMediaConfigurationV5Service().resolveRuntimeBinding(id, mediaKind),
        }),
      resolveDefaultVideoGenerationConfig: async (capability) =>
        resolveDefaultVideoGenerationConfig(capability, {
          defaultVideoModelId: (await core.getMediaConfigurationV5Service().listRuntimeCatalog()).defaults
            .defaultVideoModelId,
          resolveRuntimeBinding: (id, mediaKind) =>
            core.getMediaConfigurationV5Service().resolveRuntimeBinding(id, mediaKind),
        }),
      resolveVideoRoutingConfig: async (snapshot) =>
        resolveHistoricalVideoTaskConfig(
          undefined,
          {
            id: 'workflow-routing-snapshot',
            provider: snapshot.legacyProvider,
            providerProfileId: snapshot.providerProfileId,
            providerBaseUrl: snapshot.providerBaseUrl,
            protocol: snapshot.protocol,
            upstreamModel: snapshot.upstreamModel,
            status: 'queued',
            model: snapshot.upstreamModel,
            createdAt: '',
            updatedAt: '',
          },
          undefined,
        ),
      resolveLegacyVideoConfig: async (provider, upstreamModel) => {
        if (!provider) throw new Error('model_protocol_retired')
        return resolveHistoricalVideoTaskConfig(
          undefined,
          {
            id: 'legacy-workflow-routing',
            provider,
            status: 'queued',
            model: upstreamModel,
            createdAt: '',
            updatedAt: '',
          },
          undefined,
        )
      },
      resolveActiveText: async (workflowId, nodeId) =>
        (await getTextGenerationRuntime().getNodeView(workflowId, nodeId)).activeText,
      generationAudioQueries: getGenerationRuntimeHost().queries,
      generationImageQueries: getGenerationRuntimeHost().queries,
      generationArtifactTransport: createAssetPromotionWorkflowTransport(core.assetPromotionLifecycle),
      legacyImageWritesEnabled: LEGACY_GENERATION_WRITE_POLICY.legacyImageWritesEnabled,
      legacyVideoWritesEnabled: LEGACY_GENERATION_WRITE_POLICY.legacyVideoWritesEnabled,
    })
    return workflowRunner
  }

  return {
    getGenerationRuntimeHost,
    getProjectCleanupCoordinator,
    getTextGenerationRuntime,
    getWorkflowRepository,
    getCanvasLocalMedia,
    clearCanvasLocalMedia: () => { canvasLocalMedia = undefined },
    getWorkflowRunner,
    publishWorkflowEvent,
    disposeGenerationRuntime: async () => (await generationRuntimeHost?.dispose()) ?? Object.freeze({ drained: true }),
    clearGenerationRuntime: () => {
      generationRuntimeHost = undefined
    },
    disposeWorkflowRunner: () => workflowRunner?.dispose(),
  }
}

export type MainWorkflowRuntime = ReturnType<typeof createMainWorkflowRuntime>
