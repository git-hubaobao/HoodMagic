import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react'
import { createWorkflowNodeActionsStore, type WorkflowNodeActionsStore } from './workflowNodeActionsStore'
import type { WorkflowNodeActions } from './workflowNodeActionTypes'

export type { WorkflowNodeActions } from './workflowNodeActionTypes'

const WorkflowNodeActionsContext = createContext<WorkflowNodeActionsStore | undefined>(undefined)

const requireWorkflowNodeActionsStore = (store: WorkflowNodeActionsStore | undefined): WorkflowNodeActionsStore => {
  if (!store) throw new Error('Workflow nodes must render inside WorkflowNodeActionsProvider.')
  return store
}

export const WorkflowNodeActionsProvider = ({
  value,
  children,
}: {
  value: WorkflowNodeActions
  children: ReactNode
}): JSX.Element => {
  const storeRef = useRef<WorkflowNodeActionsStore | undefined>(undefined)
  storeRef.current ??= createWorkflowNodeActionsStore(value)
  const store = storeRef.current
  useLayoutEffect(() => store.update(value), [store, value])
  return <WorkflowNodeActionsContext.Provider value={store}>{children}</WorkflowNodeActionsContext.Provider>
}

export const useWorkflowNodeActions = (nodeId?: string): WorkflowNodeActions => {
  const store = requireWorkflowNodeActionsStore(useContext(WorkflowNodeActionsContext))
  const subscribe = useCallback((listener: () => void) => store.subscribe(nodeId, listener), [nodeId, store])
  const getSnapshot = useCallback(() => store.getSnapshot(nodeId), [nodeId, store])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export const isWorkflowNodeEditorVisible = (
  selected: boolean | undefined,
  actions: Pick<WorkflowNodeActions, 'selectionGestureActive' | 'selectedNodeCount'>,
): boolean => Boolean(selected) && !actions.selectionGestureActive && (actions.selectedNodeCount ?? 1) === 1
