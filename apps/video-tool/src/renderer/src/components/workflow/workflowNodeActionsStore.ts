import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { WorkflowNodeActions } from './workflowNodeActionTypes'

type Listener = () => void

const GLOBAL_SUBSCRIPTION = ''

const OPTIONAL_ACTION_KEYS = [
  'onBindAsset',
  'onBindAudioVideoReference',
  'onDetachAsset',
  'onOpenAssetPicker',
  'onOpenContextPicker',
  'onUploadAssetFiles',
  'onUploadContextFiles',
  'onSaveNodeOutput',
  'onUpdateVideo',
  'onUpdateImage',
  'onUpdateText',
  'onOpenTextInputSettings',
  'onRenameNode',
  'onOpenGenerationVersions',
  'onArtifactPreviewError',
  'onOpenImageMaskEditor',
  'onCancelImageMaskEditor',
  'onSubmitImageMaskEdit',
  'onCancelTextGeneration',
  'onRetryTextGeneration',
  'onCopyTextGeneration',
  'onCancelImageGeneration',
  'onRetryImageGeneration',
  'onPinImageArtifact',
  'onResumeImageAutoSelection',
  'onCancelVideoRun',
  'onRetryVideoRun',
  'onSelectVideoRun',
  'getVideoRetryDisabledReason',
] as const

type ProjectionIndex = Readonly<{
  workflow: WorkflowDocument
  nodesById: ReadonlyMap<string, WorkflowDocument['nodes'][number]>
  incomingEdgesByTarget: ReadonlyMap<string, readonly WorkflowDocument['edges'][number][]>
  projectionIdsByNode: ReadonlyMap<string, ReadonlySet<string>>
  subscribersByProjectionId: ReadonlyMap<string, ReadonlySet<string>>
}>

const sameArray = <T>(
  left: readonly T[] | undefined,
  right: readonly T[] | undefined,
  itemEqual: (leftItem: T, rightItem: T) => boolean = Object.is,
): boolean =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    left.length === right.length &&
    left.every((item, index) => itemEqual(item, right[index] as T)))

const shallowRecordEqual = <T>(left: T, right: T): boolean => {
  if (Object.is(left, right)) return true
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false
  const leftRecord = left as Readonly<Record<string, unknown>>
  const rightRecord = right as Readonly<Record<string, unknown>>
  const keys = Object.keys(leftRecord)
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every((key) => Object.hasOwn(rightRecord, key) && leftRecord[key] === rightRecord[key])
  )
}

const selectedMap = <T>(
  source: ReadonlyMap<string, T> | undefined,
  nodeIds: ReadonlySet<string>,
  previous: ReadonlyMap<string, T> | undefined,
  valueEqual: (left: T, right: T) => boolean = Object.is,
): ReadonlyMap<string, T> | undefined => {
  if (!source) return undefined
  const next = new Map<string, T>()
  for (const nodeId of nodeIds) {
    const value = source.get(nodeId)
    if (value !== undefined || source.has(nodeId)) next.set(nodeId, value as T)
  }
  if (
    previous?.size === next.size &&
    [...next].every(([nodeId, value]) => previous.has(nodeId) && valueEqual(previous.get(nodeId) as T, value))
  ) {
    return previous
  }
  return next
}

const selectedSet = (
  source: ReadonlySet<string> | undefined,
  nodeId: string,
  previous: ReadonlySet<string> | undefined,
): ReadonlySet<string> | undefined => {
  if (!source) return undefined
  const selected = source.has(nodeId)
  if (previous?.has(nodeId) === selected) return previous
  return selected ? new Set([nodeId]) : new Set()
}

const buildProjectionIndex = (workflow: WorkflowDocument): ProjectionIndex => {
  const nodesById = new Map(workflow.nodes.map((node) => [node.id, node]))
  const incomingEdgesByTarget = new Map<string, WorkflowDocument['edges'][number][]>()
  for (const edge of workflow.edges) {
    const incoming = incomingEdgesByTarget.get(edge.targetNodeId) ?? []
    incoming.push(edge)
    incomingEdgesByTarget.set(edge.targetNodeId, incoming)
  }

  const projectionIdsByNode = new Map<string, ReadonlySet<string>>()
  const subscribersByProjectionId = new Map<string, Set<string>>()
  const indexedNodeIds = new Set([...nodesById.keys(), ...incomingEdgesByTarget.keys()])
  for (const nodeId of indexedNodeIds) {
    const projectionIds = new Set([nodeId])
    for (const edge of incomingEdgesByTarget.get(nodeId) ?? []) projectionIds.add(edge.sourceNodeId)
    // Direct fixed-result inputs need their owner's artifact view as well as
    // the result card itself. Keep this bounded to the card's explicit owner.
    for (const inputId of [...projectionIds]) {
      const input = nodesById.get(inputId)
      if (input?.type === 'video_generation' && input.data.primarySourceNodeId) projectionIds.add(input.data.primarySourceNodeId)
      if ((input?.type === 'image_result' || input?.type === 'audio_result') && 'binding' in input.data) {
        projectionIds.add(input.data.binding.sourceNodeId)
      }
    }
    projectionIdsByNode.set(nodeId, projectionIds)
    for (const projectionId of projectionIds) {
      const subscribers = subscribersByProjectionId.get(projectionId) ?? new Set<string>()
      subscribers.add(nodeId)
      subscribersByProjectionId.set(projectionId, subscribers)
    }
  }

  return { workflow, nodesById, incomingEdgesByTarget, projectionIdsByNode, subscribersByProjectionId }
}

const projectionIdsFor = (index: ProjectionIndex, nodeId: string): ReadonlySet<string> =>
  index.projectionIdsByNode.get(nodeId) ?? new Set([nodeId])

const selectedWorkflow = (
  index: ProjectionIndex,
  nodeId: string,
  projectionIds: ReadonlySet<string>,
  previous: WorkflowDocument | undefined,
): WorkflowDocument => {
  const nodes = [...projectionIds].flatMap((id) => {
    const node = index.nodesById.get(id)
    return node ? [node] : []
  })
  const edges = [...(index.incomingEdgesByTarget.get(nodeId) ?? [])]
  const selectedNodes = sameArray(nodes, previous?.nodes) ? (previous?.nodes ?? nodes) : nodes
  const selectedEdges = sameArray(edges, previous?.edges) ? (previous?.edges ?? edges) : edges
  const source = index.workflow
  if (
    previous &&
    previous.id === source.id &&
    previous.projectId === source.projectId &&
    previous.name === source.name &&
    previous.version === source.version &&
    previous.createdAt === source.createdAt &&
    previous.nodes === selectedNodes &&
    previous.edges === selectedEdges
  ) {
    return previous
  }
  // Revision, viewport and command-journal changes are document concerns, not node render inputs.
  return Object.freeze({ ...source, nodes: selectedNodes, edges: selectedEdges })
}

const shallowEqual = (left: WorkflowNodeActions, right: WorkflowNodeActions): boolean => shallowRecordEqual(left, right)

const assignOptionalArray = <T>(
  projected: Record<string, unknown>,
  key: string,
  source: readonly T[] | undefined,
  previous: readonly T[] | undefined,
  itemEqual: (left: T, right: T) => boolean,
): void => {
  if (!source) {
    delete projected[key]
    return
  }
  projected[key] = sameArray(source, previous, itemEqual) ? previous : source
}

const projectNodeActions = (
  source: WorkflowNodeActions,
  index: ProjectionIndex,
  stableActions: Readonly<Record<string, unknown>>,
  nodeId: string,
  previous?: WorkflowNodeActions,
): WorkflowNodeActions => {
  const projectionIds = projectionIdsFor(index, nodeId)
  const projected = {
    ...source,
    ...stableActions,
    workflow: selectedWorkflow(index, nodeId, projectionIds, previous?.workflow),
    runsByNodeId:
      selectedMap(source.runsByNodeId, projectionIds, previous?.runsByNodeId, (left, right) =>
        sameArray(left, right),
      ) ?? new Map(),
    runningNodeIds: selectedSet(source.runningNodeIds, nodeId, previous?.runningNodeIds) ?? new Set(),
    modifiedNodeIds: selectedSet(source.modifiedNodeIds, nodeId, previous?.modifiedNodeIds) ?? new Set(),
  } as unknown as Record<string, unknown>

  const textViews = selectedMap(source.textGenerationViews, projectionIds, previous?.textGenerationViews)
  if (textViews) projected.textGenerationViews = textViews
  else delete projected.textGenerationViews

  const imageViews = selectedMap(source.imageGenerationViews, projectionIds, previous?.imageGenerationViews)
  if (imageViews) projected.imageGenerationViews = imageViews
  else delete projected.imageGenerationViews

  const videoViews = selectedMap(source.videoGenerationViews, projectionIds, previous?.videoGenerationViews)
  if (videoViews) projected.videoGenerationViews = videoViews
  else delete projected.videoGenerationViews

  const uploading = selectedSet(source.uploadingAssetNodeIds, nodeId, previous?.uploadingAssetNodeIds)
  if (uploading) projected.uploadingAssetNodeIds = uploading
  else delete projected.uploadingAssetNodeIds

  const detaching = selectedSet(source.detachingAssetNodeIds, nodeId, previous?.detachingAssetNodeIds)
  if (detaching) projected.detachingAssetNodeIds = detaching
  else delete projected.detachingAssetNodeIds

  const saving = selectedSet(source.savingOutputNodeIds, nodeId, previous?.savingOutputNodeIds)
  if (saving) projected.savingOutputNodeIds = saving
  else delete projected.savingOutputNodeIds

  assignOptionalArray(projected, 'imageArtifacts', source.imageArtifacts, previous?.imageArtifacts, shallowRecordEqual)
  assignOptionalArray(
    projected,
    'providerOptions',
    source.providerOptions,
    previous?.providerOptions,
    shallowRecordEqual,
  )
  assignOptionalArray(
    projected,
    'textModelOptions',
    source.textModelOptions,
    previous?.textModelOptions,
    shallowRecordEqual,
  )
  assignOptionalArray(
    projected,
    'imageModelOptions',
    source.imageModelOptions,
    previous?.imageModelOptions,
    shallowRecordEqual,
  )
  assignOptionalArray(
    projected,
    'videoModelOptions',
    source.videoModelOptions,
    previous?.videoModelOptions,
    shallowRecordEqual,
  )

  if (source.editingImageNodeId === nodeId) projected.editingImageNodeId = nodeId
  else delete projected.editingImageNodeId
  for (const key of OPTIONAL_ACTION_KEYS) {
    if (!source[key]) delete projected[key]
  }

  const next = Object.freeze(projected) as unknown as WorkflowNodeActions
  return previous && shallowEqual(previous, next) ? previous : next
}

const addChangedMapKeys = <T>(
  changed: Set<string>,
  previous: ReadonlyMap<string, T> | undefined,
  next: ReadonlyMap<string, T> | undefined,
  valueEqual: (left: T, right: T) => boolean = Object.is,
): void => {
  if (!previous && !next) return
  for (const [key, value] of previous ?? []) {
    if (!next?.has(key) || !valueEqual(value, next.get(key) as T)) changed.add(key)
  }
  for (const [key] of next ?? []) {
    if (!previous?.has(key)) changed.add(key)
  }
}

const addChangedSetKeys = (
  changed: Set<string>,
  previous: ReadonlySet<string> | undefined,
  next: ReadonlySet<string> | undefined,
): void => {
  for (const key of previous ?? []) {
    if (!next?.has(key)) changed.add(key)
  }
  for (const key of next ?? []) {
    if (!previous?.has(key)) changed.add(key)
  }
}

const globalProjectionChanged = (previous: WorkflowNodeActions, next: WorkflowNodeActions): boolean =>
  previous.language !== next.language ||
  previous.mutationsDisabled !== next.mutationsDisabled ||
  previous.selectionGestureActive !== next.selectionGestureActive ||
  previous.selectedNodeCount !== next.selectedNodeCount ||
  !sameArray(previous.imageArtifacts, next.imageArtifacts, shallowRecordEqual) ||
  !sameArray(previous.providerOptions, next.providerOptions, shallowRecordEqual) ||
  !sameArray(previous.textModelOptions, next.textModelOptions, shallowRecordEqual) ||
  !sameArray(previous.imageModelOptions, next.imageModelOptions, shallowRecordEqual) ||
  !sameArray(previous.videoModelOptions, next.videoModelOptions, shallowRecordEqual) ||
  OPTIONAL_ACTION_KEYS.some((key) => Boolean(previous[key]) !== Boolean(next[key]))

export type WorkflowNodeActionsStore = Readonly<{
  update(next: WorkflowNodeActions): void
  subscribe(nodeId: string | undefined, listener: Listener): () => void
  getSnapshot(nodeId?: string): WorkflowNodeActions
}>

export const createWorkflowNodeActionsStore = (initial: WorkflowNodeActions): WorkflowNodeActionsStore => {
  let current = initial
  let index = buildProjectionIndex(initial.workflow)
  const snapshots = new Map<string, WorkflowNodeActions>()
  // Each card has multiple useSyncExternalStore consumers. A render, subscribe
  // and consistency check must all read the same projection without rebuilding
  // its maps, callbacks and workflow slice until the provider publishes again.
  const projected = new Set<string>()
  const listeners = new Map<string, Set<Listener>>()
  const stableActions = Object.freeze({
    getMentionCandidates: (...args: Parameters<WorkflowNodeActions['getMentionCandidates']>) =>
      current.getMentionCandidates(...args),
    hasMentionConsumers: (...args: Parameters<WorkflowNodeActions['hasMentionConsumers']>) =>
      current.hasMentionConsumers(...args),
    onPromptChange: (...args: Parameters<WorkflowNodeActions['onPromptChange']>) => current.onPromptChange(...args),
    onPromptMentionSelect: (...args: Parameters<WorkflowNodeActions['onPromptMentionSelect']>) =>
      current.onPromptMentionSelect(...args),
    onRunNode: (...args: Parameters<WorkflowNodeActions['onRunNode']>) => current.onRunNode(...args),
    getRunDisabledReason: (...args: Parameters<WorkflowNodeActions['getRunDisabledReason']>) =>
      current.getRunDisabledReason(...args),
    onBindAsset: (...args: Parameters<NonNullable<WorkflowNodeActions['onBindAsset']>>) =>
      current.onBindAsset?.(...args),
    onBindAudioVideoReference: (
      ...args: Parameters<NonNullable<WorkflowNodeActions['onBindAudioVideoReference']>>
    ) => current.onBindAudioVideoReference?.(...args) ?? Promise.resolve(false),
    onDetachAsset: (...args: Parameters<NonNullable<WorkflowNodeActions['onDetachAsset']>>) =>
      current.onDetachAsset?.(...args),
    onOpenAssetPicker: (...args: Parameters<NonNullable<WorkflowNodeActions['onOpenAssetPicker']>>) =>
      current.onOpenAssetPicker?.(...args),
    onOpenContextPicker: (...args: Parameters<NonNullable<WorkflowNodeActions['onOpenContextPicker']>>) =>
      current.onOpenContextPicker?.(...args),
    onUploadAssetFiles: (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadAssetFiles']>>) =>
      current.onUploadAssetFiles?.(...args),
    onUploadContextFiles: (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadContextFiles']>>) =>
      current.onUploadContextFiles?.(...args),
    onSaveNodeOutput: (...args: Parameters<NonNullable<WorkflowNodeActions['onSaveNodeOutput']>>) =>
      current.onSaveNodeOutput?.(...args),
    onUpdateVideo: (...args: Parameters<NonNullable<WorkflowNodeActions['onUpdateVideo']>>) =>
      current.onUpdateVideo?.(...args),
    onUpdateImage: (...args: Parameters<NonNullable<WorkflowNodeActions['onUpdateImage']>>) =>
      current.onUpdateImage?.(...args),
    onUpdateText: (...args: Parameters<NonNullable<WorkflowNodeActions['onUpdateText']>>) =>
      current.onUpdateText?.(...args),
    onOpenGenerationVersions: (...args: Parameters<NonNullable<WorkflowNodeActions['onOpenGenerationVersions']>>) =>
      current.onOpenGenerationVersions?.(...args),
    onArtifactPreviewError: (...args: Parameters<NonNullable<WorkflowNodeActions['onArtifactPreviewError']>>) =>
      current.onArtifactPreviewError?.(...args),
    onOpenImageMaskEditor: (...args: Parameters<NonNullable<WorkflowNodeActions['onOpenImageMaskEditor']>>) =>
      current.onOpenImageMaskEditor?.(...args),
    onCancelImageMaskEditor: (...args: Parameters<NonNullable<WorkflowNodeActions['onCancelImageMaskEditor']>>) =>
      current.onCancelImageMaskEditor?.(...args),
    onSubmitImageMaskEdit: (...args: Parameters<NonNullable<WorkflowNodeActions['onSubmitImageMaskEdit']>>) =>
      current.onSubmitImageMaskEdit?.(...args) ?? Promise.resolve(),
    onCancelTextGeneration: (...args: Parameters<NonNullable<WorkflowNodeActions['onCancelTextGeneration']>>) =>
      current.onCancelTextGeneration?.(...args),
    onRetryTextGeneration: (...args: Parameters<NonNullable<WorkflowNodeActions['onRetryTextGeneration']>>) =>
      current.onRetryTextGeneration?.(...args),
    onCopyTextGeneration: (...args: Parameters<NonNullable<WorkflowNodeActions['onCopyTextGeneration']>>) =>
      current.onCopyTextGeneration?.(...args),
    onCancelImageGeneration: (...args: Parameters<NonNullable<WorkflowNodeActions['onCancelImageGeneration']>>) =>
      current.onCancelImageGeneration?.(...args),
    onRetryImageGeneration: (...args: Parameters<NonNullable<WorkflowNodeActions['onRetryImageGeneration']>>) =>
      current.onRetryImageGeneration?.(...args),
    onPinImageArtifact: (...args: Parameters<NonNullable<WorkflowNodeActions['onPinImageArtifact']>>) =>
      current.onPinImageArtifact?.(...args),
    onResumeImageAutoSelection: (...args: Parameters<NonNullable<WorkflowNodeActions['onResumeImageAutoSelection']>>) =>
      current.onResumeImageAutoSelection?.(...args),
    onCancelVideoRun: (...args: Parameters<NonNullable<WorkflowNodeActions['onCancelVideoRun']>>) =>
      current.onCancelVideoRun?.(...args),
    onRetryVideoRun: (...args: Parameters<NonNullable<WorkflowNodeActions['onRetryVideoRun']>>) =>
      current.onRetryVideoRun?.(...args),
    onSelectVideoRun: (...args: Parameters<NonNullable<WorkflowNodeActions['onSelectVideoRun']>>) =>
      current.onSelectVideoRun?.(...args),
    getVideoRetryDisabledReason: (
      ...args: Parameters<NonNullable<WorkflowNodeActions['getVideoRetryDisabledReason']>>
    ) => current.getVideoRetryDisabledReason?.(...args),
  })

  const getSnapshot = (nodeId?: string): WorkflowNodeActions => {
    if (!nodeId) return current
    const previous = snapshots.get(nodeId)
    if (previous && projected.has(nodeId)) return previous
    const next = projectNodeActions(current, index, stableActions, nodeId, previous)
    projected.add(nodeId)
    snapshots.set(nodeId, next)
    return next
  }

  const refreshSubscribers = (nodeIds: ReadonlySet<string>): Set<Listener> => {
    const changedListeners = new Set<Listener>()
    for (const nodeId of nodeIds) {
      const subscriptions = listeners.get(nodeId)
      if (!subscriptions) continue
      const before = snapshots.get(nodeId)
      const after = getSnapshot(nodeId)
      if (before !== after) {
        for (const listener of subscriptions) changedListeners.add(listener)
      }
    }
    return changedListeners
  }

  return Object.freeze({
    update: (next) => {
      if (next === current) return
      const previous = current
      const workflowChanged = previous.workflow !== next.workflow
      current = next
      projected.clear()
      if (workflowChanged) index = buildProjectionIndex(next.workflow)

      const globalListeners = listeners.get(GLOBAL_SUBSCRIPTION)
      const refreshAll = workflowChanged || globalProjectionChanged(previous, next)
      const subscriberIds = new Set<string>()
      if (refreshAll) {
        for (const key of listeners.keys()) {
          if (key !== GLOBAL_SUBSCRIPTION) subscriberIds.add(key)
        }
      } else {
        const changedProjectionIds = new Set<string>()
        addChangedMapKeys(changedProjectionIds, previous.runsByNodeId, next.runsByNodeId, (left, right) =>
          sameArray(left, right),
        )
        addChangedMapKeys(changedProjectionIds, previous.textGenerationViews, next.textGenerationViews)
        addChangedMapKeys(changedProjectionIds, previous.imageGenerationViews, next.imageGenerationViews)
        addChangedMapKeys(changedProjectionIds, previous.videoGenerationViews, next.videoGenerationViews)
        addChangedSetKeys(changedProjectionIds, previous.runningNodeIds, next.runningNodeIds)
        addChangedSetKeys(changedProjectionIds, previous.modifiedNodeIds, next.modifiedNodeIds)
        addChangedSetKeys(changedProjectionIds, previous.uploadingAssetNodeIds, next.uploadingAssetNodeIds)
        addChangedSetKeys(changedProjectionIds, previous.detachingAssetNodeIds, next.detachingAssetNodeIds)
        addChangedSetKeys(changedProjectionIds, previous.savingOutputNodeIds, next.savingOutputNodeIds)
        if (previous.editingImageNodeId) changedProjectionIds.add(previous.editingImageNodeId)
        if (next.editingImageNodeId) changedProjectionIds.add(next.editingImageNodeId)
        for (const changedNodeId of changedProjectionIds) {
          for (const subscriberId of index.subscribersByProjectionId.get(changedNodeId) ?? [changedNodeId]) {
            subscriberIds.add(subscriberId)
          }
        }
      }

      const changedListeners = refreshSubscribers(subscriberIds)
      for (const listener of globalListeners ?? []) changedListeners.add(listener)
      for (const listener of changedListeners) listener()
    },
    subscribe: (nodeId, listener) => {
      const key = nodeId ?? GLOBAL_SUBSCRIPTION
      const subscriptions = listeners.get(key) ?? new Set<Listener>()
      subscriptions.add(listener)
      listeners.set(key, subscriptions)
      return () => {
        subscriptions.delete(listener)
        if (subscriptions.size === 0) listeners.delete(key)
      }
    },
    getSnapshot,
  })
}
