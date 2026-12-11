import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { CanvasLocalMediaIdentity, CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../../shared/ipc/canvasLocalMedia'
import type { NativeDomainJsonSchema } from './CreativeDomainToolContract'

export const CANVAS_RENDER_SEQUENCE = 'canvas_render_sequence'
export const CANVAS_RENDER_SEQUENCE_READ = 'canvas_render_sequence_read'
export const CANVAS_RUN_LOCAL_MEDIA_RECIPE = 'canvas_run_local_media_recipe'
export const CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ = 'canvas_run_local_media_recipe_read'

export const isCanvasLocalMediaStart = (tool: string) => tool === CANVAS_RENDER_SEQUENCE || tool === CANVAS_RUN_LOCAL_MEDIA_RECIPE
export const isCanvasLocalMediaTool = (tool: string) => isCanvasLocalMediaStart(tool) ||
  tool === CANVAS_RENDER_SEQUENCE_READ || tool === CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ

type RenderAction = Extract<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' }>
export type NativeCanvasRenderRequest = Omit<CanvasLocalMediaRequest, 'action'> & Omit<RenderAction, 'kind'> & { scope: CreativeToolScope }
export type NativeCanvasRenderRead = CanvasLocalMediaIdentity & { scope: CreativeToolScope }
export type NativeCanvasRecipeRequest = Omit<CanvasLocalMediaRequest, 'action'> & { scope: CreativeToolScope; name?: string; resumeOperationId?: string }
export type NativeCanvasRecipeReceipt = CanvasLocalMediaReceipt

export type NativeCanvasRenderReceipt = Pick<CanvasLocalMediaReceipt, 'workflowId' | 'operationId' | 'nodeId' | 'state' | 'durationMs' | 'errorCode'> & {
  sequenceRevision: number
  current: boolean
  artifacts?: readonly { role: 'video'; contentId: string; previewUrl: string }[]
}

export function canvasLocalMediaActor(scope: CreativeToolScope, kind: 'render' | 'recipe'): string {
  // Keep existing render IDs readable, and prevent either tool from reading
  // another job kind through an incompatible result contract.
  return `creative:canvas-${kind}:${JSON.stringify([scope.projectId, scope.sessionId, scope.workItemId ?? null])}`
}

const string = { type: 'string' }
const identity = { ...string, minLength: 1, maxLength: 240 }
const revision = { type: 'integer', minimum: 0 }
const boundedInteger = (maximum: number) => ({ type: 'integer', minimum: 1, maximum })
const exact = (properties: Record<string, NativeDomainJsonSchema>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false })

export const canvasRecipeFields = { workflowId: identity, nodeId: identity, expectedGraphRevision: revision }
export const canvasRecipeRunFields = { ...canvasRecipeFields, name: { ...string, minLength: 1, maxLength: 160 }, resumeOperationId: identity }
export const canvasRenderFields = {
  ...canvasRecipeFields, expectedSequenceRevision: revision,
  width: boundedInteger(8192), height: boundedInteger(8192),
  frameRate: exact({ numerator: boundedInteger(100000), denominator: boundedInteger(100000) }),
}
export const canvasRenderReadFields = { workflowId: identity, operationId: identity }
