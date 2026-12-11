import { createHash } from 'node:crypto'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import type { VoiceCloneSource } from '../../../../shared/ipc/voiceResources'
import { AudioAssociatedVideoStore } from './AudioAssociatedVideoStore'
import type { CanvasAudioAuxiliaryUsageOptions } from '../../../usage/CanvasAudioAuxiliaryUsage'
import { extname, join } from 'node:path'
import type { SafeStorageLike } from '../../../credentials/credentialStore'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { AssetItem, ProviderHttpClient } from '@hoodmagic/video-core'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { AudioArtifactStore } from './AudioArtifactStore'
import { AudioResultReceiptStore } from './AudioResultReceiptStore'
import {
  type AudioAssetAdoptionMaterializer,
  createMainAudioAssetAdoptionMaterializer,
} from './AudioAssetAdoptionMaterializer'
import { type AudioGenerationNodeView, AudioGenerationRuntime } from './AudioGenerationRuntime'
import { type AudioRuntimeBindingResolver, audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { createAudioReferenceResolver, type LocalAudioReferenceContent, type AudioReferenceResolverDependencies } from './AudioReferenceResolver'
import { createElectronAudioProviderHttpClient } from './createElectronAudioProviderHttpClient'
import { registerAudioGenerationDesktopIpc } from './registerAudioGenerationDesktopIpc'
import { registerAudioGenerationRuntime } from './registerAudioGenerationRuntime'
import { registerVoiceResourceIpc } from './registerVoiceResourceIpc'
import { VoiceResourceService } from './VoiceResourceService'
import { MiniMaxLyricsCommand } from './MiniMaxLyricsCommand'
import { registerMiniMaxLyricsIpc } from './registerMiniMaxLyricsIpc'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'
import { MiniMaxCoverCommand } from './MiniMaxCoverCommand'
import { createAudioAssetWaveformSource } from './AudioAssetWaveformSource'
import { registerMiniMaxCoverIpc } from './registerMiniMaxCoverIpc'

export type AudioGenerationCompositionOptions = Readonly<{
  dataDirectory: string
  getHost(): GenerationRuntimeHost
  getWorkflow: ConstructorParameters<typeof AudioGenerationRuntime>[0]['getWorkflow']
  getAsset?(assetId: string): Promise<AssetItem | undefined>
  getGenerationArtifact?(workflowId: string, runId: string, artifactId: string): Promise<GenerationArtifact | undefined>
  resolveActiveText(workflowId: string, nodeId: string): Promise<string | undefined>
  /**
   * Legacy construction compatibility only. This composition never reads the
   * public catalog, provider URL, or provider credential through this value.
   */
  getMediaConfiguration?: unknown
  /** Main-only V5 resolver supplied by Main composition. */
  resolveRuntimeBinding?: AudioRuntimeBindingResolver
  resolveVoiceRuntimeBinding?: AudioRuntimeBindingResolver
  resolveVoiceLibrarySource?(source: Extract<VoiceCloneSource, { kind: 'library_entry' }>): Promise<LocalAudioReferenceContent | undefined>
  uploadVoiceSource?: ConstructorParameters<typeof VoiceResourceService>[0]['uploadSource']
  readLegacyMediaData(): Promise<
    Readonly<{
      tasks: readonly Readonly<{ id: string; localFilePath?: string }>[]
      workspaceItems?: readonly Readonly<{ id: string; kind: string; workflowOwnerId?: string }>[]
      assetCache: Readonly<{
        items: readonly Readonly<{
          id: string
          libraryKind?: string
          assetType: string
          localFilePath?: string
          mimeType?: string
          contentHash?: string
          sizeBytes?: number
        }>[]
      }>
    }>
  >
  resolveVideoTransport?: AudioReferenceResolverDependencies['resolveVideoTransport']
  resolveVideoArtifact?: AudioReferenceResolverDependencies['resolveVideoArtifact']
  resolveImageArtifact?(artifactId: string): Promise<LocalAudioReferenceContent | undefined>
  resolveWorkbenchContent?: AudioReferenceResolverDependencies['resolveWorkbenchContent']
  assertChatRunAvailable?(run: GenerationRun): Promise<void>
  assertStoryboardRunAvailable?(run: GenerationRun): Promise<void>
  runtimeV2Enabled?: boolean
  doubaoEndpoint?: string
  providerRequestTimeoutMs?: number
  providerHttpClient?: ProviderHttpClient
  downloadHttpClient?: ProviderHttpClient
  downloadRemoteAudio?: Parameters<typeof createMainAudioAssetAdoptionMaterializer>[0]['downloadRemoteAudio']
  receiptCipher?: SafeStorageLike
}>

export type AudioSharedExecutionServices = Readonly<{
  artifactStore: AudioArtifactStore
  resolveRuntimeBinding: AudioRuntimeBindingResolver
  resolveReferences: ReturnType<typeof createAudioReferenceResolver>
  httpClient: ProviderHttpClient
  coverSessions: MiniMaxCoverSession
}>

export type AudioGenerationComposition = Readonly<{
  artifactRootDirectory: string
  audioAssetAdoptionMaterializer: AudioAssetAdoptionMaterializer
  getRuntime(): AudioGenerationRuntime
  getSharedExecutionServices(): AudioSharedExecutionServices
  cleanupWorkflowReceipts(workflowId: string, retainedNodeIds?: readonly string[]): Promise<void>
  registerIpc(): void
  resolveArtifact(artifactId: string): Promise<Readonly<{ filePath: string; mimeType: string }> | undefined>
}>

const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u
const videoMimeTypes: Readonly<Record<string, string>> = Object.freeze({
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
})
export const createAudioGenerationComposition = (
  options: AudioGenerationCompositionOptions,
): AudioGenerationComposition => {
  const canvasAuxiliaryUsage: CanvasAudioAuxiliaryUsageOptions = {
    dataDirectory: options.dataDirectory,
    resolveOwner: async (workflowId, nodeId) => {
      const workflow = await options.getWorkflow(workflowId)
      if (workflow.id !== workflowId || !workflow.nodes.some(node => node.id === nodeId)) return null
      const data = await options.readLegacyMediaData()
      const item = data.workspaceItems?.find(item => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId)
      return item ? { kind: 'canvas', workspaceItemId: item.id, workflowId, nodeId } : null
    },
  }
  const artifactRootDirectory = join(options.dataDirectory, 'generated-results', 'audio')
  const artifactStore = new AudioArtifactStore(artifactRootDirectory, options.dataDirectory)
  const receipts = new AudioResultReceiptStore(
    join(artifactRootDirectory, 'private-results'),
    options.receiptCipher ? { cipher: options.receiptCipher } : {},
  )
  const cleanupWorkflowReceipts = async (workflowId: string, retainedNodeIds?: readonly string[]): Promise<void> => {
    for (const runId of receipts.listRunIds()) {
      const run = await options.getHost().queries.getRun(runId)
      if (!run || (run.workflowId === workflowId && (!retainedNodeIds || !retainedNodeIds.includes(run.nodeId))))
        receipts.delete(runId)
    }
  }
  const audioAssetAdoptionMaterializer = createMainAudioAssetAdoptionMaterializer({
    audioArtifactStore: artifactStore,
    ...(options.downloadRemoteAudio ? { downloadRemoteAudio: options.downloadRemoteAudio } : {}),
  })
  let runtime: AudioGenerationRuntime | undefined
  const coverSessions = new MiniMaxCoverSession()

  const resolveLocalAudioReferenceAsset = async (assetId: string): Promise<LocalAudioReferenceContent | undefined> => {
    const asset = (await options.readLegacyMediaData()).assetCache.items.find(
      (candidate) =>
        candidate.id === assetId &&
        candidate.libraryKind === 'local' &&
        candidate.localFilePath &&
        (candidate.assetType === 'Audio' || candidate.assetType === 'Image' || candidate.assetType === 'Video'),
    )
    if (!asset?.localFilePath || (asset.assetType !== 'Audio' && asset.assetType !== 'Image' && asset.assetType !== 'Video')) return undefined
    return Object.freeze({
      mediaKind: asset.assetType === 'Audio' ? 'audio' : asset.assetType === 'Video' ? 'video' : 'image',
      filePath: asset.localFilePath,
      ...(asset.mimeType === undefined ? {} : { mimeType: asset.mimeType }),
      ...(asset.contentHash === undefined ? {} : { contentHash: asset.contentHash }),
      ...(asset.sizeBytes === undefined ? {} : { sizeBytes: asset.sizeBytes }),
    })
  }

  const resolveAudioSourceAsset = async (assetId: string): Promise<LocalAudioReferenceContent | undefined> => {
    const local = await resolveLocalAudioReferenceAsset(assetId)
    if (local) return local
    const asset = await options.getAsset?.(assetId)
    if (!asset || asset.assetType !== 'Audio' || asset.sourceType !== 'remote') return undefined
    const materialized = await audioAssetAdoptionMaterializer.getMaterialized(asset).catch(() => undefined)
    if (!materialized) return undefined
    return Object.freeze({
      mediaKind: 'audio',
      filePath: materialized.filePath,
      mimeType: materialized.mimeType,
      contentHash: materialized.contentHash,
      sizeBytes: materialized.sizeBytes,
      ...(materialized.metadata.durationMs === undefined ? {} : { durationMs: materialized.metadata.durationMs }),
    })
  }

  const resolveAssetWaveform = createAudioAssetWaveformSource(async (assetId) => {
    const asset = await options.getAsset?.(assetId)
    if (!asset || asset.assetType !== 'Audio' || asset.status !== 'Active') return undefined
    const locator = parseManagedContentLocator(asset.assetUrl) ?? (asset.url ? parseManagedContentLocator(asset.url) : undefined)
    if (locator) {
      const content = await options.resolveWorkbenchContent?.(locator.id)
      if (!content || content.mediaKind !== 'audio' || asset.contentHash && content.contentHash !== asset.contentHash ||
        asset.sizeBytes !== undefined && content.sizeBytes !== asset.sizeBytes) return undefined
      return content
    }
    return resolveAudioSourceAsset(assetId)
  })

  const resolveReferences = createAudioReferenceResolver({
    audioArtifactStore: artifactStore,
    resolveLocalAsset: resolveAudioSourceAsset,
    ...(options.resolveVideoTransport ? { resolveVideoTransport: options.resolveVideoTransport } : {}),
    ...(options.resolveVideoArtifact ? { resolveVideoArtifact: options.resolveVideoArtifact } : {}),
    resolveGenerationArtifact: ({ workflowId, runId, artifactId }) =>
      options.getGenerationArtifact
        ? options.getGenerationArtifact(workflowId, runId, artifactId)
        : Promise.resolve(undefined),
    ...(options.resolveImageArtifact === undefined ? {} : { resolveImageArtifact: options.resolveImageArtifact }),
    ...(options.resolveWorkbenchContent === undefined ? {} : { resolveWorkbenchContent: options.resolveWorkbenchContent }),
  })

  const resolveRuntimeBinding: AudioRuntimeBindingResolver = async (modelConfigId) => {
    await voiceResources.load()
    const resolver = options.resolveRuntimeBinding
    if (!resolver) {
      throw Object.assign(new Error('Audio generation requires a V5 Main-only runtime binding resolver.'), {
        code: 'model_runtime_unavailable',
      })
    }
    const binding = await resolver(modelConfigId)
    await voiceResources.activateBinding(binding)
    return binding
  }

  const resolveCloneSource = async (source: VoiceCloneSource): Promise<Readonly<{ filePath: string; contentHash: string; sizeBytes: number }>> => {
    let candidate: LocalAudioReferenceContent | undefined
    if (source.kind === 'library_entry') candidate = await options.resolveVoiceLibrarySource?.(source)
    else if (source.kind === 'asset') {
      candidate = await resolveAudioSourceAsset(source.assetId)
      if (!/^[a-f0-9]{64}$/u.test(source.contentHash) || candidate?.contentHash !== source.contentHash) throw new Error('Voice source changed.')
    } else {
      const run = await options.getHost().queries.getRun(source.runId)
      const artifact = await options.getGenerationArtifact?.(source.workflowId, source.runId, source.artifactId)
      if (!run || run.status !== 'succeeded' || run.workflowId !== source.workflowId || run.nodeId !== source.nodeId || !run.artifactIds.includes(source.artifactId) ||
        !artifact || artifact.workflowId !== source.workflowId || artifact.nodeId !== source.nodeId || artifact.runId !== source.runId ||
        artifact.id !== source.artifactId || artifact.mediaKind !== 'audio' || artifact.availability !== 'available' || !/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity))
        throw new Error('Voice generation source ownership is invalid.')
      const managed = artifact.locator.kind === 'controlled_local' ? parseManagedContentLocator(artifact.locator.url) : undefined
      if (managed) candidate = await options.resolveWorkbenchContent?.(managed.id)
      else if (artifact.locator.kind === 'controlled_local') {
        const url = new URL(artifact.locator.url)
        if (url.protocol === 'hoodmagic-media:' && url.hostname === 'artifact' && !url.search && !url.hash) {
          const stored = await artifactStore.get(url.pathname.slice(1))
          if (stored) candidate = { mediaKind: 'audio', filePath: stored.filePath, mimeType: stored.mimeType, contentHash: stored.contentHash, sizeBytes: stored.sizeBytes }
        }
      }
      if (candidate?.contentHash !== artifact.contentIdentity.slice(7)) throw new Error('Voice generation source changed.')
    }
    if (!candidate || candidate.mediaKind !== 'audio') throw new Error('Selected voice source is unavailable.')
    const bytes = await readBoundedRegularFile(candidate.filePath, 20 * 1024 * 1024)
    const hash = createHash('sha256').update(bytes).digest('hex')
    if ((candidate.contentHash && candidate.contentHash !== hash) || (candidate.sizeBytes !== undefined && candidate.sizeBytes !== bytes.length)) throw new Error('Voice source changed.')
    return { filePath: candidate.filePath, contentHash: hash, sizeBytes: bytes.length }
  }

  const voiceResources = new VoiceResourceService({
    resolveCloneSource,
    dataDirectory: options.dataDirectory,
    httpClient: options.providerHttpClient ?? createElectronAudioProviderHttpClient(),
    ...(options.uploadVoiceSource ? { uploadSource: options.uploadVoiceSource } : {}),
    ...(options.downloadHttpClient ? { downloadClient: options.downloadHttpClient } : {}),
    resolveRuntimeBinding: async (modelConfigId) => {
      const resolver = options.resolveVoiceRuntimeBinding ?? options.resolveRuntimeBinding
      if (!resolver) throw new Error('Audio configuration is unavailable.')
      return resolver(modelConfigId)
    },
  })

  const hasAvailableConfiguration = async (): Promise<boolean> => Boolean(options.resolveRuntimeBinding)

  const resolveText: ConstructorParameters<typeof AudioGenerationRuntime>[0]['resolveText'] = async (
    workflow,
    nodeId,
  ) => {
    const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (node?.type !== 'audio_generation') throw new Error(`Audio generation node not found: ${nodeId}`)
    const promptEdges = workflow.edges
      .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'prompt')
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    if (promptEdges.length === 0) return node.data.prompt
    if (promptEdges.length !== 1) throw new Error('Audio generation requires exactly one authoritative text input.')
    const source = workflow.nodes.find((candidate) => candidate.id === promptEdges[0]?.sourceNodeId)
    if (source?.type === 'prompt') return source.data.text
    if (source?.type === 'text_generation') {
      return (
        (await options.resolveActiveText(workflow.id, source.id)) ??
        source.data.documentText ??
        source.data.output ??
        ''
      )
    }
    throw new Error('Audio generation text input is unavailable.')
  }

  const getRuntime = (): AudioGenerationRuntime => {
    if (runtime) return runtime
    const host = options.getHost()
    host.registerPreRecoveryHook(() => voiceResources.load())
    registerAudioGenerationRuntime({
      host,
      ...(options.downloadHttpClient ? { downloadHttpClient: options.downloadHttpClient } : {}),
      ...(options.receiptCipher ? { receiptCipher: options.receiptCipher } : {}),
      httpClient: options.providerHttpClient ?? createElectronAudioProviderHttpClient(),
      artifactStore,
      assertRunAvailable: async (run) => {
        if (run.owner?.kind === 'storyboard') {
          if (!options.assertStoryboardRunAvailable) throw Object.assign(new Error('audio_result_receipt_unavailable'), { audioRunError: { code: 'audio_result_receipt_unavailable', message: 'The original storyboard owner is unavailable.', retryable: false } })
          await options.assertStoryboardRunAvailable(run)
          return
        }
        if (run.owner?.kind === 'chat') {
          if (!options.assertChatRunAvailable) throw Object.assign(new Error('audio_result_receipt_unavailable'), { audioRunError: { code: 'audio_result_receipt_unavailable', message: 'The original Chat owner is unavailable.', retryable: false } })
          await options.assertChatRunAvailable(run)
          return
        }
        const workflow = await options.getWorkflow(run.workflowId)
        if (!workflow.nodes.some((node) => node.id === run.nodeId && node.type === 'audio_generation'))
          throw Object.assign(new Error('audio_result_receipt_unavailable'), {
            audioRunError: {
              code: 'audio_result_receipt_unavailable',
              message: 'audio_result_receipt_unavailable',
              retryable: false,
            },
          })
      },
      resolveRuntimeBinding,
      resolveReferences,
      coverSessions,
      ...(options.doubaoEndpoint === undefined ? {} : { doubaoEndpoint: options.doubaoEndpoint }),
      ...(options.providerRequestTimeoutMs === undefined ? {} : { timeoutMs: options.providerRequestTimeoutMs }),
    })
    runtime = new AudioGenerationRuntime({
      host,
      getWorkflow: options.getWorkflow,
      resolveText,
      resolveModel: async (modelConfigId) =>
        audioAdapterModelFromRuntimeBinding(await resolveRuntimeBinding(modelConfigId)),
      hasAvailableConfiguration,
      ...(options.runtimeV2Enabled === undefined ? {} : { runtimeV2Enabled: options.runtimeV2Enabled }),
    })
    return runtime
  }

  const resolveArtifact = async (
    artifactId: string,
  ): Promise<Readonly<{ filePath: string; mimeType: string }> | undefined> => {
    if (ARTIFACT_ID_PATTERN.test(artifactId)) {
      const associated = await new AudioAssociatedVideoStore(join(artifactRootDirectory, 'associated-videos')).resolve(artifactId)
      if (associated) return associated
      const audioArtifact = await artifactStore.resolve(artifactId)
      if (audioArtifact) return audioArtifact
    }
    const data = await options.readLegacyMediaData()
    const task = data.tasks.find((candidate) => candidate.id === artifactId && candidate.localFilePath)
    if (task?.localFilePath) {
      const mimeType = videoMimeTypes[extname(task.localFilePath).toLowerCase()]
      return mimeType ? { filePath: task.localFilePath, mimeType } : undefined
    }
    const asset = data.assetCache.items.find(
      (candidate) =>
        candidate.id === artifactId &&
        candidate.libraryKind === 'local' &&
        (candidate.assetType === 'Video' || candidate.assetType === 'Audio'),
    )
    return asset?.localFilePath && asset.mimeType
      ? { filePath: asset.localFilePath, mimeType: asset.mimeType }
      : undefined
  }

  return Object.freeze({
    artifactRootDirectory,
    audioAssetAdoptionMaterializer,
    getRuntime,
    getSharedExecutionServices: () => ({ artifactStore, resolveRuntimeBinding, resolveReferences, httpClient: options.providerHttpClient ?? createElectronAudioProviderHttpClient(), coverSessions }),
    cleanupWorkflowReceipts,
    registerIpc: () => {
      registerAudioGenerationDesktopIpc(getRuntime(), artifactStore, resolveAssetWaveform)
      registerVoiceResourceIpc(voiceResources)
      registerMiniMaxLyricsIpc(
        new MiniMaxLyricsCommand({
          usage: canvasAuxiliaryUsage,
          getWorkflow: options.getWorkflow,
          resolveRuntimeBinding,
          httpClient: options.providerHttpClient ?? createElectronAudioProviderHttpClient(),
        }),
      )
      registerMiniMaxCoverIpc(
        new MiniMaxCoverCommand({
          usage: canvasAuxiliaryUsage,
          preflight: (identity, purpose) => getRuntime().preflightCover(identity, purpose),
          resolveRuntimeBinding,
          resolveReferences,
          httpClient: options.providerHttpClient ?? createElectronAudioProviderHttpClient(),
          sessions: coverSessions,
        }),
      )
    },
    resolveArtifact,
  })
}

export type { AudioGenerationNodeView }
