import {
  type CanvasOperation,
  invertCanvasOperations,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import type { AnnotationSaveReceipt } from '../../../../../shared/ipc/videoAnnotation'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import { deriveCanvasOperations, sameCanvasValue } from '../application/canvasOperationDerivation'
import { mergeCanvasPublication } from './canvasTransferHistory'

export type CanvasAnnotationHistoryEvent = {
  receipt: AnnotationSaveReceipt
  beforeWorkflow: WorkflowDocument
  workflow: WorkflowDocument
}
export const isCanvasAnnotationHistoryEvent = (value: unknown): value is CanvasAnnotationHistoryEvent => {
  if (!value || typeof value !== 'object') return false
  const event = value as CanvasAnnotationHistoryEvent
  return (
    !!event.receipt?.operationId &&
    !!event.receipt.targetNodeId &&
    !!event.beforeWorkflow &&
    !!event.workflow &&
    event.beforeWorkflow.id === event.workflow.id &&
    event.beforeWorkflow.projectId === event.workflow.projectId &&
    event.receipt.targetRevision === event.workflow.revision &&
    Array.isArray(event.workflow.nodes) &&
    Array.isArray(event.workflow.edges)
  )
}
export function annotationInverse(present: WorkflowDocument, event: CanvasAnnotationHistoryEvent): CanvasOperation[] {
  if (
    !isCanvasAnnotationHistoryEvent(event) ||
    present.id !== event.workflow.id ||
    present.projectId !== event.workflow.projectId
  )
    throw Error('Annotation history owner mismatch.')
  const nodeId = event.receipt.targetNodeId!
  const current = present.nodes.find((node) => node.id === nodeId)
  const published = event.workflow.nodes.find((node) => node.id === nodeId)
  const old = event.beforeWorkflow.nodes.find((node) => node.id === nodeId)
  const unified =
    !!event.receipt.annotationPrompt ||
    (old?.type === 'video_generation' &&
      published?.type === 'video_generation' &&
      (!sameCanvasValue(old.data.prompt, published.data.prompt) ||
        !sameCanvasValue(old.data.annotationPrompt, published.data.annotationPrompt)))
  if (
    current?.type !== 'video_generation' ||
    published?.type !== 'video_generation' ||
    !sameCanvasValue(current.data.primarySource, published.data.primarySource) ||
    !sameCanvasValue(current.data.annotationDocument, published.data.annotationDocument) ||
    (unified &&
      (!sameCanvasValue(current.data.prompt, published.data.prompt) ||
        !sameCanvasValue(current.data.annotationPrompt, published.data.annotationPrompt)))
  )
    throw Error('The annotation target changed before history could be restored.')
  if (!old) {
    if (!sameCanvasValue(current, published)) throw Error('The new edit node changed before history could be restored.')
    return [{ type: 'remove_nodes', nodeIds: [nodeId] }]
  }
  if (old.type !== 'video_generation') throw Error('Annotation history node type changed.')
  const data = { ...current.data }
  delete data.annotationDocument
  if (unified) {
    delete data.prompt
    delete data.annotationPrompt
    if (old.data.prompt !== undefined) data.prompt = old.data.prompt
    if (old.data.annotationPrompt) data.annotationPrompt = structuredClone(old.data.annotationPrompt)
  }
  return [
    {
      type: 'replace_nodes',
      nodes: [
        {
          ...current,
          data: {
            ...data,
            ...(old.data.annotationDocument ? { annotationDocument: old.data.annotationDocument } : {}),
          },
        },
      ],
    },
  ]
}
export function integrateCanvasAnnotationHistory(
  history: WorkflowHistory,
  acknowledged: WorkflowDocument,
  event: CanvasAnnotationHistoryEvent,
): { history: WorkflowHistory; operationsToSave: readonly CanvasOperation[] } {
  const present =
    acknowledged.revision >= event.workflow.revision
      ? history.present
      : mergeCanvasPublication(acknowledged, history.present, event.workflow)
  const reverse = annotationInverse(present, event)
  const forward = invertCanvasOperations(present, reverse)
  const before = reduceCanvasOperations(present, reverse).workflow
  return {
    history: commitHistory({ ...history, present: before }, present, forward),
    operationsToSave:
      acknowledged.revision >= event.workflow.revision ? [] : deriveCanvasOperations(event.workflow, present),
  }
}
export function recoverCanvasAnnotationHistory(
  history: WorkflowHistory,
  events: readonly CanvasAnnotationHistoryEvent[],
) {
  let before = history.present
  const steps: { event: CanvasAnnotationHistoryEvent; after: WorkflowDocument; forward: readonly CanvasOperation[] }[] =
    []
  const conflicts: string[] = []
  for (const event of [...events].sort((a, b) => b.workflow.revision - a.workflow.revision)) {
    try {
      const reverse = annotationInverse(before, event)
      steps.unshift({ event, after: before, forward: invertCanvasOperations(before, reverse) })
      before = reduceCanvasOperations(before, reverse).workflow
    } catch {
      conflicts.push(event.receipt.operationId)
    }
  }
  let next = { ...history, present: before }
  for (const step of steps) next = commitHistory(next, step.after, step.forward)
  return { history: next, integrated: steps.map((step) => step.event.receipt.operationId), conflicts }
}
