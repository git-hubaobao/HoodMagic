export const CANVAS_GENERATION_IPC_CHANNELS = {
  generateText: 'video-tool:generate-canvas-text',
} as const

export type CanvasTextGenerationRequest = Readonly<{
  requestId: string
  providerId: string
  model: string
  prompt: string
  temperature: number
  maxTokens: number
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
}>

export type CanvasTextGenerationResult = Readonly<{
  text: string
  model: string
  warnings: readonly Readonly<{
    code: 'capabilities_defaulted' | 'temperature_omitted'
    message: string
  }>[]
}>
