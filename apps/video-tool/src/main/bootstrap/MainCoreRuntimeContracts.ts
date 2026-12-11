import type { GenerationRuntimeHost, TextGenerationRuntime, WorkflowRepository } from './MainCoreMediaDependencies'

export type MainCoreRuntimeDependencies = {
  mainModuleDirectory: string
  getGenerationRuntimeHost(): GenerationRuntimeHost
  getCanvasLocalMedia?(): import('../workflows/CanvasLocalMediaService').CanvasLocalMediaService
  getWorkflowRepository(): WorkflowRepository
  getTextGenerationRuntime(): TextGenerationRuntime
}
