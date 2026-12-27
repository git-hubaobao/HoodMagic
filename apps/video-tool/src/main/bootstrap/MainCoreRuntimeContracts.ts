import type { GenerationRuntimeHost, TextGenerationRuntime, WorkflowRepository } from './MainCoreMediaDependencies'

export type MainCoreRuntimeDependencies = {
  mainModuleDirectory: string
  projectLifetime?: AbortSignal
  getGenerationRuntimeHost(): GenerationRuntimeHost
  getCanvasLocalMedia?(): import('../workflows/CanvasLocalMediaService').CanvasLocalMediaService
  getWorkflowRepository(): WorkflowRepository
  getTextGenerationRuntime(): TextGenerationRuntime
}
