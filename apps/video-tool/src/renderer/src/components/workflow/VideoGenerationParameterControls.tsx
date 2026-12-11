import { composerInputsForNode } from '../../features/canvas/components/canvasNodeComposerInputs'
import { videoServiceInputLabels } from '../generation/videoServiceInputLabels'
import {KlingEditSessionPanel} from '../generation/KlingEditSessionPanel'
import { H3ContextAction } from '../generation/H3ContextAction'
import { VideoSpecializedControls } from '../generation/VideoSpecializedControls'
import { videoParameterCapabilitiesForInputs } from '../generation/videoParameterProjection'
import { VideoParameterPicker } from '../generation/VideoParameterPicker'
import { getVideoToolApi } from '../../api'
import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { ReactNode, SetStateAction } from 'react'
import { formatMessage, getCopy } from '../../i18n'
import { matchesWorkflowVideoModelIdentity } from '../../workflow/mediaModelCapabilities'
import {
  VIDEO_OPERATION_MODES,
  type VideoOperationProjection,
  videoOperationLabel,
} from '../generation/videoOperationModel'
import type { WorkflowNodeOverlay } from './ImageGenerationParameterControls'
import { clampNumber } from './nodeParts'
import { type WorkflowCompactOption, WorkflowCompactOptionMenu } from './WorkflowNodeControls'
import {
  WorkflowParameterOptionGroup,
  WorkflowParameterPanel,
  type WorkflowParameterPanelOption,
} from './WorkflowParameterControls'
import type { WorkflowNodeActions } from './workflowNodeActions'
import {
  inferVideoGenerationMode,
  isVideoGenerationModeSupported,
  videoGenerationModePatchForSelection,
  type WorkflowVideoGenerationMode,
  type WorkflowVideoModelOption,
} from './workflowNodeModels'

export const buildVideoGenerationParameterControls = ({
  id,
  data,
  actions,
  activeOverlay,
  setActiveOverlay,
  disabled = actions.mutationsDisabled,
  disabledReason,
  omitParameters = false,
}: Readonly<{
  id: string
  data: WorkflowVideoGenerationNode['data']
  actions: WorkflowNodeActions
  activeOverlay: WorkflowNodeOverlay
  setActiveOverlay: (value: SetStateAction<WorkflowNodeOverlay>) => void
  disabled?: boolean
  disabledReason?: string
  omitParameters?: boolean
}>): ReactNode => {
  const t = getCopy(actions.language).canvas
  const catalogModelOptions = actions.videoModelOptions ?? []
  const catalogModel = catalogModelOptions.find((option) => matchesWorkflowVideoModelIdentity(data, option))
  const parameterDisabledReason =
    disabledReason ??
    (disabled ? t.parameterCanvasLocked : !catalogModel ? t.parameterConfigurationNotReady : undefined)
  const configuredModelName = data.model ?? ''
  const currentGenerationMode = inferVideoGenerationMode(
    data.generationMode,
    Boolean(data.sourceAsset) ||
      actions.workflow.edges.some(
        (edge) =>
          edge.targetNodeId === id &&
          (edge.targetHandle === 'referenceImages' ||
            edge.targetHandle === 'referenceVideos' ||
            edge.targetHandle === 'referenceAudios'),
      ),
  )
  const fallbackModel: WorkflowVideoModelOption = {
    id: data.modelConfigId ?? configuredModelName,
    label: configuredModelName,
    model: configuredModelName,
    provider: data.provider,
    supportedResolutions: [data.resolution],
    supportedRatios: [data.ratio],
    durationMin: data.duration === -1 ? 1 : data.duration,
    durationMax: data.duration === -1 ? 1 : data.duration,
    allowSmartDuration: data.duration === -1,
    supportsAudio: data.generateAudio,
    supportsWebSearch: data.enableWebSearch,
    supportsLastFrame: data.returnLastFrame,
    supportsOmniReference: currentGenerationMode === 'reference',
    supportsFirstFrame: currentGenerationMode === 'first_frame',
    supportsFirstLastFrame: currentGenerationMode === 'first_last_frame',
  }
  const currentModel = catalogModel ?? fallbackModel
  const videoEdges = actions.workflow.edges.filter(edge => edge.targetNodeId === id && edge.targetHandle === 'referenceVideos')
  const videoEdge = videoEdges.length === 1 ? videoEdges[0] : undefined
  const sourceNode = actions.workflow.nodes?.find(node => node.id === videoEdge?.sourceNodeId)
  const detectedSource = videoEdge?.binding?.mode === 'pinned'
    ? { kind: 'generation_artifact' as const, runId: videoEdge.binding.runId, artifactId: videoEdge.binding.artifactId }
    : sourceNode?.type === 'video_asset' ? { kind: 'asset' as const, assetId: sourceNode.data.assetId }
      : sourceNode?.type === 'video_generation' && sourceNode.data.selection?.runId && sourceNode.data.selection?.artifactId
        ? { kind: 'generation_artifact' as const, runId: sourceNode.data.selection.runId, artifactId: sourceNode.data.selection.artifactId }
        : Boolean(data.sourceAsset?.assetId) ? { kind: 'asset' as const, assetId: data.sourceAsset!.assetId } : undefined
  const faceDraftId = `canvas:${actions.workflow.id}:${id}`
  const videoModelOptions = catalogModelOptions
  const generationModeOptions = VIDEO_OPERATION_MODES.map((value) => ({
    value,
    label: videoOperationLabel(value, actions.language === 'zh'),
  }))
  const videoModelMenuOptions: readonly WorkflowCompactOption[] = videoModelOptions.map((option) => ({
    value: option.id,
    label: option.label,
  }))
  const generationModeMenuOptions: readonly WorkflowParameterPanelOption[] = generationModeOptions.map((option) => ({
    ...option,
    disabled: ['edit', 'extend', 'last_frame'].includes(option.value)
      ? (currentModel as VideoOperationProjection).operations?.[option.value] !== 'ready'
      : !isVideoGenerationModeSupported(option.value, currentModel),
    ...(!isVideoGenerationModeSupported(option.value, currentModel)
      ? {
          disabledReason:
            (currentModel as VideoOperationProjection).operations?.[option.value] === 'unintegrated'
              ? actions.language === 'zh'
                ? '此模式暂未接入'
                : 'This mode is not integrated'
              : t.parameterUnsupportedByModel,
        }
      : {}),
  }))
  const generationModeLabel =
    generationModeMenuOptions.find((option) => option.value === currentGenerationMode)?.label ?? currentGenerationMode
  return (
    <>
      <WorkflowCompactOptionMenu
        disabled={disabled}
        {...(disabled && parameterDisabledReason ? { disabledReason: parameterDisabledReason } : {})}
        emptyLabel={t.noModel}
        label={t.modelLabel}
        onSelect={(modelId) => {
          const option = videoModelOptions.find((candidate) => candidate.id === modelId)
          if (!option) return
          const resolution = option.supportedResolutions.includes(data.resolution)
            ? data.resolution
            : option.supportedResolutions.includes('720p')
              ? '720p'
              : (option.supportedResolutions[0] ?? data.resolution)
          const ratio = option.supportedRatios.includes(data.ratio)
            ? data.ratio
            : option.supportedRatios.includes('adaptive')
              ? 'adaptive'
              : (option.supportedRatios[0] ?? 'adaptive')
          const duration =
            data.duration === -1 && option.allowSmartDuration
              ? -1
              : data.duration >= option.durationMin && data.duration <= option.durationMax
                ? data.duration
                : option.durationMin <= 5 && option.durationMax >= 5
                  ? 5
                  : clampNumber(data.duration, option.durationMin, option.durationMax)
          actions.onUpdateVideo?.(id, {
            modelConfigId: option.id,
            model: option.model,
            ...(option.provider ? { provider: option.provider } : {}),
            resolution,
            ratio,
            duration,
            generationMode: currentGenerationMode,
            generateAudio: option.supportsAudio ? data.generateAudio : false,
            enableWebSearch: option.supportsWebSearch ? data.enableWebSearch : false,
            returnLastFrame: option.supportsLastFrame ? data.returnLastFrame : false,
          })
        }}
        onOpenChange={(open) => setActiveOverlay(open ? 'model' : null)}
        open={activeOverlay === 'model'}
        options={videoModelMenuOptions}
        value={catalogModel?.id ?? ''}
        wide
      />
      <WorkflowParameterPanel
        disabled={disabled || !catalogModel}
        {...(parameterDisabledReason ? { disabledReason: parameterDisabledReason } : {})}
        label={t.generationModeLabel}
        onOpenChange={(open) => setActiveOverlay(open ? 'parameters' : null)}
        open={activeOverlay === 'parameters'}
        summary={generationModeLabel}
        variant="video"
      >
        <WorkflowParameterOptionGroup
          label={t.generationModeLabel}
          layout="generation-mode"
          onSelect={(value) => {
            const generationMode = value as WorkflowVideoGenerationMode
            const patch = videoGenerationModePatchForSelection(generationMode, currentModel)
            if (!patch) return
            actions.onUpdateVideo?.(id, patch)
          }}
          options={generationModeMenuOptions}
          value={currentGenerationMode}
        />
        {currentGenerationMode === 'reference' ? (
          <div className="advanced-strip">
            <button
              type="button"
              disabled={!currentModel.inputRules?.supportsDocumentAttachments || disabled}
              onClick={() =>
                void getVideoToolApi()
                  ?.importVideoDocument()
                  .then((result) => {
                    if (result.document)
                      actions.onUpdateVideo?.(id, {
                        attachments: [{ kind: 'document_asset', assetId: result.document.assetId }],
                      })
                  })
              }
            >
              {actions.language === 'zh' ? '文件附件' : 'Document'}
            </button>
            <label>
              {actions.language === 'zh' ? '网页附件' : 'Web attachment'}
              <input
                type="url"
                disabled={!currentModel.inputRules?.supportsWebAttachments || disabled}
                value={data.attachments?.[0]?.kind === 'web_link' ? data.attachments[0].url : ''}
                onChange={(event) =>
                  actions.onUpdateVideo?.(id, {
                    attachments: event.target.value ? [{ kind: 'web_link', url: event.target.value }] : [],
                  })
                }
                placeholder="https://"
              />
            </label>
            {data.attachments?.length ? (
              <button type="button" onClick={() => actions.onUpdateVideo?.(id, { attachments: [] })}>
                {actions.language === 'zh' ? '移除附件' : 'Remove attachment'}
              </button>
            ) : null}
          </div>
        ) : null}
        <KlingEditSessionPanel source={currentModel.supportsEditSession && actions.onCaptureVideoContext ? {kind:'canvas',workflowId:actions.workflow.id,nodeId:id,expectedNodeRevision:actions.workflow.revision} : undefined}
          beforeCapture={async()=>{if(!actions.onCaptureVideoContext)throw Error('Canvas save barrier unavailable');return actions.onCaptureVideoContext(id)}}
          guardKey={JSON.stringify([data.modelConfigId,data.primarySource,data.sourceAsset,actions.workflow.edges,actions.workflow.nodes.filter(n=>n.id!==id)])}
          language={actions.language} disabled={disabled} value={data.kling?.editSession}
          onChange={editSession=>{const {editSession:_old,...kling}=data.kling??{};actions.onUpdateVideo?.(id,{kling:{...kling,...(editSession?{editSession}:{})}})}}/>
        <H3ContextAction source={currentModel.supportsContextInterpretation && actions.onCaptureVideoContext ? {kind:'canvas',workflowId:actions.workflow.id,nodeId:id,expectedNodeRevision:actions.workflow.revision} : undefined}
          beforeCapture={async()=>{if(!actions.onCaptureVideoContext)throw Error('Canvas save barrier unavailable');return actions.onCaptureVideoContext(id)}}
          guardKey={JSON.stringify([data,actions.workflow.nodes,actions.workflow.edges])} language={actions.language} disabled={disabled}
          onApplyPrompt={prompt=>actions.onUpdateVideo?.(id,{prompt})}/>
        <VideoSpecializedControls supportsEditSession={currentModel.supportsEditSession === true} inputReferences={videoServiceInputLabels(composerInputsForNode(actions.workflow,id,actions.language,actions))} modelConfigId={data.modelConfigId} supportsProviderResources={currentModel.supportsProviderResources === true} mode={currentGenerationMode} policy={currentModel.parameterPolicies?.[currentGenerationMode]} supportsDraft={currentModel.supportsDraft === true} value={data} onChange={patch => actions.onUpdateVideo?.(id, patch)}
          {...(detectedSource && data.modelConfigId ? { detect: async () => {
            const api = getVideoToolApi(); if (!api) throw new Error('Desktop unavailable')
            return api.detectVideoFaces({ draftId: faceDraftId, modelConfigId: data.modelConfigId!, workflowId: actions.workflow.id, source: detectedSource })
          } } : {})}
          invalidate={async () => { await getVideoToolApi()?.invalidateVideoFaces({ draftId: faceDraftId }) }}
          chinese={actions.language === 'zh'} disabled={disabled} context={JSON.stringify([actions.workflow.id, id, data.modelConfigId, currentGenerationMode, detectedSource, actions.workflow.edges.filter(edge => edge.targetNodeId === id), data.sourceAsset])}
        />
      </WorkflowParameterPanel>
      {!omitParameters ? <VideoParameterPicker
        aspectRatio={data.ratio} resolution={data.resolution} duration={data.duration}
        capabilities={videoParameterCapabilitiesForInputs(currentModel,currentGenerationMode,data)} operation={currentGenerationMode} chinese={actions.language === 'zh'}
        disabled={disabled || !catalogModel}
        onChange={(patch) => actions.onUpdateVideo?.(id, {
          ...(patch.aspectRatio ? {ratio:patch.aspectRatio} : {}),
          ...(patch.resolution ? {resolution:patch.resolution} : {}),
          ...(patch.duration !== undefined ? {duration:patch.duration} : {}),
        })}
      /> : null}

    </>
  )
}
