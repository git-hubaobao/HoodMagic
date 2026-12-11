import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import type { CanvasCommandClient } from './CanvasCommandClient'

export type FlushCanvasWorkflow = () => Promise<WorkflowDocument>

export const performCanvasAuthoritativeWorkflowMutation = async <T>({
  currentWorkflow,
  flushWorkflow,
  mutate,
}: Readonly<{
  currentWorkflow: WorkflowDocument
  flushWorkflow?: FlushCanvasWorkflow
  mutate: (base: WorkflowDocument) => Promise<T>
}>): Promise<T> => {
  const base = flushWorkflow ? await flushWorkflow() : currentWorkflow
  if (base.id !== currentWorkflow.id) {
    throw new Error('Canvas workflow changed while preparing an authoritative mutation.')
  }
  return mutate(base)
}

export const synchronizeCanvasAuthoritativeWorkflow = (
  workflow: WorkflowDocument,
  autosave: Pick<WorkflowAutosaveQueue, 'acceptRemote'>,
  canvasCommandClient: Pick<CanvasCommandClient, 'reset'>,
): boolean => {
  const accepted = autosave.acceptRemote(workflow)
  if (accepted) canvasCommandClient.reset(workflow)
  return accepted
}

export const adoptCanvasAuthoritativeWorkflow = <THistory extends Readonly<{ present: WorkflowDocument }>>(
  nextWorkflow: WorkflowDocument,
  {
    read,
    reconcile,
    replace,
    synchronize,
  }: Readonly<{
    read: () => THistory
    reconcile: (history: THistory) => void
    replace: (history: THistory) => void
    synchronize?: (workflow: WorkflowDocument) => void
  }>,
): boolean => {
  const history = read()
  if (nextWorkflow.id !== history.present.id) return false
  synchronize?.(nextWorkflow)
  const nextHistory = { ...history, present: nextWorkflow }
  replace(nextHistory)
  reconcile(nextHistory)
  return true
}
