import type { CreativeObjectRef } from '../creative/tools'

export const NATIVE_TOOL_CONTRACT_VERSION = '2026-11-17.1' as const
export type NativeEffect = 'none' | 'committed' | 'unknown'
export type NativeRecovery = 'after_correction' | 'after_reread' | 'after_user_decision' | 'inspect_original' | 'none'
export type NativeDiagnostic = Readonly<{
  code: string; category: 'parameter' | 'conflict' | 'permission' | 'execution' | 'observation' | 'unknown'
  messageZh: string; messageEn: string; effect: NativeEffect; path?: string
  targetRef?: CreativeObjectRef; operationId?: string; recovery: NativeRecovery
}>
export type NativeExecution = 'rejected' | 'accepted' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'outcome_unknown'
export type NativeDelivery = 'not_required' | 'pending' | 'ready' | 'partial' | 'blocked'
export type NativeContextEnvelopeV1 = Readonly<{
  version: 1; projectId: string; sessionId: string; turnId: string; workItemId?: string
  goal: string; references: readonly unknown[]; modelConfigId: string; configurationFingerprint: string
  contractVersion: typeof NATIVE_TOOL_CONTRACT_VERSION; permissionScope: Readonly<{ projectId: string; sessionId: string }>
  history?: Readonly<{ sourceMessageIds: readonly string[]; omittedCount: number; hash: string; text: string }>
}>
export type NativeContinuationState = 'waiting_native' | 'waiting_original' | 'ready' | 'dispatching' | 'completed' | 'waiting_user' | 'paused' | 'cancelled' | 'reconciliation_required'
export const nativeObjectRefSchema = {
  type: 'object', properties: { kind: { type: 'string' }, id: { type: 'string', minLength: 1 }, parentId: { type: 'string' }, revision: { type: 'integer', minimum: 0 } }, required: ['kind', 'id'], additionalProperties: false,
} as const
export const nativeDiagnosticSchema = {
  type: 'object', properties: { code: { type: 'string' }, category: { enum: ['parameter', 'conflict', 'permission', 'execution', 'observation', 'unknown'] }, messageZh: { type: 'string' }, messageEn: { type: 'string' }, effect: { enum: ['none', 'committed', 'unknown'] }, path: { type: 'string' }, targetRef: nativeObjectRefSchema, operationId: { type: 'string' }, recovery: { enum: ['after_correction', 'after_reread', 'after_user_decision', 'inspect_original', 'none'] } }, required: ['code', 'category', 'messageZh', 'messageEn', 'effect', 'recovery'], additionalProperties: false,
} as const

export type * from './context'
export type NativeContextEnvelope = NativeContextEnvelopeV1 | import('./context').NativeContextEnvelopeV2
