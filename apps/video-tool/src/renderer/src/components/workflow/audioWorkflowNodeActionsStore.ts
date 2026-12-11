import type { AudioGenerationNodeViewDto } from '../../../../shared/video'
import type { AudioWorkflowNodeActions } from './audioWorkflowNodeActionsStoreTypes'

type Listener = () => void

const selectedViews = (
  source: ReadonlyMap<string, AudioGenerationNodeViewDto>,
  nodeId: string,
  previous?: ReadonlyMap<string, AudioGenerationNodeViewDto>,
): ReadonlyMap<string, AudioGenerationNodeViewDto> => {
  const value = source.get(nodeId)
  const selected =
    value === undefined && !source.has(nodeId) ? new Map() : new Map([[nodeId, value as AudioGenerationNodeViewDto]])
  if (
    previous?.size === selected.size &&
    [...selected].every(([key, view]) => previous.has(key) && previous.get(key) === view)
  ) {
    return previous
  }
  return selected as ReadonlyMap<string, AudioGenerationNodeViewDto>
}

export type AudioWorkflowNodeActionsStore = Readonly<{
  update(next: AudioWorkflowNodeActions): void
  subscribe(nodeId: string, listener: Listener): () => void
  getSnapshot(nodeId: string): AudioWorkflowNodeActions
}>

export const createAudioWorkflowNodeActionsStore = (
  initial: AudioWorkflowNodeActions,
): AudioWorkflowNodeActionsStore => {
  let current = initial
  const snapshots = new Map<string, AudioWorkflowNodeActions>()
  const listeners = new Map<string, Set<Listener>>()
  const stableActions = Object.freeze({
    onUpdate: (...args: Parameters<AudioWorkflowNodeActions['onUpdate']>) => current.onUpdate(...args),
    onCancel: (...args: Parameters<AudioWorkflowNodeActions['onCancel']>) => current.onCancel(...args),
    onRecover: (nodeId: string) => current.onRecover?.(nodeId),
    onRetry: (...args: Parameters<AudioWorkflowNodeActions['onRetry']>) => current.onRetry(...args),
  })

  const getSnapshot = (nodeId: string): AudioWorkflowNodeActions => {
    const previous = snapshots.get(nodeId)
    const views = selectedViews(current.views, nodeId, previous?.views)
    if (
      previous &&
      previous.views === views &&
      previous.enabled === current.enabled &&
      previous.availabilityReason === current.availabilityReason &&
      previous.modelOptions === current.modelOptions
    ) {
      return previous
    }
    const next = Object.freeze({
      views,
      enabled: current.enabled,
      ...(current.availabilityReason ? { availabilityReason: current.availabilityReason } : {}),
      modelOptions: current.modelOptions,
      ...stableActions,
    })
    snapshots.set(nodeId, next)
    return next
  }

  return Object.freeze({
    update: (next) => {
      if (next === current) return
      current = next
      const changedListeners = new Set<Listener>()
      for (const [nodeId, subscriptions] of listeners) {
        const before = snapshots.get(nodeId)
        const after = getSnapshot(nodeId)
        if (before !== after) {
          for (const listener of subscriptions) changedListeners.add(listener)
        }
      }
      for (const listener of changedListeners) listener()
    },
    subscribe: (nodeId, listener) => {
      const subscriptions = listeners.get(nodeId) ?? new Set<Listener>()
      subscriptions.add(listener)
      listeners.set(nodeId, subscriptions)
      return () => {
        subscriptions.delete(listener)
        if (subscriptions.size === 0) listeners.delete(nodeId)
      }
    },
    getSnapshot,
  })
}
