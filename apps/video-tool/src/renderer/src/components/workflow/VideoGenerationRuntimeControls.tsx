import type { WorkflowNodeRun, WorkflowVideoGenerationNode, WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { ChevronLeft, ChevronRight, CircleAlert, Pin, RefreshCw, Square } from 'lucide-react'
import { type JSX, useRef, useState } from 'react'

import { getCopy } from '../../i18n'

type VideoRuntimeAction = 'cancel' | 'retry' | 'select'

type VideoGenerationRuntimeControlsProps = Readonly<{
  activeRun?: WorkflowVideoNodeRun | undefined
  language: 'en' | 'zh'
  mutationsDisabled: boolean
  nodeId: string
  onCancel?: ((runId: string) => void | Promise<void>) | undefined
  onRetry?: ((runId: string) => void | Promise<void>) | undefined
  onSelect?: ((nodeId: string, runId: string) => void | Promise<void>) | undefined
  retryDisabledReason?: string | undefined
  retryableRun?: WorkflowVideoNodeRun | undefined
  selectableRuns: readonly WorkflowVideoNodeRun[]
  selectedRunId?: string | undefined
  selection?: WorkflowVideoGenerationNode['data']['selection'] | undefined
}>

export const isSelectableVideoRun = (run: WorkflowNodeRun): run is WorkflowVideoNodeRun =>
  (run.mediaKind === 'video' || (run.mediaKind === undefined && 'request' in run)) &&
  run.status === 'succeeded' &&
  run.output?.availability === 'available' &&
  Boolean(run.output.localFileUrl ?? run.output.videoUrl)

export const isActiveVideoRun = (run: WorkflowNodeRun): run is WorkflowVideoNodeRun =>
  (run.mediaKind === 'video' || (run.mediaKind === undefined && 'request' in run)) &&
  !['cancelled', 'failed', 'expired', 'interrupted', 'succeeded'].includes(run.status)

export const isRetryableVideoRun = (run: WorkflowNodeRun): run is WorkflowVideoNodeRun =>
  (run.mediaKind === 'video' || (run.mediaKind === undefined && 'request' in run)) &&
  ['cancelled', 'failed', 'interrupted'].includes(run.status)

export const VideoGenerationRuntimeControls = ({
  activeRun,
  language,
  mutationsDisabled,
  nodeId,
  onCancel,
  onRetry,
  onSelect,
  retryDisabledReason,
  retryableRun,
  selectableRuns,
  selectedRunId,
  selection,
}: VideoGenerationRuntimeControlsProps): JSX.Element | null => {
  const copy = getCopy(language)
  const pendingRef = useRef(false)
  const [pendingAction, setPendingAction] = useState<VideoRuntimeAction>()
  const selectedRunIndex = selectableRuns.findIndex((run) => run.id === selectedRunId)
  const perform = async (action: VideoRuntimeAction, callback: (() => void | Promise<void>) | undefined) => {
    if (!callback || pendingRef.current) return
    pendingRef.current = true
    setPendingAction(action)
    try {
      await callback()
    } finally {
      pendingRef.current = false
      setPendingAction(undefined)
    }
  }
  const selectAdjacent = (offset: -1 | 1): void => {
    if (!onSelect || selectableRuns.length < 2) return
    const currentIndex = selectedRunIndex >= 0 ? selectedRunIndex : 0
    const nextRun = selectableRuns[(currentIndex + offset + selectableRuns.length) % selectableRuns.length]
    if (nextRun) void perform('select', () => onSelect(nodeId, nextRun.id))
  }
  const disabled = mutationsDisabled || pendingAction !== undefined
  const showVersionControls = selectableRuns.length > 1
  if (!showVersionControls && !selection && !activeRun && !retryableRun) return null

  return (
    <div className="nodrag workflow-node-parameter-row" role="toolbar">
      {showVersionControls ? (
        <>
          <button
            aria-busy={pendingAction === 'select' ? 'true' : undefined}
            aria-label={copy.inspector.selectVersion}
            disabled={disabled || !onSelect}
            onClick={() => selectAdjacent(-1)}
            type="button"
          >
            <ChevronLeft aria-hidden="true" size={13} />
          </button>
          <span>{`${Math.max(0, selectedRunIndex) + 1}/${selectableRuns.length}`}</span>
          <button
            aria-busy={pendingAction === 'select' ? 'true' : undefined}
            aria-label={copy.inspector.selectVersion}
            disabled={disabled || !onSelect}
            onClick={() => selectAdjacent(1)}
            type="button"
          >
            <ChevronRight aria-hidden="true" size={13} />
          </button>
        </>
      ) : null}
      {selection?.policy === 'pinned' ? (
        <output aria-label={copy.inspector.selectionPinned}>
          <Pin aria-hidden="true" size={13} />
        </output>
      ) : null}
      {selection?.hasNewerVersion ? (
        <output aria-label={copy.inspector.selectionNewerVersion}>
          <CircleAlert aria-hidden="true" size={13} />
        </output>
      ) : null}
      {activeRun ? (
        <button
          aria-busy={pendingAction === 'cancel' ? 'true' : undefined}
          aria-label={copy.common.cancel}
          disabled={disabled || !onCancel}
          onClick={() => void perform('cancel', onCancel ? () => onCancel(activeRun.id) : undefined)}
          type="button"
        >
          <Square aria-hidden="true" size={12} />
        </button>
      ) : retryableRun ? (
        <button
          aria-busy={pendingAction === 'retry' ? 'true' : undefined}
          aria-label={copy.common.retry}
          disabled={disabled || Boolean(retryDisabledReason) || !onRetry}
          onClick={() => void perform('retry', onRetry ? () => onRetry(retryableRun.id) : undefined)}
          title={retryDisabledReason}
          type="button"
        >
          <RefreshCw aria-hidden="true" size={13} />
        </button>
      ) : null}
    </div>
  )
}
