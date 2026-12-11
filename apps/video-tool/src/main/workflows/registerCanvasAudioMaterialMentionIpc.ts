import { type IpcMainInvokeEvent, ipcMain } from 'electron'

import {
  CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS,
  CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
  type ChooseCanvasAudioPromptMaterialMentionRequest,
  type GetAudioPromptMaterialMentionCandidatesRequest,
} from '../../shared/ipc/canvasMaterialMention'
import type { CanvasAudioMaterialMentionService } from './CanvasAudioMaterialMentionService'
import type { WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'

type Registrar = Pick<typeof ipcMain, 'handle'>
type RecordValue = Record<string, unknown>

export type CanvasAudioMaterialMentionIpcDependencies = Readonly<{
  service: Pick<CanvasAudioMaterialMentionService, 'listCandidates' | 'choose'>
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  registrar?: Registrar
}>

const record = (value: unknown): RecordValue | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : undefined

const identifier = (value: unknown): string | undefined =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  value.trim() === value &&
  !/[\p{Cc}]/u.test(value)
    ? value
    : undefined

const trusted = (event: IpcMainInvokeEvent, policy: WorkflowRuntimeSenderTrustPolicy): void => {
  if (!policy(event as unknown as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
    throw new Error('Canvas audio material mention IPC sender is not trusted.')
  }
}

const candidatesRequest = (value: unknown): GetAudioPromptMaterialMentionCandidatesRequest | undefined => {
  const input = record(value)
  if (!input || Object.keys(input).some((key) => key !== 'workflowId' && key !== 'targetAudioNodeId')) return undefined
  const workflowId = identifier(input.workflowId)
  const targetAudioNodeId = identifier(input.targetAudioNodeId)
  return workflowId && targetAudioNodeId ? Object.freeze({ workflowId, targetAudioNodeId }) : undefined
}

const chooseRequest = (value: unknown): ChooseCanvasAudioPromptMaterialMentionRequest | undefined => {
  const input = record(value)
  const allowed = [
    'commandId',
    'workflowId',
    'expectedWorkflowRevision',
    'targetAudioNodeId',
    'source',
    'serializedPromptWithPlaceholder',
  ]
  if (!input || Object.keys(input).some((key) => !allowed.includes(key))) return undefined
  const commandId = identifier(input.commandId)
  const workflowId = identifier(input.workflowId)
  const targetAudioNodeId = identifier(input.targetAudioNodeId)
  const source = record(input.source)
  const prompt = input.serializedPromptWithPlaceholder
  const edgeId = source ? identifier(source.edgeId) : undefined
  const assetId = source ? identifier(source.assetId) : undefined
  const position = source ? record(source.position) : undefined
  const validPosition =
    position &&
    Object.keys(position).length === 2 &&
    typeof position.x === 'number' &&
    typeof position.y === 'number' &&
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Math.abs(position.x) <= 1_000_000 &&
    Math.abs(position.y) <= 1_000_000
  if (
    !commandId ||
    !workflowId ||
    !targetAudioNodeId ||
    !Number.isSafeInteger(input.expectedWorkflowRevision) ||
    (input.expectedWorkflowRevision as number) < 0 ||
    typeof prompt !== 'string' ||
    prompt.length > 128 * 1024 ||
    prompt.indexOf(CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER) === -1 ||
    prompt.indexOf(CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER) !==
      prompt.lastIndexOf(CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER) ||
    !source
  )
    return undefined
  const parsedSource =
    source.kind === 'direct_source' && Object.keys(source).length === 1
      ? Object.freeze({ kind: 'direct_source' as const })
      : source.kind === 'connected_edge' && Object.keys(source).length === 2 && edgeId
        ? Object.freeze({ kind: 'connected_edge' as const, edgeId })
        : source.kind === 'library_asset' && Object.keys(source).length === 3 && assetId && validPosition
          ? Object.freeze({
              kind: 'library_asset' as const,
              assetId,
              position: { x: position.x as number, y: position.y as number },
            })
          : undefined
  return parsedSource
    ? Object.freeze({
        commandId,
        workflowId,
        targetAudioNodeId,
        source: parsedSource,
        expectedWorkflowRevision: input.expectedWorkflowRevision as number,
        serializedPromptWithPlaceholder: prompt,
      })
    : undefined
}

export const registerCanvasAudioMaterialMentionIpc = (
  dependencies: CanvasAudioMaterialMentionIpcDependencies,
): void => {
  const registrar = dependencies.registrar ?? ipcMain
  registrar.handle(CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS.getCandidates, async (event, raw: unknown) => {
    trusted(event, dependencies.isTrustedRenderer)
    const request = candidatesRequest(raw)
    if (!request) throw new Error('Canvas audio material mention candidate request is invalid.')
    return dependencies.service.listCandidates(request)
  })
  registrar.handle(CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS.choose, async (event, raw: unknown) => {
    trusted(event, dependencies.isTrustedRenderer)
    const request = chooseRequest(raw)
    return request
      ? dependencies.service.choose(request)
      : Object.freeze({ ok: false as const, code: 'material_mention_invalid' as const })
  })
}
