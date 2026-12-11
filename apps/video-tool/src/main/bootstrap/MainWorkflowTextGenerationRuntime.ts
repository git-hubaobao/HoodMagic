import { textGenerationInputLimits } from '@hoodmagic/video-core'
import { resolveAssetOriginal } from '../assets/AssetOriginalResolver'
import { ManagedImageInputStore } from '../features/generation/image/ManagedImageInputStore'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { ManagedMarkdownInputStore } from '../features/generation/text/ManagedMarkdownInputStore'
import { ManagedTextDocumentInputStore } from '../features/generation/text/ManagedTextDocumentInputStore'
import { ManagedTextMediaInputStore } from '../features/generation/text/ManagedTextMediaInputStore'
import { resolveTextExecutionBinding } from '../features/generation/text/TextExecutionBinding'
import { TextExecutionEvidenceStore } from '../features/generation/text/TextExecutionEvidenceStore'
import { assertTextExecutionScope } from '../features/generation/text/TextExecutionScope'
import { TextGraphReferenceResolver } from '../features/generation/text/TextGraphReferenceResolver'
import { AudioTranscriptionDependencyService } from '../features/generation/text/AudioTranscriptionDependencyService'
import { readTextAssetOriginal } from '../features/generation/text/TextAssetOriginalReader'
import { FileTextOutputCheckpointStore } from '../features/generation/text/TextOutputCheckpointStore'
import { TEXT_RUNTIME_ADAPTER_IDS, isTextRuntimeAdapterId, type TextRuntimeBindingSnapshot } from '../features/generation/text/TextRequestMapper'
import { TextVideoFrameAnalyzer } from '../features/generation/text/TextVideoFrameAnalyzer'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import {
  FileTextContentStore,
  type GenerationRuntimeHost,
  OpenAiTextProviderGateway,
  TextGenerationExecutor,
  TextGenerationRuntime,
  TextMaterializer,
} from '../media/registerCanvasGenerationIpc'
import { resolveTextInputPolicy } from '../media/textModelCapabilities'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { MainCoreRuntime } from './MainCoreRuntime'

export const resolveConfiguredTextBinding = async (
  core: MainCoreRuntime,
  providerProfileId: string,
  upstreamModel: string,
): Promise<TextRuntimeBindingSnapshot> => {
  const configuration = core.getMediaConfigurationV5Service()
  const catalog = await configuration.listRuntimeCatalog()
  const model = catalog.mediaModelConfigs.find((candidate) => {
    if (
      candidate.mediaKind !== 'text' ||
      !isTextRuntimeAdapterId(candidate.adapterId) ||
      candidate.contractVersion !== 1 ||
      candidate.upstreamModel !== upstreamModel ||
      candidate.runtimeReadiness.state !== 'ready'
    ) {
      return false
    }
    const connection = catalog.providerConnections.find(
      (entry) => entry.id === candidate.providerConnectionId && entry.providerProfileId === providerProfileId,
    )
    return connection?.enabled === true
  })
  if (!model) {
    throw Object.assign(new Error('Select an enabled V5 text model with a reviewed Main adapter.'), {
      code: 'model_runtime_unavailable',
    })
  }
  const binding = await configuration.resolveRuntimeBinding(model.id, 'text')
  if (
    binding.modelConfigId !== model.id ||
    binding.providerProfileId !== providerProfileId ||
    binding.providerConnectionId !== model.providerConnectionId ||
    binding.adapterId !== model.adapterId ||
    binding.upstreamModel !== upstreamModel ||
    !isTextRuntimeAdapterId(binding.adapterId) ||
    binding.contractVersion !== 1
  ) {
    throw new Error('Resolved V5 text binding does not match the requested model.')
  }
  return resolveTextExecutionBinding(binding).snapshot
}
export const createMainWorkflowTextGenerationRuntime = ({
  core,
  getGenerationRuntimeHost,
  getWorkflowRepository,
}: Readonly<{
  core: MainCoreRuntime
  getGenerationRuntimeHost: () => GenerationRuntimeHost
  getWorkflowRepository: () => WorkflowRepository
}>): TextGenerationRuntime => {
  const contentStore = new FileTextContentStore(core.getVideoToolDataDir())
  const outputCheckpoints = new FileTextOutputCheckpointStore(core.getVideoToolDataDir())
  const imageInputStore = new ManagedImageInputStore(core.getVideoToolDataDir())
  const markdownInputStore = new ManagedMarkdownInputStore(core.getVideoToolDataDir())
  const documentInputStore = new ManagedTextDocumentInputStore(core.getVideoToolDataDir())
  const mediaInputStore = new ManagedTextMediaInputStore(core.getVideoToolDataDir())
  const videoFrameAnalyzer = new TextVideoFrameAnalyzer()
  const host = getGenerationRuntimeHost()
  const controlledPath = createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())
  const graphReferences = new TextGraphReferenceResolver({
    images: imageInputStore,
    media: mediaInputStore,
    getAsset: async (assetId) => {
      await core.getLocalAssetUploadService().ensureImportedOwnerMediaFacts(assetId)
      return (await core.readVideoToolData()).assetCache.items.find((asset) => asset.id === assetId)
    },
    resolveAssetOriginal: async (asset) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      return readTextAssetOriginal(
        asset,
        asset.assetType === 'Image'
          ? 25 * 1024 * 1024
          : asset.assetType === 'Video'
            ? textGenerationInputLimits.maxVideoBytes
            : textGenerationInputLimits.maxAudioBytes,
        {
          download: (url, options) => core.downloadRemoteAsset(url, options),
          resolveLocal: (candidate) =>
            resolveAssetOriginal(candidate, {
              managed: library.managed,
              resolveControlledLocator: async (_url, candidate) => {
                if (candidate.assetType === 'Video') {
                  const match = /^hoodmagic-media:\/\/artifact\/([^/]+)$/u.exec(
                    candidate.assetUrl ?? candidate.url ?? '',
                  )
                  const original = match?.[1] ? await core.resolveVideoGenerationArtifact(match[1]) : undefined
                  return original ? { filePath: original.filePath, mimeType: original.mimeType } : undefined
                }
                return undefined
              },
            }),
        },
      )
    },
    getArtifact: async (workflowId, runId, artifactId) => {
      const run = await host.queries.getRun(runId)
      if (!run || run.workflowId !== workflowId || run.status !== 'succeeded' || !run.artifactIds.includes(artifactId))
        return undefined
      return (await host.queries.getArtifacts(runId)).find((artifact) => artifact.id === artifactId)
    },
    readArtifact: async (artifact) => {
      const filePath = await controlledPath(artifact)
      if (filePath)
        return {
          bytes: await readBoundedRegularFile(
            filePath,
            artifact.mediaKind === 'image'
              ? 25 * 1024 * 1024
              : artifact.mediaKind === 'video'
                ? textGenerationInputLimits.maxVideoBytes
                : textGenerationInputLimits.maxAudioBytes,
          ),
          ...(typeof artifact.metadata.mimeType === 'string' ? { mimeType: artifact.metadata.mimeType } : {}),
        }
      if (artifact.mediaKind === 'image') return { bytes: await core.readImageGenerationArtifact(artifact) }
      if (artifact.mediaKind === 'video') {
        const original = await core.resolveVideoGenerationArtifact(artifact.id, artifact.contentIdentity)
        if (original)
          return {
            bytes: await readBoundedRegularFile(original.filePath, textGenerationInputLimits.maxVideoBytes),
            mimeType: original.mimeType,
          }
      }
      throw Object.assign(new Error('The selected text context has no controlled original.'), {
        code: 'text_material_original_missing',
      })
    },
  })
  const generationAdapterRegistry = core.getProviderGenerationAdapterRegistry()
  const evidenceStore = new TextExecutionEvidenceStore(core.getVideoToolDataDir())
  const providerGateway = new OpenAiTextProviderGateway({
    httpClient: core.getTextProviderHttpClient(),
    resolveConversationReceipt:(modelConfigId,receiptId,binding)=>{
      if(!binding.providerConnectionId)throw new Error('Remote context requires an immutable account binding.')
      return core.getOpenAiConversationResourceService().resolveReceipt(modelConfigId,receiptId,{providerConnectionId:binding.providerConnectionId,apiKey:binding.apiKey,baseUrl:binding.baseUrl,...(binding.authorizationHeaders?{authorizationHeaders:binding.authorizationHeaders}:{})})
    },
    recordExecution: (scope, result) => evidenceStore.record(scope, result),
    resolveBinding: async (snapshot) => {
      const binding = await core.getMediaConfigurationV5Service().resolveRuntimeBinding(snapshot.modelConfigId, 'text')
      generationAdapterRegistry.assertRuntimeBinding(binding, 'canvas')
      if (
        binding.providerProfileId !== snapshot.providerProfileId ||
        binding.providerConnectionId !== snapshot.providerConnectionId ||
        binding.adapterId !== snapshot.adapterId ||
        binding.contractVersion !== snapshot.contractVersion ||
        binding.upstreamModel !== snapshot.upstreamModel
      ) {
        throw new Error('Resolved V5 text binding does not match the immutable run snapshot.')
      }
      const baseUrl = binding.transport?.endpoint ?? binding.endpointConfig.baseUrl
      const apiKey = binding.credentials.apiKey
      if (typeof baseUrl !== 'string' || !baseUrl || typeof apiKey !== 'string' || !apiKey) {
        throw Object.assign(new Error('The V5 text runtime binding is incomplete.'), {
          code: 'model_runtime_unavailable',
        })
      }
      const execution = resolveTextExecutionBinding(binding)
      assertTextExecutionScope(snapshot.executionScope, execution.executionScope)
      return {
        modelConfigId: binding.modelConfigId,
        providerProfileId: binding.providerProfileId,
        providerConnectionId: binding.providerConnectionId,
        adapterId: snapshot.adapterId,
        contractVersion: 1 as const,
        upstreamModel: binding.upstreamModel,
        baseUrl: execution.baseUrl,
        apiKey,
        ...(binding.transport?.headers ? { authorizationHeaders: binding.transport.headers } : {}),
        accountScope: execution.executionScope.accountRevision,
        executionScope: execution.executionScope,
        capabilities: execution.capabilities,
      }
    },
  })
  const transcription = new AudioTranscriptionDependencyService(core.getVideoToolDataDir(), providerGateway)
  host.registerExecutor(
    new TextGenerationExecutor(
      providerGateway,
      undefined,
      undefined,
      new TextMaterializer({ contentStore }),
      {
        resolve: async (attachment, signal, request) => {
          if (attachment.kind === 'document') return documentInputStore.read(attachment, signal)
          if (attachment.kind === 'image') {
            const { kind: _kind, name: _name, ...descriptor } = attachment
            return Object.freeze({
              kind: 'image' as const,
              mimeType: attachment.mimeType,
              bytes: await imageInputStore.read(descriptor),
            })
          }
          if ((attachment.kind === 'video' || attachment.kind === 'audio') && attachment.processing.mode === 'native') {
            return Object.freeze({ kind: attachment.kind, method: 'native' as const, mimeType: attachment.mimeType, bytes: await mediaInputStore.read(attachment, signal) })
          }
          if (attachment.kind === 'video') {
            return videoFrameAnalyzer.analyze(await mediaInputStore.read(attachment, signal), attachment, signal)
          }
          if (attachment.kind === 'audio') {
            if (!request || !signal) throw new Error('The audio transcription task context is unavailable.')
            const receipt = await transcription.resolve(attachment, await mediaInputStore.read(attachment, signal), request, signal)
            return { kind: 'audio' as const, method: 'transcription' as const, text: receipt.text!, receipt }
          }
          return Object.freeze({
            kind: 'markdown' as const,
            name: attachment.name,
            text: await markdownInputStore.read(attachment),
          })
        },
      },
      outputCheckpoints,
    ),
  )
  for (const adapterId of TEXT_RUNTIME_ADAPTER_IDS) {
    const registration = generationAdapterRegistry.get(adapterId, 1)
    if (!registration) throw new Error('Text runtime registration is missing: ' + adapterId)
    const registrationKey = registration.runtimeRegistrationKey
    generationAdapterRegistry.activateRuntime(registrationKey, {
      surface: 'canvas',
      runtime: providerGateway,
    })
  }
  return new TextGenerationRuntime({
    host,
    contentStore,
    imageInputStore,
    markdownInputStore,
    documentInputStore,
    mediaInputStore,
    resolveGraphReference: (workflowId, reference) => graphReferences.resolve(workflowId, reference),
    getWorkflow: (workflowId, targetNodeId) =>
      targetNodeId
        ? core.getCanvasExecutionWorkflow(workflowId, targetNodeId)
        : core.getWorkflowWithModelConfigMigration(workflowId),
    commitGeneratedDocumentText: (request) => getWorkflowRepository().commitGeneratedTextDocument(request),
    resolveRuntimeBinding: (providerId, modelName) => resolveConfiguredTextBinding(core, providerId, modelName),
    resolveModelConfig: async (modelConfigId) => {
      const binding = await core.getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'text')
      generationAdapterRegistry.assertRuntimeBinding(binding, 'canvas')
      if (!isTextRuntimeAdapterId(binding.adapterId) || binding.contractVersion !== 1) {
        throw Object.assign(new Error('The selected text adapter is unavailable.'), {
          code: 'model_runtime_unavailable',
        })
      }
      const execution = resolveTextExecutionBinding(binding)
      return Object.freeze({
        runtimeBinding: execution.snapshot,
        supportsImageInput: execution.capabilities.supportsImageInput === true,
        textInputPolicy: resolveTextInputPolicy(
          binding.upstreamModel,
          { textToText: true, ...execution.capabilities },
          {
            protocol: execution.capabilities.protocol ?? 'chat-completions',
            adapterId: binding.adapterId,
          },
        ),
      })
    },
    resolveModelCapabilities: async (providerId, modelName) => {
      const snapshot = await resolveConfiguredTextBinding(core, providerId, modelName)
      const binding = await core.getMediaConfigurationV5Service().resolveRuntimeBinding(snapshot.modelConfigId, 'text')
      return Object.freeze({
        supportsImageInput: resolveTextExecutionBinding(binding).capabilities.supportsImageInput === true,
      })
    },
    runtimeV2Enabled: process.env.HOODMAGIC_GENERATION_TEXT_V2 !== '0',
  })
}
