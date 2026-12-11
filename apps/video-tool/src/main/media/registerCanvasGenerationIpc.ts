import { ipcMain } from 'electron'

import {
  CANVAS_GENERATION_IPC_CHANNELS,
  type CanvasTextGenerationRequest,
  type CanvasTextGenerationResult,
} from '../../shared/ipc/canvasGeneration'
import type { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'

export * from './generationRuntimeExports'
export {
  registerMediaArtifactProtocol,
  toControlledMediaArtifactUrl,
} from './registerMediaArtifactProtocol'
export { resolveTextModelCapabilities } from './textModelCapabilities'

type CanvasGenerationIpcDependencies = Readonly<{
  textRuntime: TextGenerationRuntime
  onDeprecatedInvocation?: () => void
}>

const assertTextRequest = (value: unknown): CanvasTextGenerationRequest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Text generation parameters are invalid.')
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error('Text generation parameters are invalid.')
  }
  const allowed = new Set([
    'requestId',
    'workflowId',
    'nodeId',
    'expectedNodeRevision',
    'providerId',
    'model',
    'prompt',
    'temperature',
    'maxTokens',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error('Text generation parameters are invalid.')
  }
  const request = value as CanvasTextGenerationRequest
  if (
    !request ||
    typeof request.requestId !== 'string' ||
    typeof request.providerId !== 'string' ||
    typeof request.model !== 'string' ||
    typeof request.prompt !== 'string' ||
    !request.requestId.trim() ||
    request.requestId.length > 128 ||
    !request.providerId.trim() ||
    !request.model.trim() ||
    !request.prompt.trim() ||
    request.prompt.length > 100_000 ||
    !Number.isFinite(request.temperature) ||
    request.temperature < 0 ||
    request.temperature > 2 ||
    !Number.isSafeInteger(request.maxTokens) ||
    request.maxTokens < 1 ||
    request.maxTokens > 32_768 ||
    typeof request.workflowId !== 'string' ||
    !request.workflowId.trim() ||
    typeof request.nodeId !== 'string' ||
    !request.nodeId.trim() ||
    !Number.isSafeInteger(request.expectedNodeRevision) ||
    request.expectedNodeRevision < 0
  ) {
    throw new Error('Text generation parameters are invalid.')
  }
  return request
}

export const registerCanvasGenerationIpc = (dependencies: CanvasGenerationIpcDependencies): void => {
  ipcMain.handle(
    CANVAS_GENERATION_IPC_CHANNELS.generateText,
    async (_event, unsafeRequest: unknown): Promise<CanvasTextGenerationResult> => {
      const request = assertTextRequest(unsafeRequest)
      dependencies.onDeprecatedInvocation?.()
      const accepted = await dependencies.textRuntime.start({
        commandId: request.requestId,
        workflowId: request.workflowId,
        nodeId: request.nodeId,
        expectedNodeRevision: request.expectedNodeRevision,
      })
      await dependencies.textRuntime.waitForRun(accepted.id)
      const view = await dependencies.textRuntime.getNodeView(request.workflowId, request.nodeId)
      const completed = view.runs.find((run) => run.id === accepted.id)
      if (completed?.status !== 'succeeded' || !view.activeText) {
        throw new Error(completed?.error?.message ?? 'Text generation did not produce an artifact.')
      }
      return { text: view.activeText, model: request.model, warnings: [] }
    },
  )
}

export { registerMainCanvasNodeGenerationIpc } from './registerCanvasNodeGenerationComposition'
