import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'

import type { WorkflowRuntimeIpcApi } from '../../../shared/ipc/workflowRuntime'
import { getVideoToolApi } from '../api'
import { WorkflowRuntimeController, type WorkflowRuntimeControllerDiagnostic } from './workflowRuntimeController'
import { createWorkflowRuntimeState, markWorkflowRuntimeError, type WorkflowRuntimeState } from './workflowRuntimeState'

export type UseWorkflowRuntimeOptions = Readonly<{
  api?: WorkflowRuntimeIpcApi
  enabled?: boolean
  onDiagnostic?: (diagnostic: WorkflowRuntimeControllerDiagnostic) => void
}>

export type WorkflowRuntimeHookValue = Readonly<{
  state: WorkflowRuntimeState
  reconnect: () => Promise<void>
}>

const runtimeApi = (): WorkflowRuntimeIpcApi | undefined => {
  const api = getVideoToolApi()
  return api &&
    typeof api.getWorkflowRuntimeSnapshot === 'function' &&
    typeof api.subscribeWorkflowEvents === 'function' &&
    typeof api.unsubscribeWorkflowEvents === 'function' &&
    typeof api.onWorkflowEventBatch === 'function'
    ? api
    : undefined
}

const noSubscription =
  (_listener: () => void): (() => void) =>
  () =>
    undefined

export const useWorkflowRuntime = (
  workflowId: string,
  options: UseWorkflowRuntimeOptions = {},
): WorkflowRuntimeHookValue => {
  const enabled = options.enabled ?? true
  const api = options.api ?? runtimeApi()
  const unavailable = useMemo(() => {
    const initial = createWorkflowRuntimeState(workflowId)
    return enabled && !api
      ? markWorkflowRuntimeError(initial, 'bridge_unavailable', 'Workflow runtime bridge is unavailable.')
      : initial
  }, [api, enabled, workflowId])
  const controller = useMemo(
    () =>
      enabled && api
        ? new WorkflowRuntimeController({
            workflowId,
            api,
            ...(options.onDiagnostic ? { onDiagnostic: options.onDiagnostic } : {}),
          })
        : undefined,
    [api, enabled, options.onDiagnostic, workflowId],
  )

  useEffect(() => {
    if (!controller) return
    void controller.start()
    return () => {
      void controller.stop()
    }
  }, [controller])

  const state = useSyncExternalStore(
    controller?.subscribe ?? noSubscription,
    controller?.getSnapshot ?? (() => unavailable),
    controller?.getSnapshot ?? (() => unavailable),
  )
  const reconnect = useCallback(
    () => (controller ? controller.reconnect() : Promise.reject(new Error('Workflow runtime bridge is unavailable.'))),
    [controller],
  )
  return useMemo(() => Object.freeze({ state, reconnect }), [reconnect, state])
}
