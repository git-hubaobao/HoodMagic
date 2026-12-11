import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { useMemo } from 'react'

import type { NodeRunActions, WorkflowNodeActions } from '../../../components/workflow/WorkflowNodeComponents'

type VideoNodeCardActions = Pick<
  WorkflowNodeActions,
  'getVideoRetryDisabledReason' | 'onCancelVideoRun' | 'onRetryVideoRun' | 'onSelectVideoRun'
>

type UseCanvasVideoNodeCardActionsOptions = Readonly<{
  getRetryDisabledReason: (run: WorkflowNodeRun) => string | undefined
  nodeRunActions: NodeRunActions
  onError: (message: string) => void
}>

export const useCanvasVideoNodeCardActions = ({
  getRetryDisabledReason,
  nodeRunActions,
  onError,
}: UseCanvasVideoNodeCardActionsOptions): VideoNodeCardActions =>
  useMemo(() => {
    const report = async (action: () => ReturnType<NodeRunActions['cancel']>): Promise<void> => {
      const result = await action()
      // Concrete run operations already report provider, persistence, and
      // revision failures. Only the local stale-run lookup has no other
      // visible error channel.
      if (!result.ok && result.error.code === 'run_not_found') onError(result.error.message)
    }
    return {
      getVideoRetryDisabledReason: getRetryDisabledReason,
      onCancelVideoRun: (runId) => report(() => nodeRunActions.cancel(runId)),
      onRetryVideoRun: (runId) => report(() => nodeRunActions.retry(runId)),
      onSelectVideoRun: (nodeId, runId) => report(() => nodeRunActions.selectOutput({ nodeId, runId })),
    }
  }, [getRetryDisabledReason, nodeRunActions, onError])
