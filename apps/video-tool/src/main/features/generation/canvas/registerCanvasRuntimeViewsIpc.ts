import { type IpcMainInvokeEvent, ipcMain } from 'electron'

import {
  CANVAS_RUNTIME_VIEWS_IPC_CHANNELS,
  type CanvasRuntimeViewsRequest,
} from '../../../../shared/ipc/canvasRuntimeViews'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../../workflows/WorkflowRuntimeSenderTrust'
import type { CanvasRuntimeViewsService } from './CanvasRuntimeViewsService'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

export type CanvasRuntimeViewsIpcDependencies = Readonly<{
  service: CanvasRuntimeViewsService
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  registrar?: IpcRegistrar
}>

const assertTrusted = (event: IpcMainInvokeEvent, isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy): void => {
  if (!isTrustedRenderer(event as unknown as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
    throw new Error('Canvas runtime views IPC sender is not trusted.')
  }
}

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Canvas runtime views request is invalid.')
  return value as Record<string, unknown>
}

const identifier = (value: unknown, field: string): string => {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim() !== value ||
    value.length > 256 ||
    [...value].some((character) => character.charCodeAt(0) <= 0x1f || character.charCodeAt(0) === 0x7f)
  ) {
    throw new Error(`Canvas ${field} is invalid.`)
  }
  return value
}

const nodeIds = (value: unknown, field: string): readonly string[] => {
  if (!Array.isArray(value) || value.length > 500) throw new Error(`Canvas ${field} is invalid.`)
  const decoded = value.map((candidate) => identifier(candidate, field))
  if (new Set(decoded).size !== decoded.length) throw new Error(`Canvas ${field} contains duplicate identities.`)
  return Object.freeze(decoded)
}

const decodeRequest = (value: unknown): CanvasRuntimeViewsRequest => {
  const input = record(value)
  const allowed = ['workflowId', 'textNodeIds', 'imageNodeIds', 'videoNodeIds']
  if (Object.keys(input).some((key) => !allowed.includes(key)) || allowed.some((key) => !Object.hasOwn(input, key))) {
    throw new Error('Canvas runtime views request contains unsupported fields.')
  }
  const textNodeIds = nodeIds(input.textNodeIds, 'textNodeIds')
  const imageNodeIds = nodeIds(input.imageNodeIds, 'imageNodeIds')
  const videoNodeIds = nodeIds(input.videoNodeIds, 'videoNodeIds')
  if (textNodeIds.length + imageNodeIds.length + videoNodeIds.length > 500) {
    throw new Error('Canvas runtime views request exceeds the Canvas node limit.')
  }
  return Object.freeze({
    workflowId: identifier(input.workflowId, 'workflowId'),
    textNodeIds,
    imageNodeIds,
    videoNodeIds,
  })
}

/** Registers the Canvas-only, identity-shaped runtime-view batch projection. */
export const registerCanvasRuntimeViewsIpc = (dependencies: CanvasRuntimeViewsIpcDependencies): void => {
  const registrar = dependencies.registrar ?? ipcMain
  registrar.handle(CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews, (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    return dependencies.service.getViews(decodeRequest(rawRequest))
  })
}
