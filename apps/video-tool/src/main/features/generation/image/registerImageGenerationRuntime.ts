import type {
  AdoptGenerationProviderBindingInput,
  GenerationArtifact,
  GenerationExecutor,
  GenerationRun,
} from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type { ImageArtifactMaterializer } from './ImageArtifactMaterializer'
import { ImageGenerationExecutor } from './ImageGenerationExecutor'
import type { ImageTaskCoordinatorPort, ResolveImageRuntimeBinding } from './ImageGenerationExecutionContracts'
import { type AuthoritativeImageAssetInput, ImageGenerationRequestPreparer } from './ImageGenerationRequestPreparer'
import { adoptImageTaskBindings } from './ImageTaskBindingAdopter'
import type { ManagedImageInputDescriptor } from './ManagedImageInputStore'

export type ImageGenerationRuntimeHost = Readonly<{
  queries: Readonly<{
    getRun(runId: string): Promise<GenerationRun | undefined>
    getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  }>
  registerExecutor(executor: GenerationExecutor<unknown>): void
  registerPreRecoveryHook(hook: () => Promise<void>): void
  adoptProviderBinding(input: AdoptGenerationProviderBindingInput): Promise<GenerationRun>
}>

export type ImageGenerationRuntimeRegistrationDependencies = Readonly<{
  host: ImageGenerationRuntimeHost
  resolveRuntimeBinding?: ResolveImageRuntimeBinding
  coordinator: ImageTaskCoordinatorPort
  dataStore: Readonly<{
    read(): Promise<Readonly<{ imageArtifacts: readonly ImageArtifact[] }>>
  }>
  readArtifact(artifact: ImageArtifact): Promise<Uint8Array>
  resolveAsset?(assetId: string): Promise<AuthoritativeImageAssetInput | undefined>
  downloadAsset?(url: string, signal: AbortSignal): Promise<Readonly<{ bytes: Uint8Array }>>
  staging: Readonly<{
    stageArtifact(artifact: ImageArtifact): Promise<{
      source: 'staged_file'
      referenceId: string
      name: string
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
      size: number
      width: number
      height: number
      expiresAt: string
    }>
    stageBytes?(
      input: Readonly<{
        name: string
        mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        bytes: Uint8Array
      }>,
    ): Promise<{
      source: 'staged_file'
      referenceId: string
      name: string
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
      size: number
      width: number
      height: number
      expiresAt: string
    }>
    release(referenceIds: readonly string[]): Promise<void>
  }>
  managedInputs?: Readonly<{
    read(descriptor: ManagedImageInputDescriptor): Promise<Uint8Array>
  }>
  artifactMaterializer: Pick<ImageArtifactMaterializer, 'materialize' | 'readArtifact'>
}>

export const registerImageGenerationRuntime = (
  dependencies: ImageGenerationRuntimeRegistrationDependencies,
): ImageGenerationExecutor => {
  const getLegacyArtifact = async (artifactId: string): Promise<ImageArtifact | undefined> =>
    (await dependencies.dataStore.read()).imageArtifacts.find((artifact) => artifact.id === artifactId)
  const requestPreparer = new ImageGenerationRequestPreparer({
    generationArtifacts: dependencies.host.queries,
    legacyArtifacts: {
      getArtifact: getLegacyArtifact,
      readArtifact: dependencies.readArtifact,
    },
    ...(dependencies.resolveAsset && dependencies.downloadAsset
      ? {
          assets: {
            getAsset: dependencies.resolveAsset,
            download: dependencies.downloadAsset,
          },
        }
      : {}),
    staging: dependencies.staging,
    ...(dependencies.managedInputs ? { managedInputs: dependencies.managedInputs } : {}),
    nativeArtifacts: dependencies.artifactMaterializer,
  })
  const executor = new ImageGenerationExecutor({
    requestPreparer,
    ...(dependencies.resolveRuntimeBinding ? { resolveRuntimeBinding: dependencies.resolveRuntimeBinding } : {}),
    coordinator: dependencies.coordinator,
    artifacts: { getArtifact: getLegacyArtifact, readArtifact: dependencies.readArtifact },
    artifactMaterializer: dependencies.artifactMaterializer,
  })
  dependencies.host.registerExecutor(executor)
  dependencies.host.registerPreRecoveryHook(async () => {
    await adoptImageTaskBindings(
      {
        getRun: (runId) => dependencies.host.queries.getRun(runId),
        adoptProviderBinding: (input) => dependencies.host.adoptProviderBinding(input),
      },
      dependencies.coordinator,
    )
  })
  return executor
}
