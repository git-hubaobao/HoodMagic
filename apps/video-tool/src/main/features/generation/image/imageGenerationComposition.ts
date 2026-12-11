import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { generationArtifactOrigin, type GenerationArtifact } from '@hoodmagic/generation-core'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { MAX_IMAGE_BINARY_BYTES } from '../../../images/validateImageBinary'
import { createControlledGenerationArtifactPathResolver } from '../sqlite/ControlledGenerationArtifactPathResolver'
import { ImageArtifactReferenceResolver } from '../../../workflows/imageArtifactReferenceResolver'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { ImageArtifactMaterializer } from './ImageArtifactMaterializer'
import {
  ImageGenerationInputCompiler,
  type ImageGenerationInputCompilerDependencies,
} from './ImageGenerationInputCompiler'
import type { ResolveImageRuntimeBinding } from './ImageGenerationExecutionContracts'
import { ImageGenerationRuntime } from './ImageGenerationRuntime'
import { ManagedImageInputStore } from './ManagedImageInputStore'
import { toResolvedNativeImageContent } from './nativeImageContent'
import {
  type ImageGenerationRuntimeRegistrationDependencies,
  registerImageGenerationRuntime,
} from './registerImageGenerationRuntime'

type ImageGenerationCompositionDependencies = Readonly<{
  getHost(): GenerationRuntimeHost
  legacyRuns: Readonly<{ getRun(workflowId: string, runId: string): Promise<WorkflowNodeRun> }>
  getWorkflow: ConstructorParameters<typeof ImageGenerationRuntime>[0]['getWorkflow']
  resolveAsset: ImageGenerationInputCompilerDependencies['resolveAsset']
  resolveActiveText: ImageGenerationInputCompilerDependencies['resolveActiveText']
  resolveRuntimeBinding?: ResolveImageRuntimeBinding
  runtimeV2Enabled: boolean
  dataDirectory: string
  getRegistration(): Omit<
    ImageGenerationRuntimeRegistrationDependencies,
    'artifactMaterializer' | 'host' | 'resolveAsset'
  >
  getReferenceResolverOptions(): NonNullable<ConstructorParameters<typeof ImageArtifactReferenceResolver>[0]>
}>

export const createImageGenerationComposition = (dependencies: ImageGenerationCompositionDependencies) => {
  let runtime: ImageGenerationRuntime | undefined
  let referenceResolver: ImageArtifactReferenceResolver | undefined
  const managedInputStore = new ManagedImageInputStore(dependencies.dataDirectory)
  const artifactMaterializer = new ImageArtifactMaterializer({ contentStore: managedInputStore })
  const controlledPath = createControlledGenerationArtifactPathResolver(dependencies.dataDirectory)
  const readArtifact = async (artifact: GenerationArtifact): Promise<Uint8Array> => {
    if (generationArtifactOrigin(artifact) !== 'transferred_generation') return artifactMaterializer.readArtifact(artifact)
    // Workbench originals are not generation-v2 native artifact files.
    const filePath = await controlledPath(artifact)
    if (!filePath) throw new Error('Transferred image original is unavailable.')
    return readBoundedRegularFile(filePath, MAX_IMAGE_BINARY_BYTES)
  }
  let registered = false
  return Object.freeze({
    getRuntime: (): ImageGenerationRuntime => {
      const host = dependencies.getHost()
      const compiler = new ImageGenerationInputCompiler({
        generation: host.queries,
        legacyRuns: dependencies.legacyRuns,
        resolveAsset: dependencies.resolveAsset,
        resolveActiveText: dependencies.resolveActiveText,
      })
      runtime ??= new ImageGenerationRuntime({
        host,
        getWorkflow: dependencies.getWorkflow,
        compileInput: (workflow, nodeId, promptPolicy) => compiler.compile(workflow, nodeId, promptPolicy),
        ...(dependencies.resolveRuntimeBinding ? { resolveRuntimeBinding: dependencies.resolveRuntimeBinding } : {}),
        persistInput: async (input) => {
          if (input.kind === 'bytes') {
            return Object.freeze({
              kind: 'managed_input' as const,
              ...(await managedInputStore.put(input.bytes, { expectedMimeType: input.expectedMimeType })),
            })
          }
          const asset = await dependencies.resolveAsset(input.assetId)
          if (!asset || asset.id !== input.assetId) throw new Error(`Image asset ${input.assetId} is unavailable.`)
          const registration = dependencies.getRegistration()
          const bytes = asset.ownedArtifact
            ? await registration.readArtifact(asset.ownedArtifact)
            : asset.remoteUrl && registration.downloadAsset
              ? (await registration.downloadAsset(asset.remoteUrl, new AbortController().signal)).bytes
              : undefined
          if (!bytes) throw new Error(`Image asset ${input.assetId} has no controlled readable content.`)
          return Object.freeze({
            kind: 'managed_input' as const,
            ...(await managedInputStore.put(bytes)),
          })
        },
        runtimeV2Enabled: dependencies.runtimeV2Enabled,
      })
      return runtime
    },
    getReferenceResolver: (): ImageArtifactReferenceResolver => {
      referenceResolver ??= new ImageArtifactReferenceResolver(dependencies.getReferenceResolverOptions())
      return referenceResolver
    },
    resolveManagedInput: (contentHash: string) => managedInputStore.resolve(contentHash),
    readArtifact,
    resolveNativeContent: (contentHash: string) => managedInputStore.resolve(contentHash),
    resolveNativeArtifactContent: (contentHash: string) =>
      managedInputStore.resolve(contentHash).then(toResolvedNativeImageContent),
    registerRuntime: (): void => {
      if (registered) return
      registerImageGenerationRuntime({
        ...dependencies.getRegistration(),
        ...(dependencies.resolveRuntimeBinding ? { resolveRuntimeBinding: dependencies.resolveRuntimeBinding } : {}),
        host: dependencies.getHost(),
        resolveAsset: dependencies.resolveAsset,
        managedInputs: managedInputStore,
        artifactMaterializer: {
          materialize: (...args) => artifactMaterializer.materialize(...args),
          readArtifact,
        },
      })
      registered = true
    },
  })
}

export { createAuthoritativeImageAssetResolver } from './authoritativeImageAssetResolver'
