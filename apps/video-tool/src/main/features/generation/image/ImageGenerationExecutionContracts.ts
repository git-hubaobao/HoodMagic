import type { GenerationRun, PrepareContext } from '@hoodmagic/generation-core'
import type {
  CreateImageTaskRequest,
  ImageArtifact,
  ImageTask,
  ImageTaskRuntimeBindingSnapshot,
} from '@hoodmagic/image-core'

import type { ImageArtifactMaterializer } from './ImageArtifactMaterializer'

export type PreparedImageExecution = Readonly<{
  request: CreateImageTaskRequest
}>

export type ImageGenerationRequestPreparer = Readonly<{
  prepare(run: GenerationRun, context: PrepareContext): Promise<PreparedImageExecution>
  discard(prepared: PreparedImageExecution): Promise<void>
}>

export type ImageTaskCoordinatorPort = Readonly<{
  create(request: CreateImageTaskRequest): Promise<ImageTask>
  cancel(taskId: string): Promise<ImageTask | undefined>
  list(): Promise<readonly ImageTask[]>
}>

export type ImageArtifactReader = Readonly<{
  getArtifact(artifactId: string): Promise<ImageArtifact | undefined>
  readArtifact(artifact: ImageArtifact): Promise<Uint8Array>
}>

export type ResolvedImageRuntimeBinding = ImageTaskRuntimeBindingSnapshot &
  Readonly<{
    capabilities: unknown
  }>

export type ResolveImageRuntimeBinding = (modelConfigId: string) => Promise<ResolvedImageRuntimeBinding>

export type ImageGenerationExecutorDependencies = Readonly<{
  requestPreparer: ImageGenerationRequestPreparer
  resolveRuntimeBinding?: ResolveImageRuntimeBinding
  coordinator: ImageTaskCoordinatorPort
  artifacts: ImageArtifactReader
  artifactMaterializer: Pick<ImageArtifactMaterializer, 'materialize'>
}>
