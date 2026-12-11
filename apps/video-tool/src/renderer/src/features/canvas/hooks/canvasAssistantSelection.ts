import type { CanvasNodeIdentityAssignment, WorkflowDocument } from '@hoodmagic/video-core'

import { createContext } from 'react'

import type { CanvasSelectionTarget, CreativeCanvasSelectionReference, CreativeInputReference } from '../../../../../shared/creative/contracts'

export type CanvasAssistantSelectionScope = Readonly<{ projectId: string; sessionId: string; workItemId: string }>
export type CanvasAssistantSelectionValidator = (references: readonly CreativeInputReference[]) => Promise<void>

export function sameCanvasSelectionIds(left: readonly string[], right: readonly string[]): boolean {
  const remaining = new Set(left)
  return left.length === right.length && remaining.size === left.length && right.every(id => remaining.delete(id))
}

export function mergeCanvasAssistantSelection(
  existing: readonly CreativeInputReference[],
  incoming: readonly CreativeInputReference[],
  scope: Pick<CanvasAssistantSelectionScope, 'projectId' | 'sessionId'>,
): { state: 'invalid' | 'limit' } | { state: 'merged'; references: readonly CreativeInputReference[] } {
  const first = incoming[0]
  if (first?.kind !== 'canvas_selection' || incoming.some(ref => ref.kind !== 'canvas_selection' ||
    !ref.id || ref.schemaVersion !== 1 || ref.projectId !== scope.projectId || ref.sessionId !== scope.sessionId ||
    ref.workItemId !== first.workItemId || ref.workflowId !== first.workflowId ||
    ref.sourceGraphRevision !== first.sourceGraphRevision)) return { state: 'invalid' }
  const references = [...existing]
  const retained = new Set(existing.filter(ref => ref.kind === 'canvas_selection').map(ref => ref.id))
  for (const ref of incoming) {
    if (retained.has(ref.id)) continue
    retained.add(ref.id)
    references.push(ref)
  }
  return references.length > 50 ? { state: 'limit' } : { state: 'merged', references }
}


export type CanvasSelectionIntent = Readonly<{
  nodeId: string
  target: CanvasSelectionTarget
  canContinue?: (confirmedNodeId: string) => boolean
  commitEditor?: () => Promise<void>
}>
export const CanvasAssistantSelectionContext = createContext<((intent: CanvasSelectionIntent) => Promise<boolean>) | undefined>(undefined)

const scalarBoundary = (text: string, offset: number): boolean =>
  offset === 0 || offset === text.length ||
  !(text.charCodeAt(offset - 1) >= 0xd800 && text.charCodeAt(offset - 1) <= 0xdbff &&
    text.charCodeAt(offset) >= 0xdc00 && text.charCodeAt(offset) <= 0xdfff)

/** Textarea offsets count normalized LF; the saved field and its hash do not. */
export function mapCanvasTextareaOffsets(text: string, rendered: string, start: number, end: number): readonly [number, number] | undefined {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start ||
    end > rendered.length || rendered !== text.replace(/\r\n?/gu, '\n')) return undefined
  let original = 0
  let normalized = 0
  let rawStart = 0
  while (normalized < end) {
    if (normalized === start) rawStart = original
    original += text[original] === '\r' && text[original + 1] === '\n' ? 2 : 1
    normalized++
  }
  return [rawStart, original]
}

export const createCanvasTextRange = async (
  text: string,
  start: number,
  end: number,
): Promise<Extract<CanvasSelectionTarget, {type:'text_range'}> | undefined> => {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length ||
    !scalarBoundary(text, start) || !scalarBoundary(text, end)) return undefined
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return {
    type: 'text_range',
    field: 'documentText',
    start,
    end,
    fieldHash: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''),
  }
}

export const selectionScopeKey = (scope: CanvasAssistantSelectionScope | undefined, workflowId: string): string =>
  JSON.stringify([scope?.projectId, scope?.sessionId, scope?.workItemId, workflowId])

export const resolveAcknowledgedSelectionNode = (
  workflow: WorkflowDocument,
  candidateNodeId: string,
  assignments: readonly CanvasNodeIdentityAssignment[],
) => {
  const id = assignments.find(assignment => assignment.draftNodeId === candidateNodeId)?.permanentNodeId ?? candidateNodeId
  return workflow.nodes.find(node => node.id === id)
}

export function assertCanvasSelectionRevision(
  reference: CreativeCanvasSelectionReference,
  scope: CanvasAssistantSelectionScope,
  workflow: WorkflowDocument,
): void {
  if (
    reference.projectId !== scope.projectId ||
    reference.sessionId !== scope.sessionId ||
    reference.workItemId !== scope.workItemId ||
    reference.workflowId !== workflow.id ||
    reference.sourceGraphRevision !== workflow.revision ||
    !workflow.nodes.some(node => node.id === reference.nodeId)
  ) throw new Error('canvas_selection_changed')
}
