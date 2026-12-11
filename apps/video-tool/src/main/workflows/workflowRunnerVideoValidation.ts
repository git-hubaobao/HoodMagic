import {
  resolveVideoModelConfig,
  type VideoGenerationRequest,
  type VideoProviderConfig,
  validateVideoGenerationRequest,
} from '@hoodmagic/video-core'
import type { WorkflowRunnerContext } from './workflowRunnerContext'

export function validateProviderConfiguration(
  _context: WorkflowRunnerContext,
  request: VideoGenerationRequest,
  config: VideoProviderConfig,
): void {
  if (!config.apiKey.trim()) {
    throw new Error('Workflow run requires the current provider API key.')
  }
  if (!config.baseUrl.trim()) {
    throw new Error('Workflow run requires the current provider base URL.')
  }

  const model = resolveVideoModelConfig(request.model, config.models)
  if (model.provider !== 'both' && model.provider !== request.provider) {
    throw new Error(`Model ${request.model} is not compatible with provider ${request.provider}.`)
  }
  if (request.returnLastFrame && !model.supportsReturnLastFrame) {
    throw new Error(`Model ${request.model} does not support returning the last frame.`)
  }

  const validation = validateVideoGenerationRequest(request, model)
  if (!validation.ok) {
    throw new Error(validation.issues.map((issue) => issue.message).join('\n'))
  }
}
