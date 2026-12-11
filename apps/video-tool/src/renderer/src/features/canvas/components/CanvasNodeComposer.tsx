import { GenerationComposerContent } from '../../../components/generation/GenerationComposerContent'
import { AudioGenerationComposerContent } from '../../../components/generation/AudioGenerationComposerContent'
import { audioReferenceDraftPolicy } from '../../../../../shared/audioReferenceDraftPolicy'
import { CanvasStoryboardVideoHost } from '../storyboard/CanvasStoryboardVideoHost'
import { completeWorkflowTransferRecipeFields } from '@hoodmagic/video-core'
import { textInputRunDisabledReason } from '../../../components/workflow/textInputPresentation'
import { textNodeRunPresentation } from '../../../components/workflow/textNodeRunPresentation'
import { type CSSProperties, type JSX, useEffect, useRef, useState } from 'react'
import { ComposerPrompt, ComposerSubmit } from '../../../components/generation/MediaComposer'
import { AudioCreationContentEditor } from '../../../components/workflow/AudioGenerationComposerControls'
import { AudioCreationContent } from '../../../components/workflow/AudioGenerationContentControls'
import { audioIntentForNode } from '../../../components/workflow/audioGenerationController'
import { audioRunControls } from '../../../components/workflow/audioRunControls'
import {
  useAudioWorkflowNodeActions,
  useWorkflowNodeActions,
} from '../../../components/workflow/WorkflowNodeComponents'
import { canvasNodeDisplayLabel, generationRunStatusLabel, getCopy } from '../../../i18n'
import { audioRecoveryLabel, recoverableAudioRun } from '../../../i18n/audioRecovery'
import { useCanvasTemplateTextContext } from '../../templates/CanvasTemplateTextContext'
import { TemplateTextButton } from '../../templates/TemplateTextButton'
import { useTemplateTextTarget } from '../../templates/useTemplateTextTarget'
import { CanvasComposerReferences } from './CanvasComposerReferences'
import { CanvasTextReferenceUpload } from './CanvasTextReferenceUpload'
import { CanvasImageComposer } from './CanvasImageComposer'
import { CanvasMiniMaxCoverButton } from './CanvasMiniMaxCoverButton'
import { CanvasMiniMaxLyricsButton } from './CanvasMiniMaxLyricsButton'
import {
  CanvasGenerationComposerControls,
  TextGenerationDocumentContextControl,
} from './CanvasNodeComposerControls'
import { CanvasVideoOperationComposer } from './CanvasVideoOperationComposer'
import type { CanvasNodeComposerProps } from './canvasNodeComposerContracts'
import { useCanvasNodeComposerInteraction } from './canvasNodeComposerInteraction'
import { resolveCanvasNodeComposerParameterState } from './canvasNodeComposerParameterState'
import {
  CanvasTextDocumentActions,
  composerInputsForNode,
  composerRunState,
} from './canvasNodeComposerParts'
import { useCanvasNodeComposerPlacement } from './useCanvasNodeComposerPlacement'
import { useCanvasNodeComposerPromptMentions } from './useCanvasNodeComposerPromptMentions'

export const CanvasNodeComposer = ({
  api,
  flushWorkflow,
  focusPrimaryControl,
  node,
  onClose,
  onError,
  onPlacementChange,
  onAuthoritativeWorkflow,
  onOpenMaterialLibrary,
  onOpenAudioMaterialLibrary,
  onTextLibraryChanged,
  onToast,
  nodeTopToolsRef,
  stageRef,
}: CanvasNodeComposerProps): JSX.Element => {
  const composerRef = useRef<HTMLElement>(null)
  const emptyNodeTopToolsRef = useRef<HTMLElement>(null)
  const textPromptRef = useRef<HTMLTextAreaElement>(null)
  const videoPromptRef = useRef<HTMLDivElement>(null)
  const audioPromptRef = useRef<HTMLDivElement>(null)
  const { composerContentConstrained, composerPosition, stageSize } = useCanvasNodeComposerPlacement({
    composerRef,
    node,
    stageRef,
  })
  useEffect(() => {
    onPlacementChange?.({ nodeId: node.id, position: composerPosition })
  }, [composerPosition, node.id, onPlacementChange])
  useCanvasNodeComposerInteraction({
    composerRef,
    focusPrimaryControl,
    nodeId: node.id,
    nodeTopToolsRef: nodeTopToolsRef ?? emptyNodeTopToolsRef,
    onClose,
    promptRef:
      node.type === 'video_generation'
        ? videoPromptRef
        : node.type === 'audio_generation'
          ? audioPromptRef
          : textPromptRef,
    stageRef,
  })
  const actions = useWorkflowNodeActions(node.id)
  const audioActions = useAudioWorkflowNodeActions(node.id)
  const musicNode = node.type === 'audio_generation' && audioIntentForNode(node, audioActions.modelOptions) === 'music'
  const selectedAudioModel = node.type === 'audio_generation' ? audioActions.modelOptions.find((option) => option.id === node.data.modelConfigId) : undefined
  const audioReferences = audioReferenceDraftPolicy(node.type === 'audio_generation' ? audioIntentForNode(node, audioActions.modelOptions) : '', selectedAudioModel?.referencePolicy)
  const dormantMusicDescription = node.type === 'audio_generation' && selectedAudioModel?.lyricsUsesDescription === false && node.data.audioContent?.musicInputMode === 'lyrics' && node.data.audioContent.instrumental === false
  const [coverPrepared, setCoverPrepared] = useState(false)
  const [referenceImporting, setReferenceImporting] = useState(false)
  const copy = getCopy(actions.language)
  const displayLabel = canvasNodeDisplayLabel(node, actions.language)
  const displayInputs = composerInputsForNode(actions.workflow, node.id, actions.language)
  const documentText = node.type === 'text_generation' ? (node.data.documentText ?? '') : ''
  const videoOperation =
    node.type === 'video_generation' && (node.data.generationMode === 'edit' || node.data.generationMode === 'extend')
  const fixedVideoInput = actions.workflow.edges.some(edge => edge.targetNodeId === node.id && edge.sourceHandle === 'video' && ['pinned', 'asset', 'imported'].includes(edge.binding?.mode ?? '') && actions.workflow.nodes.some(source => source.id === edge.sourceNodeId))
  const disabledReason =
    videoOperation && !node.data.primarySource && !fixedVideoInput
      ? actions.language === 'zh' ? '请选择主视频' : 'Select a primary video first'
      : (node.type === 'text_generation' ? textInputRunDisabledReason(actions.workflow, node, actions.textModelOptions, actions.language) : undefined) ?? actions.getRunDisabledReason(node.id)
  const runtimeStatuses =
    node.type === 'text_generation'
      ? (actions.textGenerationViews?.get(node.id)?.runs.map((run) => run.status) ?? [])
      : node.type === 'image_generation'
        ? (actions.imageGenerationViews?.get(node.id)?.runs.map((run) => run.status) ?? [])
        : node.type === 'video_generation'
          ? (actions.videoGenerationViews?.get(node.id)?.runs.map((run) => run.status) ?? [])
          : (audioActions.views.get(node.id)?.runs.map((run) => run.status) ?? [])
  const audioState =
    node.type === 'audio_generation'
      ? audioRunControls(audioActions.views.get(node.id)?.runs.map((run) => run.status) ?? [])
      : undefined
  const textRuntime = textNodeRunPresentation(actions.textGenerationViews?.get(node.id)?.runs.length ? actions.textGenerationViews.get(node.id)!.runs : (actions.runsByNodeId.get(node.id) ?? []), actions.runningNodeIds.has(node.id))
  const active = node.type === 'text_generation'
    ? textRuntime.active
    : actions.runningNodeIds.has(node.id) ||
    (audioState?.active ?? runtimeStatuses.some((status) => composerRunState.activeRunStatuses.has(status)))
  const cancellable = node.type === 'text_generation' ? textRuntime.canCancel : active
  const retryable =
    !active &&
    (audioState?.retryable ?? runtimeStatuses.some((status) => composerRunState.retryableRunStatuses.has(status)))
  const submissionUnknown = node.type === 'text_generation' ? false : runtimeStatuses.some((status) => status === 'submission_unknown')
  const parameterState = resolveCanvasNodeComposerParameterState(
    active,
    submissionUnknown,
    actions.mutationsDisabled,
    copy.canvas,
  )
  const updatePrompt = (prompt: string): void => {
    if (node.type === 'text_generation') actions.onUpdateText?.(node.id, { generationPrompt: prompt, prompt })
    else if (node.type === 'image_generation') actions.onUpdateImage?.(node.id, { prompt })
    else if (node.type === 'video_generation') actions.onUpdateVideo?.(node.id, { prompt })
    else {
      const intent = audioIntentForNode(node, audioActions.modelOptions)
      actions.onUpdateAudio?.(node.id, {
        prompt,
        ...(node.data.transferRecipe
          ? { transferRecipe: completeWorkflowTransferRecipeFields(node.data.transferRecipe, { prompt })! }
          : {}),
        audioContent: {
          lyrics: node.data.audioContent?.lyrics ?? '',
          instrumental: node.data.audioContent?.instrumental ?? false,
          musicInputMode: node.data.audioContent?.musicInputMode ?? 'description',
          modePrompts: { ...node.data.audioContent?.modePrompts, [intent]: prompt },
          ...(node.data.audioContent?.speechInstruction === undefined
            ? {}
            : { speechInstruction: node.data.audioContent.speechInstruction }),
        },
      })
    }
  }
  const templates = useCanvasTemplateTextContext()
  const templateTarget = useTemplateTextTarget(
    {
      kind: 'canvas',
      workspaceItemId: actions.workflow.projectId,
      workflowId: actions.workflow.id,
      nodeId: node.id,
      field:
        node.type === 'text_generation'
          ? 'generationPrompt'
          : node.type === 'audio_generation'
            ? `prompt:${audioIntentForNode(node, audioActions.modelOptions)}`
            : 'prompt',
    },
    composerRunState.promptForNode(node),
    updatePrompt,
    () => templates?.readWorkflow(),
  )
  const { audioPromptMention, orderedAudioMentions, videoPromptMention } = useCanvasNodeComposerPromptMentions({
    api,
    actions,
    audioActions,
    audioEditorRef: audioPromptRef,
    ...(flushWorkflow ? { flushWorkflow } : {}),
    node,
    ...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {}),
    onError,
    ...(onOpenMaterialLibrary ? { onOpenMaterialLibrary } : {}),
    ...(onOpenAudioMaterialLibrary ? { onOpenAudioMaterialLibrary } : {}),
    onUpdatePrompt: updatePrompt,
    promptLabel: copy.canvas.prompt,
    promptValue: composerRunState.promptForNode(node),
    videoEditorRef: videoPromptRef,
  })
  const cancel = (): void => {
    if (node.type === 'text_generation') void actions.onCancelTextGeneration?.(node.id)
    else if (node.type === 'image_generation') void actions.onCancelImageGeneration?.(node.id)
    else if (node.type === 'video_generation') void actions.onCancelVideoGeneration?.(node.id)
    else void audioActions.onCancel(node.id)
  }
  const retry = (): void => {
    if (node.type === 'text_generation') void actions.onRetryTextGeneration?.(node.id)
    else if (node.type === 'image_generation') void actions.onRetryImageGeneration?.(node.id)
    else if (node.type === 'video_generation') void actions.onRetryVideoGeneration?.(node.id)
    else void audioActions.onRetry(node.id)
  }
  const recoverableRun =
    node.type === 'audio_generation' ? recoverableAudioRun(audioActions.views.get(node.id)?.runs ?? []) : undefined
  const recoverable = !active && Boolean(recoverableRun)
  const mediaSubmit = (
    <ComposerSubmit
      label={
        cancellable
          ? node.type === 'text_generation' ? actions.language === 'zh' ? '停止本地等待' : 'Stop local waiting' : copy.common.cancel
          : recoverable
            ? audioRecoveryLabel(recoverableRun, actions.language)
            : retryable
              ? copy.common.retry
              : copy.canvas.run
      }
      status={active ? cancellable ? 'cancel' : 'busy' : retryable ? 'retry' : 'run'}
      disabled={
        actions.mutationsDisabled || referenceImporting ||
        (active && !cancellable) ||
        submissionUnknown ||
        (!active && !retryable && (Boolean(disabledReason) || submissionUnknown || coverPrepared))
      }
      reason={
        coverPrepared
          ? actions.language === 'zh'
            ? '请先确认翻唱生成'
            : 'Confirm cover generation first'
          : submissionUnknown
            ? generationRunStatusLabel('submission_unknown', actions.language)
            : disabledReason
      }
      onClick={
        cancellable
          ? cancel
          : recoverable
            ? () => void audioActions.onRecover?.(node.id)
            : retryable
              ? retry
              : () => actions.onRunNode(node.id)
      }
    />
  )
  const imagePrompt = (
    <ComposerPrompt
      variant="canvas"
      aria-label={copy.canvas.prompt}
      disabled={actions.mutationsDisabled}
      value={composerRunState.promptForNode(node)}
      onChange={(event) => updatePrompt(event.currentTarget.value)}
      ref={textPromptRef}
      placeholder={copy.canvas.prompt}
      onKeyDown={(event) => {
        if (
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229 &&
          event.key === 'Enter' &&
          (event.ctrlKey || event.metaKey)
        ) {
          event.preventDefault()
          if (!actions.mutationsDisabled && !referenceImporting && !disabledReason && !submissionUnknown && !active) actions.onRunNode(node.id)
        }
      }}
    />
  )
  const templateButton = (
    <TemplateTextButton
      variant="canvas"
      target={templateTarget}
      language={actions.language}
      label={`${displayLabel} · ${copy.canvas.prompt}`}
      disabled={actions.mutationsDisabled}
      onOpen={templates?.open}
      {...(node.type === 'video_generation'
        ? { richEditorRef: videoPromptRef }
        : node.type === 'audio_generation' && orderedAudioMentions
          ? { richEditorRef: audioPromptRef }
          : { inputRef: textPromptRef })}
    />
  )
  const stageHeight = stageSize.height > 0 ? `${stageSize.height}px` : '100%'
  const stageWidth = stageSize.width > 0 ? `${stageSize.width}px` : '100%'
  const composerStyle: CSSProperties &
    Record<'--canvas-node-composer-stage-height' | '--canvas-node-composer-stage-width', string> = {
    '--canvas-node-composer-stage-height': stageHeight,
    '--canvas-node-composer-stage-width': stageWidth,
    left: composerPosition.left,
    top: composerPosition.top,
  }
  return (
    <>
      <section
        aria-label={`${displayLabel} composer`}
        className={'canvas-node-composer nodrag nopan nowheel'}
        data-content-constrained={composerContentConstrained ? 'true' : 'false'}
        data-node-type={node.type}
        data-node-id={node.id}
        data-audio-intent={
          node.type === 'audio_generation' ? audioIntentForNode(node, audioActions.modelOptions) : undefined
        }
        data-placement={composerPosition.placement}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
        ref={composerRef}
        style={composerStyle}
      >
        <div className={'canvas-node-composer__prompt-region'}>
          {node.type === 'video_generation' && (node.data.storyboardInput || actions.workflow.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetHandle==='shotInput')) ? (
            <CanvasStoryboardVideoHost node={node} disabled={parameterState.disabled} submit={mediaSubmit} flushWorkflow={flushWorkflow} onError={onError}/>
          ) : node.type === 'video_generation' ? (
            <CanvasVideoOperationComposer
              key={`${actions.workflow.id}:${node.id}`}
              node={node}
              disabled={parameterState.disabled}
              onError={onError}
              prompt={videoPromptMention.surface}
              submit={mediaSubmit}
              toolbarExtras={templateButton}
            />
          ) : node.type === 'image_generation' ? (
            <CanvasImageComposer
              node={node}
              disabled={parameterState.disabled}
              prompt={imagePrompt}
              submit={mediaSubmit}
              toolbarExtras={templateButton}
            />
          ) : node.type === 'text_generation' ? (
            <GenerationComposerContent
              toolbarExtras={<>{templateButton}<CanvasTextReferenceUpload key={node.id} node={node} disabled={actions.mutationsDisabled || active}
                {...(flushWorkflow ? { flushWorkflow } : {})} onBusy={setReferenceImporting} onError={onError} /></>}
              hasReferences
              references={<CanvasComposerReferences node={node} disabled={actions.mutationsDisabled || active} />}
              prompt={imagePrompt}
              identity={
                <CanvasGenerationComposerControls
                  audioActions={audioActions}
                  disabled={parameterState.disabled}
                  {...(parameterState.disabledReason ? { disabledReason: parameterState.disabledReason } : {})}
                  node={node}
                />
              }
              parameters={null}
              submit={
                <>
                  {submissionUnknown ? <button type="button" className="secondary-button"
                    disabled={actions.mutationsDisabled || !actions.onCancelTextGeneration}
                    title={actions.language === 'zh' ? '仅停止本地等待，不能确认供应商是否已受理或计费；请核对原任务。' : 'Stops local waiting only; provider acceptance and billing remain unconfirmed. Check the original task.'}
                    onClick={() => void actions.onCancelTextGeneration?.(node.id)}>
                    {actions.language === 'zh' ? '停止本地等待' : 'Stop local waiting'}
                  </button> : null}
                  <TextGenerationDocumentContextControl
                    disabled={actions.mutationsDisabled || active}
                    node={node}
                  />
                  <CanvasTextDocumentActions
                    api={api}
                    documentText={documentText}
                    language={actions.language}
                    mutationsDisabled={actions.mutationsDisabled}
                    node={node}
                    onError={onError}
                    onTextLibraryChanged={onTextLibraryChanged}
                    onToast={onToast}
                  />
                  {mediaSubmit}
                </>
              }
            />
          ) : node.type === 'audio_generation' ? (
            <AudioCreationContentEditor actions={audioActions} disabled={actions.mutationsDisabled || active} node={node} section="lyrics"
              renderContent={(lyrics, lyricsTemplate) => <AudioGenerationComposerContent
              music={musicNode}
              dormantDescription={dormantMusicDescription}
              language={actions.language}
              toolbarExtras={<>
                {!dormantMusicDescription ? templateButton : null}

              </>}
              hasReferences={displayInputs.length > 0 || !['speech'].includes(audioIntentForNode(node, audioActions.modelOptions)) && audioReferences.maxTotal > 0}
              references={<CanvasComposerReferences node={node} hideAdd={audioIntentForNode(node, audioActions.modelOptions) === 'speech'} audioGenerationViews={audioActions.views} disabled={actions.mutationsDisabled || active} referenceCapability={{ supported: audioReferences.maxTotal > 0, mediaType: audioReferences.acceptedMedia.includes('video') ? 'Video' : audioReferences.acceptedMedia.includes('audio') ? 'Audio' : 'Image' }} />}
              authoringControls={<AudioCreationContent data={node.data} language={actions.language} section="methods"
                actions={{ modelOptions: audioActions.modelOptions, onChange: patch => audioActions.onUpdate(node.id, patch) }} disabled={actions.mutationsDisabled || active} />}
              lyrics={lyrics}
              lyricsTemplate={lyricsTemplate}
              musicActions={
                <>
                  {api.writeMiniMaxLyrics && flushWorkflow ? (
                    <CanvasMiniMaxLyricsButton
                      api={{ writeMiniMaxLyrics: api.writeMiniMaxLyrics }}
                      workflow={actions.workflow}
                      node={node}
                      modelOptions={audioActions.modelOptions}
                      disabled={actions.mutationsDisabled || active || !audioActions.enabled}
                      language={actions.language}
                      flushWorkflow={flushWorkflow}
                      onUpdate={audioActions.onUpdate}
                      onError={onError}
                    />
                  ) : null}
                  {api.miniMaxCover && flushWorkflow ? (
                    <CanvasMiniMaxCoverButton
                      api={{ miniMaxCover: api.miniMaxCover }}
                      views={audioActions.views}
                      workflow={actions.workflow}
                      node={node}
                      modelOptions={audioActions.modelOptions}
                      disabled={actions.mutationsDisabled || active || !audioActions.enabled}
                      language={actions.language}
                      flushWorkflow={flushWorkflow}
                      onUpdate={audioActions.onUpdate}
                      onRun={actions.onRunNode}
                      onError={onError}
                      onPreparedChange={setCoverPrepared}
                    />
                  ) : null}
                </>
              }
              prompt={orderedAudioMentions ? audioPromptMention.surface : imagePrompt}
              identity={
                <CanvasGenerationComposerControls
                  audioActions={audioActions}
                  disabled={parameterState.disabled || !audioActions.enabled}
                  node={node}
                />
              }
              parameters={null}
              submit={mediaSubmit}
            />} />
          ) : null}
        </div>
      </section>
      {node.type === 'video_generation' ? videoPromptMention.menu : null}
      {node.type === 'audio_generation' && orderedAudioMentions ? audioPromptMention.menu : null}
    </>
  )
}
