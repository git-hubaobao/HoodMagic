import { type IpcMainInvokeEvent, ipcMain } from 'electron'

import {
  CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS,
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
  type ChooseCanvasVideoPromptMaterialMentionRequest,
  type GetVideoPromptMaterialMentionCandidatesRequest,
} from '../../shared/ipc/canvasMaterialMention'
import type { WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'
import { CanvasVideoMaterialMentionError } from './CanvasVideoMaterialMentionError'
import type { CanvasVideoMaterialMentionService } from './CanvasVideoMaterialMentionService'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>
type PlainRecord = Record<string, unknown>

export type CanvasVideoMaterialMentionIpcDependencies = Readonly<{
  service: Pick<CanvasVideoMaterialMentionService, 'listCandidates' | 'choose'>
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  registrar?: IpcRegistrar
}>

const assertTrusted = (event: IpcMainInvokeEvent, policy: WorkflowRuntimeSenderTrustPolicy): void => {
  if (!policy(event as unknown as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
    throw new Error('Canvas material mention IPC sender is not trusted.')
  }
}

const record = (value: unknown): PlainRecord | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? (value as PlainRecord) : undefined
}

const identifier = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !value || value.length > 200 || value.trim() !== value || /[\p{Cc}]/u.test(value)) {
    return undefined
  }
  return value
}

const revision = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined

const promptWithOnePlaceholder = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 128 * 1024) return undefined
  const first = value.indexOf(CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER)
  if (
    first === -1 ||
    value.indexOf(
      CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
      first + CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER.length,
    ) !== -1
  ) {
    return undefined
  }
  return value
}

const parseCandidatesRequest = (value: unknown): GetVideoPromptMaterialMentionCandidatesRequest | undefined => {
  const input = record(value)
  if (!input || Object.keys(input).some((key) => key !== 'workflowId' && key !== 'targetVideoNodeId')) return undefined
  const workflowId = identifier(input.workflowId)
  const targetVideoNodeId = identifier(input.targetVideoNodeId)
  return workflowId && targetVideoNodeId ? Object.freeze({ workflowId, targetVideoNodeId }) : undefined
}

const parseSource = (value: unknown): ChooseCanvasVideoPromptMaterialMentionRequest['source'] | undefined => {
  const source = record(value)
  if (!source) return undefined
  const kind = source.kind
  if (kind === 'connected_edge' && Object.keys(source).every((key) => key === 'kind' || key === 'edgeId')) {
    const edgeId = identifier(source.edgeId)
    return edgeId ? Object.freeze({ kind, edgeId }) : undefined
  }
  if (kind === 'canvas_node' && Object.keys(source).every((key) => key === 'kind' || key === 'sourceNodeId')) {
    const sourceNodeId = identifier(source.sourceNodeId)
    return sourceNodeId ? Object.freeze({ kind, sourceNodeId }) : undefined
  }
  if (kind === 'direct_source' && Object.keys(source).every((key) => key === 'kind')) return Object.freeze({ kind })
  if (
    kind !== 'library_asset' ||
    !source ||
    !Object.keys(source).every((key) => key === 'kind' || key === 'assetId' || key === 'position')
  ) {
    return undefined
  }
  const assetId = identifier(source.assetId)
  const position = record(source.position)
  if (
    !assetId ||
    !position ||
    !Object.keys(position).every((key) => key === 'x' || key === 'y') ||
    typeof position.x !== 'number' ||
    typeof position.y !== 'number' ||
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.y) ||
    Math.abs(position.x) > 1_000_000 ||
    Math.abs(position.y) > 1_000_000
  ) {
    return undefined
  }
  return Object.freeze({ kind, assetId, position: Object.freeze({ x: position.x, y: position.y }) })
}

const parseChooseRequest = (value: unknown): ChooseCanvasVideoPromptMaterialMentionRequest | undefined => {
  const input = record(value)
  if (
    !input ||
    Object.keys(input).some(
      (key) =>
        key !== 'commandId' &&
        key !== 'workflowId' &&
        key !== 'expectedWorkflowRevision' &&
        key !== 'targetVideoNodeId' &&
        key !== 'source' &&
        key !== 'serializedPromptWithPlaceholder',
    )
  ) {
    return undefined
  }
  const commandId = identifier(input.commandId)
  const workflowId = identifier(input.workflowId)
  const expectedWorkflowRevision = revision(input.expectedWorkflowRevision)
  const targetVideoNodeId = identifier(input.targetVideoNodeId)
  const source = parseSource(input.source)
  const serializedPromptWithPlaceholder = promptWithOnePlaceholder(input.serializedPromptWithPlaceholder)
  if (
    !commandId ||
    !workflowId ||
    expectedWorkflowRevision === undefined ||
    !targetVideoNodeId ||
    !source ||
    serializedPromptWithPlaceholder === undefined
  ) {
    return undefined
  }
  return Object.freeze({
    commandId,
    workflowId,
    expectedWorkflowRevision,
    targetVideoNodeId,
    source,
    serializedPromptWithPlaceholder,
  })
}

/** The Electron boundary transports all expected command failures as `{ ok: false, code }`. */
export const registerCanvasVideoMaterialMentionIpc = (
  dependencies: CanvasVideoMaterialMentionIpcDependencies,
): void => {
  const registrar = dependencies.registrar ?? ipcMain
  registrar.handle(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.getCandidates, async (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    const request = parseCandidatesRequest(rawRequest)
    if (!request) throw new Error('Canvas material mention candidate request is invalid.')
    return dependencies.service.listCandidates(request)
  })
  registrar.handle(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.choose, async (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    const request = parseChooseRequest(rawRequest)
    if (!request) return Object.freeze({ ok: false as const, code: 'material_mention_invalid' as const })
    try {
      return await dependencies.service.choose(request)
    } catch (error) {
      if (error instanceof CanvasVideoMaterialMentionError)
        return Object.freeze({ ok: false as const, code: error.code })
      const code = (error as { code?: unknown } | undefined)?.code
      if (code === 'workflow_revision_conflict') return Object.freeze({ ok: false as const, code })
      console.error('[canvas material mention] unexpected command failure')
      return Object.freeze({ ok: false as const, code: 'material_mention_unbound' as const })
    }
  })
}
