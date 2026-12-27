import { AsyncLocalStorage } from 'node:async_hooks'
import type { ImageTaskRuntimeAdapterId, ImageTaskRuntimeBindingSnapshot } from '@hoodmagic/image-core'
import type { ResolvedImageReferenceInput } from '@hoodmagic/image-core'
import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import { thirdPartyOperationUrl } from '@hoodmagic/provider-adapters'
import type { CredentialStore } from '../credentials/credentialStore'
import {
  defaultImageProviderGateway,
  ImageProviderService,
  type PreparedImageProviderRequest,
} from '../images/imageProviderService'
import { freezeThirdPartyImage2PromptPolicy } from '../images/thirdPartyImage2PromptPolicy'
import { mainImageAdapterContract, resolveMainImageSizingCapabilities } from '../media/imageSizingCapabilities'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../media/mediaConfigurationV5Service'
import type { ProviderGenerationAdapterRegistry } from '../media/runtime/ProviderGenerationAdapterRegistry'
import type { VideoToolDataStore } from '../videoToolDataStore'
import { getAssetLibraryKind, type VideoToolData } from './MainCorePlatformDependencies'
import { imageCapabilityFingerprint } from './MainCoreRuntimeSupport'

type MainCoreImageProviderServiceDependencies = Readonly<{
  dataStore: Pick<VideoToolDataStore, 'read'>
  credentialStore: CredentialStore
  resolveRuntimeBinding?: (modelConfigId: string) => Promise<MainOnlyResolvedProviderRuntimeBinding>
  generationAdapterRegistry?: ProviderGenerationAdapterRegistry
  providerFetch?: ProviderFetch
  unifiedRequestExecutionTimeoutMs?: number | undefined
  resolveVideoInput?: import('../images/imageProviderService.types').ImageVideoInputResolver
  resolveElementReceipts?: import('../images/imageProviderService.types').ImageElementResolver
  uploadReferenceImages?: (
    references: readonly ResolvedImageReferenceInput[],
    signal?: AbortSignal,
  ) => Promise<readonly string[]>
}>

const unavailableV5ImageBinding = (): never => {
  throw Object.assign(new Error('Image V5 runtime binding resolver is unavailable.'), {
    code: 'model_protocol_retired',
  })
}

const requireV5ImageBinding = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
): Readonly<{
  baseUrl: string
  apiKey: string
  adapterId:
    | 'openai.images'
    | 'bailian.images'
    | 'kling.image-expand'
  | 'kling.subject-completion'
  | 'kling.images'
    | 'minimax.images'
    | 'volcengine.ark-images'
    | 'google.gemini-images'
    | 'google.gemini-interactions'
}> => {
  const baseUrl = binding.transport?.endpoint ?? binding.endpointConfig.baseUrl
  const apiKey = binding.credentials.apiKey
  const adapterId =
    binding.adapterId === 'openai.images' ||
    binding.adapterId === 'google.gemini-images' ||
    binding.adapterId === 'google.gemini-interactions' ||
    binding.adapterId === 'kling.image-expand' || binding.adapterId === 'kling.subject-completion' || binding.adapterId === 'kling.images' ||
    binding.adapterId === 'bailian.images' ||
    binding.adapterId === 'minimax.images' ||
    binding.adapterId === 'volcengine.ark-images'
      ? binding.adapterId
      : undefined
  if (
    binding.mediaKind !== 'image' ||
    adapterId === undefined ||
    binding.contractVersion !== 1 ||
    typeof baseUrl !== 'string' ||
    !baseUrl.trim() ||
    typeof apiKey !== 'string' ||
    !apiKey.trim()
  ) {
    unavailableV5ImageBinding()
  }
  const verifiedAdapterId = adapterId!
  return Object.freeze({
    baseUrl:
      binding.providerDefinitionId === 'third-party-compatible'
        ? thirdPartyOperationUrl(baseUrl as string, '/v1')
        : (baseUrl as string),
    apiKey: apiKey as string,
    adapterId: verifiedAdapterId,
  })
}

export const createMainCoreImageProviderService = (
  dependencies: MainCoreImageProviderServiceDependencies,
): ImageProviderService => {
  const runtimeCredentials = new Map<string, string>()
  // Bind each preparation to the same Main resolution used for its transport and model.
  const preparationBinding = new AsyncLocalStorage<MainOnlyResolvedProviderRuntimeBinding>()
  const runtimeCredentialId = (binding: MainOnlyResolvedProviderRuntimeBinding): string =>
    `v5-image:${binding.modelConfigId}:${binding.providerConnectionId}`

  const service = new ImageProviderService({
    readData: () => dependencies.dataStore.read(),
    resolveMediaModel: async (modelConfigId) => {
      const resolveRuntimeBinding =
        dependencies.resolveRuntimeBinding ?? ((_: string) => Promise.resolve(unavailableV5ImageBinding()))
      const binding = preparationBinding.getStore() ?? (await resolveRuntimeBinding(modelConfigId))
      if (binding.modelConfigId !== modelConfigId) unavailableV5ImageBinding()
      dependencies.generationAdapterRegistry?.assertRuntimeBinding(binding, 'canvas')
      const runtime = requireV5ImageBinding(binding)
      const sizing = resolveMainImageSizingCapabilities(
        binding.capabilityValues,
        runtime.adapterId,
        binding.upstreamModel,
      )
      const credentialId = runtimeCredentialId(binding)
      const contract = mainImageAdapterContract(runtime.adapterId, binding.upstreamModel)
      if (!contract) {
        throw Object.assign(new Error('Image V5 runtime binding adapter is unavailable.'), {
          code: 'model_protocol_retired',
        })
      }
      runtimeCredentials.set(credentialId, runtime.apiKey)
      return {
        provider: {
          id: binding.providerProfileId,
          name: `V5 ${runtime.adapterId} image connection`,
          baseUrl: runtime.baseUrl,
          credentialId,
          enabled: true,
          modelConfigs: [],
        },
        model: {
          id: binding.modelConfigId,
          providerId: binding.providerProfileId,
          mediaKind: 'image',
          label: binding.upstreamModel,
          upstreamModel: binding.upstreamModel,
          protocol: 'openai-images',
          enabled: true,
          capabilities: {
            textToImage: binding.capabilityValues.textToImage === true,
            referenceImage:
              runtime.adapterId === 'openai.images'
                ? binding.capabilityValues.referenceImage === true
                : contract.supportsReferenceImage,
            maskedEdit:
              runtime.adapterId === 'openai.images'
                ? binding.capabilityValues.maskedEdit === true
                : contract.supportsMaskedEdit,
          },
          supportedSizes: sizing.ok ? [...sizing.value.supportedSizes] : [],
          supportedQualities: [...contract.supportedQualities],
          supportedFormats: [...contract.supportedFormats],
          maxOutputCount: contract.maxOutputCount,
          maxReferenceImages: contract.maxReferenceImages,
        },
        adapterId: runtime.adapterId,
        ...(sizing.ok ? { sizing: sizing.value } : {}),
      }
    },
    ...(dependencies.unifiedRequestExecutionTimeoutMs === undefined
      ? {}
      : { unifiedRequestExecutionTimeoutMs: dependencies.unifiedRequestExecutionTimeoutMs }),
    credentialStore: {
      get: async (credentialId: string) => runtimeCredentials.get(credentialId),
    },
    gateway: defaultImageProviderGateway,
    ...(dependencies.resolveVideoInput ? { resolveVideoInput: dependencies.resolveVideoInput } : {}),
    ...(dependencies.resolveElementReceipts ? { resolveElementReceipts: dependencies.resolveElementReceipts } : {}),
    ...(dependencies.uploadReferenceImages ? { uploadReferenceImages: dependencies.uploadReferenceImages } : {}),
    ...(dependencies.providerFetch === undefined ? {} : { providerFetch: dependencies.providerFetch }),
  })
  const prepare = service.prepare.bind(service)
  service.prepare = async (request, context): Promise<PreparedImageProviderRequest> => {
    const resolveRuntimeBinding =
      dependencies.resolveRuntimeBinding ?? ((_: string) => Promise.resolve(unavailableV5ImageBinding()))
    const binding = await resolveRuntimeBinding(request.modelConfigId)
    dependencies.generationAdapterRegistry?.assertRuntimeBinding(binding, 'canvas')
    const runtime = requireV5ImageBinding(binding)
    const snapshot = request.runtimeBinding
    if (
      snapshot &&
      (snapshot.providerProfileId !== binding.providerProfileId ||
        snapshot.modelConfigId !== binding.modelConfigId ||
        snapshot.providerConnectionId !== binding.providerConnectionId ||
        snapshot.adapterId !== runtime.adapterId ||
        snapshot.contractVersion !== binding.contractVersion ||
        snapshot.upstreamModel !== binding.upstreamModel ||
        snapshot.capabilityFingerprint !==
          imageCapabilityFingerprint(binding.capabilitySchemaId, binding.capabilityValues))
    ) {
      throw Object.assign(new Error('Image runtime binding changed before task persistence.'), {
        code: 'model_runtime_binding_changed',
      })
    }
    const frozenBinding: ImageTaskRuntimeBindingSnapshot = Object.freeze({
      providerProfileId: binding.providerProfileId,
      modelConfigId: binding.modelConfigId,
      providerConnectionId: binding.providerConnectionId,
      adapterId: runtime.adapterId,
      contractVersion: 1,
      upstreamModel: binding.upstreamModel,
      capabilityFingerprint: imageCapabilityFingerprint(binding.capabilitySchemaId, binding.capabilityValues),
    })
    const promptPolicyBinding = Object.freeze({
      providerDefinitionId: binding.providerDefinitionId,
      adapterId: runtime.adapterId,
      upstreamModel: binding.upstreamModel,
      contractVersion: binding.contractVersion,
      mediaKind: binding.mediaKind,
    })
    const prepared = await preparationBinding.run(binding, () => prepare(request, context))
    return {
      ...prepared,
      execution: {
        ...prepared.execution,
        ...(binding.capabilityValues.imageEditEncoding === 'multipart' ||
        binding.capabilityValues.imageEditEncoding === 'json-images'
          ? { imageEditEncoding: binding.capabilityValues.imageEditEncoding }
          : {}),
        image2PromptPolicy: freezeThirdPartyImage2PromptPolicy(promptPolicyBinding, prepared.resolvedRequest),
        ...(binding.endpointSchemaId === 'endpoint.openai-compatible.v1' && runtime.adapterId === 'google.gemini-images'
          ? { thirdPartyProtocol: 'gemini-generate-content' as const }
          : binding.endpointSchemaId === 'endpoint.openai-compatible.v1' &&
              runtime.adapterId === 'volcengine.ark-images'
            ? { thirdPartyProtocol: 'seedream-images' as const }
            : {}),
      },
      task: {
        ...prepared.task,
        request: {
          ...prepared.task.request,
          runtimeBinding: frozenBinding,
        },
      },
      resolvedRequest: {
        ...prepared.resolvedRequest,
        runtimeBinding: frozenBinding,
      },
    }
  }
  return service
}

export const lookupImageArtifactInVideoToolData = (data: VideoToolData, artifactId: string) => {
  const generatedArtifact = data.imageArtifacts.find((artifact) => artifact.id === artifactId)
  if (generatedArtifact) return generatedArtifact
  const localAsset = data.assetCache.items.find(
    (asset) => asset.id === artifactId && getAssetLibraryKind(asset) === 'local' && asset.assetType === 'Image',
  )
  if (
    !localAsset?.localFilePath ||
    !localAsset.contentHash ||
    !localAsset.sizeBytes ||
    !localAsset.createdAt ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(localAsset.mimeType ?? '')
  )
    return undefined
  return {
    id: localAsset.id,
    taskId: `local-asset:${localAsset.id}`,
    outputId: `local-asset:${localAsset.id}`,
    outputIndex: 0,
    filePath: localAsset.localFilePath,
    fileUrl: localAsset.assetUrl,
    mimeType: localAsset.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
    ...(localAsset.width !== undefined ? { width: localAsset.width } : {}),
    ...(localAsset.height !== undefined ? { height: localAsset.height } : {}),
    sizeBytes: localAsset.sizeBytes,
    source: 'provider_base64' as const,
    contentHash: localAsset.contentHash,
    contentIdentity: `sha256:${localAsset.contentHash}`,
    promotions: [],
    createdAt: localAsset.createdAt,
  }
}
