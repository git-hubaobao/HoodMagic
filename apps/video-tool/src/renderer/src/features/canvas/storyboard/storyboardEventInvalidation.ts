import type { WorkflowDocument, WorkflowStoryboardOverrides } from '@hoodmagic/video-core'
import type { StoryboardChangedEvent } from '../../../../../shared/workbench/storyboardContracts'

/** Each subscription owns its cursor. A gap refreshes this book, never another book. */
export function createStoryboardEventSequence() {
  const sequences = new Map<string, number>()
  return (event: StoryboardChangedEvent): StoryboardChangedEvent | undefined => {
    if (!Number.isSafeInteger(event.sequence)) return event
    const previous = sequences.get(event.bookId)
    if (previous !== undefined && event.sequence <= previous) return undefined
    sequences.set(event.bookId, event.sequence)
    if (previous !== undefined && event.sequence !== previous + 1) {
      const { defaultChanges: _defaults, affectedCanvasTargets: _targets, ...safe } = event
      return { ...safe, changedRowIds: [], effectiveInputsMayHaveChanged: true }
    }
    return event
  }
}

export const storyboardEventAffectsRow = (
  event: StoryboardChangedEvent,
  bookId: string,
  rowId: string,
  overrides?: WorkflowStoryboardOverrides,
): boolean => {
  if (
    event.bookId !== bookId ||
    event.effectiveInputsMayHaveChanged === false ||
    (!event.structureChanged && event.changedRowIds?.length && !event.changedRowIds.includes(rowId))
  )
    return false
  const changes = event.defaultChanges
  if (!changes) return true
  if (changes.globalContextChanged && overrides?.prompt?.mode !== 'replace') return true
  return changes.configurationKeys.some(
    (key) => !Object.hasOwn(overrides?.configuration ?? {}, key) && !overrides?.disabledParameters?.includes(key),
  )
}

export const storyboardEventIncludesTarget = (
  event: StoryboardChangedEvent,
  workflowId: string,
  nodeId: string,
): boolean =>
  event.affectedCanvasTargets === undefined ||
  event.affectedCanvasTargets.some((target) => target.workflowId === workflowId && target.nodeId === nodeId)

export function affectedStoryboardTargetIds(
  workflow: WorkflowDocument,
  event: StoryboardChangedEvent,
): readonly string[] {
  return [
    ...new Set(
      workflow.edges.flatMap((edge) => {
        if (
          edge.binding?.mode !== 'storyboard_row' ||
          !storyboardEventIncludesTarget(event, workflow.id, edge.targetNodeId)
        )
          return []
        const target = workflow.nodes.find((node) => node.id === edge.targetNodeId)
        return storyboardEventAffectsRow(
          event,
          edge.binding.bookId,
          edge.binding.rowId,
          target?.type === 'video_generation' ? target.data.storyboardInput?.overrides : undefined,
        )
          ? [edge.targetNodeId]
          : []
      }),
    ),
  ]
}
