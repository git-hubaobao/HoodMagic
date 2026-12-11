import { AssociatedAudioVideoPanel } from '../generation/AssociatedAudioVideoPanel'
import { WorkflowNodeName } from './WorkflowNodeName'
import type { WorkflowAudioGenerationNode, WorkflowAudioResultNode } from '@hoodmagic/video-core'
import { useImportedGenerationResult } from '../../features/projects/ImportedCanvasResultsContext'
import { ImportedHistoryControl } from '../../features/projects/ImportedResultControls'
import type { Node, NodeProps } from '@xyflow/react'
import { Volume2 } from 'lucide-react'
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
import { canvasNodeDisplayLabel, formatDate, formatMessage, getCopy } from '../../i18n'
import { audioErrorMessage } from '../../i18n/audioErrors'
import {
  type AudioWorkflowNodeActionsStore,
  createAudioWorkflowNodeActionsStore,
} from './audioWorkflowNodeActionsStore'
import type { AudioWorkflowNodeActions } from './audioWorkflowNodeActionsStoreTypes'
import { CanvasNodeStateList } from './CanvasNodeStateBadge'
import { ArtifactPreview, resolveCanvasMediaNodePresentation, useBatchedNodeInternals } from './nodeParts'
import { WorkflowNodeKeyboardActivator } from './WorkflowNodeKeyboardActivator'
import { GenerationVersionControl } from './WorkflowNodeMediaPresentation'
import {
  UnifiedNodeHandles,
  UnifiedNodePreview,
  useWorkflowNodeActions,
  type WorkflowNodeActions,
  WorkflowNodeActionsProvider,
  WorkflowNodeGenerationStatus,
} from './WorkflowNodes'

type AudioGenerationFlowNode = Node<WorkflowAudioGenerationNode['data'], 'audio_generation'>
type AudioResultFlowNode = Node<WorkflowAudioResultNode['data'], 'audio_result'>

const matchesAudioModelIdentity = (
  data: WorkflowAudioGenerationNode['data'],
  candidate: AudioWorkflowNodeActions['modelOptions'][number],
): boolean => {
  if (Object.hasOwn(data, 'modelConfigId')) {
    const modelConfigId = data.modelConfigId?.trim()
    return Boolean(modelConfigId) && candidate.id === modelConfigId
  }
  return candidate.providerId === data.providerId && candidate.model === data.model
}

export type { AudioWorkflowNodeActions } from './audioWorkflowNodeActionsStoreTypes'

const AudioWorkflowNodeActionsContext = createContext<AudioWorkflowNodeActionsStore | undefined>(undefined)

export const AudioWorkflowNodeActionsProvider = ({
  value,
  children,
}: Readonly<{ value: AudioWorkflowNodeActions; children?: ReactNode }>): JSX.Element => {
  const storeRef = useRef<AudioWorkflowNodeActionsStore | undefined>(undefined)
  storeRef.current ??= createAudioWorkflowNodeActionsStore(value)
  const store = storeRef.current
  useLayoutEffect(() => store.update(value), [store, value])
  return <AudioWorkflowNodeActionsContext.Provider value={store}>{children}</AudioWorkflowNodeActionsContext.Provider>
}

export const CanvasWorkflowNodeActionsProvider = ({
  value,
  children,
}: Readonly<{
  value: Readonly<{ audio: AudioWorkflowNodeActions; workflow: WorkflowNodeActions }>
  children?: ReactNode
}>): JSX.Element => (
  <AudioWorkflowNodeActionsProvider value={value.audio}>
    <WorkflowNodeActionsProvider value={value.workflow}>{children}</WorkflowNodeActionsProvider>
  </AudioWorkflowNodeActionsProvider>
)

export const createAudioWorkflowNodeActions = (
  state: Readonly<{
    availability: Readonly<{
      available: boolean
      reason?: AudioWorkflowNodeActions['availabilityReason']
    }>
    views: AudioWorkflowNodeActions['views']
    modelOptions: AudioWorkflowNodeActions['modelOptions']
  }>,
  onUpdate: AudioWorkflowNodeActions['onUpdate'],
  actions: Pick<AudioWorkflowNodeActions, 'onCancel' | 'onRetry' | 'onRecover'>,
): AudioWorkflowNodeActions => ({
  views: state.views,
  enabled: state.availability.available,
  ...(state.availability.reason ? { availabilityReason: state.availability.reason } : {}),
  modelOptions: state.modelOptions,
  onUpdate,
  onCancel: actions.onCancel,
  onRetry: actions.onRetry,
  ...(actions.onRecover ? { onRecover: actions.onRecover } : {}),
})

export const useOptionalAudioWorkflowNodeActions = (nodeId: string): AudioWorkflowNodeActions | undefined => {
  const store = useContext(AudioWorkflowNodeActionsContext)
  const subscribe = useCallback((listener: () => void) => store?.subscribe(nodeId, listener) ?? (() => {}), [nodeId, store])
  const getSnapshot = useCallback(() => store?.getSnapshot(nodeId), [nodeId, store])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export const useAudioWorkflowNodeActions = (nodeId: string): AudioWorkflowNodeActions => {
  const actions = useOptionalAudioWorkflowNodeActions(nodeId)
  if (!actions) throw new Error('Audio workflow nodes must render inside AudioWorkflowNodeActionsProvider.')
  return actions
}

export const AudioGenerationWorkflowNode = ({
  id,
  data,
  selected,
}: NodeProps<AudioGenerationFlowNode>): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const nodeInternals = useBatchedNodeInternals()
  const audioActions = useAudioWorkflowNodeActions(id)
  const t = getCopy(actions.language).canvas
  const displayLabel = canvasNodeDisplayLabel({ id, type: 'audio_generation', data }, actions.language)
  const audioGenerationEnabled = audioActions.enabled && audioActions.views.get(id)?.runtimeV2Enabled !== false
  const view = audioActions.views.get(id)
  const activeArtifact = view?.activeArtifact
  const imported = useImportedGenerationResult(id, Boolean(view?.selection?.artifactId))
  const hasV2Truth = Boolean(view && (view.runs.length > 0 || view.selection))
  const configuredModel = audioActions.modelOptions.find((option) => matchesAudioModelIdentity(data, option))
  const nativePreviewLocator =
    activeArtifact?.mediaKind === 'audio' &&
    activeArtifact.availability === 'available' &&
    activeArtifact.locator.kind === 'controlled_local'
      ? ({ kind: 'url', url: activeArtifact.locator.url, source: 'local' } as const)
      : hasV2Truth
        ? ({ kind: 'unavailable', reason: 'no_output_locator' } as const)
        : ({ kind: 'unavailable', reason: 'no_output_locator' } as const)
  const previewLocator = imported.locator ?? nativePreviewLocator
  const missing = imported.active ? imported.preview?.availability === 'missing' : view?.selection?.availability === 'missing'
  const activeRun = view?.runs.find((run) => !['cancelled', 'failed', 'interrupted', 'succeeded'].includes(run.status))
  const latestRun = view?.runs[0]
  const failureMessage = latestRun?.status === 'failed'
    ? audioErrorMessage(latestRun.error, actions.language, true)
    : latestRun?.status === 'submission_unknown'
      ? audioErrorMessage({ code: 'submission_unknown' }, actions.language)
      : undefined
  const mediaPresentation = resolveCanvasMediaNodePresentation({
    mediaType: 'audio',
    locator: previewLocator,
    artifactMetadata: imported.active ? imported.preview : activeArtifact?.metadata,
    hasAttemptedRun: hasV2Truth ? (view?.runs.length ?? 0) > 0 : false,
    hasSelectedOutput: imported.active || (hasV2Truth ? Boolean(view?.selection) : false),
    loading: Boolean(activeRun),
    missing,
  })
  const mediaGeometry = mediaPresentation.geometry
  useLayoutEffect(() => {
    if (mediaGeometry.width <= 0 || mediaGeometry.height <= 0) return
    nodeInternals.request(id)
    return () => nodeInternals.cancel(id)
  }, [id, mediaGeometry.height, mediaGeometry.width, nodeInternals])
  return (
    <article
      aria-label={formatMessage(t.audioNodeAria, { name: displayLabel })}
      className="workflow-node workflow-node-generator workflow-node-audio-generator workflow-node-unified workflow-node-restored-card"
      data-canvas-node-interaction-region="content"
      data-audio-generation={audioGenerationEnabled ? 'enabled' : 'disabled'}
      data-imported-result={imported.active ? 'true' : undefined}
      data-modified={actions.modifiedNodeIds.has(id) ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      style={mediaPresentation.style}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return
        event.stopPropagation()
        actions.onOpenNodeComposer?.(id, event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (
          event.nativeEvent.isComposing ||
          event.target !== event.currentTarget ||
          (event.key !== 'Enter' && event.key !== 'F2')
        )
          return
        event.preventDefault()
        actions.onOpenNodeComposer?.(id, event.currentTarget, { focusPrimaryControl: true })
      }}
    >
      <WorkflowNodeKeyboardActivator
        label={formatMessage(t.audioNodeAria, { name: displayLabel })}
        onActivate={(opener) => actions.onOpenNodeComposer?.(id, opener, { focusPrimaryControl: true })}
      />
      <UnifiedNodeHandles
        inputClassName="workflow-handle-prompt"
        inputHandleLabel={t.contextInput}
        inputLabel={t.contextInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.audioOutput}
        outputLabel={t.audioOutput}
      />
      <header className="workflow-node-header workflow-node-title">
        <Volume2 aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={displayLabel} />
        <ImportedHistoryControl nodeId={id} active={imported.active} />
        {!imported.active ? <GenerationVersionControl
          artifacts={view?.artifacts ?? []}
          mediaKind="audio"
          nodeId={id}
          runs={view?.runs ?? []}
        /> : null}
        <CanvasNodeStateList
          flags={{
            missing,
            unconfigured: configuredModel === undefined || audioActions.availabilityReason === 'configuration_required',
          }}
          language={actions.language}
        />
      </header>
      <UnifiedNodePreview loading={Boolean(activeRun)} mediaType="Audio" nodeId={id} variant="legacy">
        <ArtifactPreview
          label={t.audioPreview}
          language={actions.language}
          locator={previewLocator}
          mediaType="audio"
          presentation="canvas"
          loading={Boolean(activeRun)}
          {...(mediaPresentation.previewState ? { canvasState: mediaPresentation.previewState } : {})}
          {...(missing ? { state: 'missing' as const } : {})}
          unavailableLabel={t.mediaUnavailable}
        />
        <WorkflowNodeGenerationStatus
          active={Boolean(activeRun)}
          label={t.generating}
          {...(activeRun?.progress ? { progress: activeRun.progress } : {})}
        />
      </UnifiedNodePreview>
      {activeArtifact ? <AssociatedAudioVideoPanel artifact={activeArtifact} language={actions.language} /> : null}
      {failureMessage ? <output className="workflow-node-audio-error">{failureMessage}</output> : null}
    </article>
  )
}

export const AudioResultWorkflowNode = ({ id, data, selected }: NodeProps<AudioResultFlowNode>): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const audioActions = useAudioWorkflowNodeActions(data.binding.sourceNodeId)
  const t = getCopy(actions.language).canvas
  const artifact = audioActions.views
    .get(data.binding.sourceNodeId)
    ?.artifacts.find(
      (candidate) =>
        candidate.mediaKind === 'audio' &&
        candidate.runId === data.binding.runId &&
        candidate.id === data.binding.artifactId,
    )
  const locator =
    artifact?.availability === 'available' && artifact.locator.kind === 'controlled_local'
      ? ({ kind: 'url', url: artifact.locator.url, source: 'local' } as const)
      : ({ kind: 'unavailable', reason: 'no_output_locator' } as const)
  return (
    <article
      aria-label={formatMessage(t.audioNodeAria, { name: data.name })}
      className="workflow-node workflow-node-result workflow-node-audio-result"
      data-canvas-node-interaction-region="content"
      data-selected={selected ? 'true' : 'false'}
    >
      <header className="workflow-node-header workflow-node-title">
        <Volume2 aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.name} />
      </header>
      <div className="workflow-result-preview">
        <ArtifactPreview
          label={t.audioPreview}
          language={actions.language}
          locator={locator}
          mediaType="audio"
          unavailableLabel={t.mediaUnavailable}
        />
      </div>
      {artifact ? <AssociatedAudioVideoPanel artifact={artifact} language={actions.language} /> : null}
      <footer className="workflow-node-footer">
        <span>
          {artifact && typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : t.mediaUnavailable}
        </span>
        <span>{artifact ? formatDate(artifact.createdAt, actions.language) : t.mediaUnavailable}</span>
      </footer>
      <UnifiedNodeHandles
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.audioOutput}
        outputLabel={t.audioOutput}
      />
    </article>
  )
}
