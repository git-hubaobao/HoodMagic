import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowNode, WorkflowNodeRun } from '@hoodmagic/video-core'
import { Play, X } from 'lucide-react'
import { type JSX, type ReactNode, useRef, useState } from 'react'
import { canvasNodeDisplayLabel, getCopy } from '../../i18n'
import { CanvasNodeStateList } from './CanvasNodeStateBadge'
import {
  DiagnosticsPanel,
  InputBindingsPanel,
  NodeConfigurationPanel,
  OutputSelectionPanel,
  ResultComparisonPanel,
  RunHistoryPanel,
  workflowResultComparisonEntries,
} from './canvasInspectorPanels'
import type {
  AudioGenerationNodeViewDto,
  CanvasInspectorBindingActions,
  CanvasInspectorLanguage,
  ImageGenerationNodeViewDto,
  NodeRunActionError,
  NodeRunActionResult,
  NodeRunActions,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from './canvasInspectorTypes'
import type { CanvasOperationalStateFlags } from './canvasNodeState'
import {
  AudioGenerationInspector,
  ImageGenerationInspector,
  VideoGenerationInspector,
} from './GenerationMediaInspectors'
import { generationArtifactFileActionId } from './generationArtifactFileActions'
import { TextGenerationInspector } from './TextGenerationInspector'

export type CanvasInspectorProps = Readonly<{
  language: CanvasInspectorLanguage
  workflow: WorkflowDocument
  node: WorkflowNode
  textGenerationViews?: ReadonlyMap<string, TextGenerationNodeViewDto>
  runs: readonly WorkflowNodeRun[]
  disabled: boolean
  running: boolean
  runDisabledReason?: string | undefined
  nodeRunActions: NodeRunActions
  allRuns: readonly WorkflowNodeRun[]
  getRetryDisabledReason(run: WorkflowNodeRun): string | undefined
  bindingActions?: CanvasInspectorBindingActions
  textGeneration?: Readonly<{
    view: TextGenerationNodeViewDto
    onCancel(runId: string): void
    onRetry(runId: string): void
    onRecover?(runId: string): void
    onCopy(): void
    onPin(runId: string, artifactId: string): void
    onResumeAuto(): void
  }>
  imageGeneration?: Readonly<{
    view: ImageGenerationNodeViewDto
    onCancel(runId: string): void
    onRetry(runId: string): void
    onPin(runId: string, artifactId: string): void
    onResumeAuto(): void
    onCreateResult(runId: string, artifactId: string): void
  }>
  audioGeneration?: Readonly<{
    view?: AudioGenerationNodeViewDto | undefined
    onCancel(runId: string): void
    onRetry(runId: string): void
    onRecover?(runId: string): void
    onPin(runId: string, artifactId: string): void
    onResumeAuto(): void
    onCreateResult(runId: string, artifactId: string): void
  }>
  videoGeneration?: Readonly<{
    view: VideoGenerationNodeViewDto
    onCancel(runId: string): void
    onRetry(runId: string): void
    onPin(runId: string, artifactId: string): void
    onResumeAuto(): void
    onReconcile(runId: string): void
  }>
  configurationEditor?: ReactNode
  showConfiguration?: boolean
  operationalStateFlags?: CanvasOperationalStateFlags
  onClose(): void
}>

const EMPTY_TEXT_GENERATION_VIEWS: ReadonlyMap<string, TextGenerationNodeViewDto> = new Map()

const titleForNode = (node: WorkflowNode, language: CanvasInspectorLanguage): string =>
  canvasNodeDisplayLabel(node, language)

export const CanvasInspector = ({
  language,
  workflow,
  node,
  textGenerationViews = EMPTY_TEXT_GENERATION_VIEWS,
  runs,
  disabled,
  running,
  runDisabledReason,
  nodeRunActions,
  allRuns,
  getRetryDisabledReason,
  bindingActions,
  textGeneration,
  imageGeneration,
  audioGeneration,
  videoGeneration,
  configurationEditor,
  showConfiguration = true,
  operationalStateFlags,
  onClose,
}: CanvasInspectorProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const pendingKeys = useRef(new Set<string>())
  const [pendingSnapshot, setPendingSnapshot] = useState<readonly string[]>([])
  const [actionError, setActionError] = useState<NodeRunActionError | undefined>()
  const invoke = async (key: string, action: () => Promise<NodeRunActionResult>): Promise<void> => {
    if (pendingKeys.current.has(key)) return
    pendingKeys.current.add(key)
    setPendingSnapshot([...pendingKeys.current])
    setActionError(undefined)
    try {
      const result = await action()
      if (!result.ok) setActionError(result.error)
    } catch {
      setActionError({ code: 'action_failed', message: copy.actionFailed })
    } finally {
      pendingKeys.current.delete(key)
      setPendingSnapshot([...pendingKeys.current])
    }
  }
  const actionInvoker = {
    error: actionError,
    invoke,
    isPending: (key: string) => pendingSnapshot.includes(key),
  }
  const invokeAudioAction = (key: string, action: () => void | Promise<void>): void => {
    void actionInvoker.invoke(`audio:${key}`, async () => {
      await action()
      return { ok: true, value: undefined }
    })
  }
  const invokeVideoAction = (key: string, action: () => void | Promise<void>): void => {
    void actionInvoker.invoke(`video:${key}`, async () => {
      await action()
      return { ok: true, value: undefined }
    })
  }
  const invokeGenerationArtifactFileAction = (
    mediaKind: 'image' | 'audio',
    action: 'download' | 'reveal',
    artifact: GenerationArtifact,
  ): void => {
    const artifactId = generationArtifactFileActionId(artifact)
    if (!artifactId) return
    void actionInvoker.invoke(`${mediaKind}:${action}:${artifact.id}`, () =>
      action === 'download' ? nodeRunActions.downloadArtifact(artifactId) : nodeRunActions.revealArtifact(artifactId),
    )
  }
  const sectionProps = {
    language,
    workflow,
    node,
    textGenerationViews,
    runs,
    allRuns,
    disabled,
    actions: nodeRunActions,
    getRetryDisabledReason,
    bindingActions,
    actionInvoker,
  }
  const canRun = node.type.endsWith('_generation')
  const legacyComparisonEntries = workflowResultComparisonEntries(runs, language)
  return (
    <section aria-label={copy.inspector} className="workflow-inspector">
      <header className="workflow-inspector-header">
        <div>
          <span>{copy.inspector}</span>
          <strong>{titleForNode(node, language)}</strong>
        </div>
        <button aria-label={copy.close} onClick={onClose} type="button">
          <X aria-hidden="true" size={15} />
        </button>
      </header>
      <div className="workflow-inspector-scroll">
        {operationalStateFlags ? <CanvasNodeStateList flags={operationalStateFlags} language={language} /> : null}
        {showConfiguration ? (configurationEditor ?? <NodeConfigurationPanel language={language} node={node} />) : null}
        <InputBindingsPanel {...sectionProps} />
        {node.type === 'text_generation' && textGeneration ? (
          <TextGenerationInspector disabled={disabled} language={language} {...textGeneration} />
        ) : node.type === 'image_generation' && imageGeneration ? (
          <ImageGenerationInspector
            disabled={disabled}
            isPending={(key) => actionInvoker.isPending(`image:${key}`)}
            language={language}
            onDownload={(artifact) => invokeGenerationArtifactFileAction('image', 'download', artifact)}
            onReveal={(artifact) => invokeGenerationArtifactFileAction('image', 'reveal', artifact)}
            {...imageGeneration}
          />
        ) : node.type === 'audio_generation' && audioGeneration?.view ? (
          <AudioGenerationInspector
            disabled={disabled}
            isPending={(key) => actionInvoker.isPending(`audio:${key}`)}
            language={language}
            onCancel={(runId) => invokeAudioAction(`cancel:${runId}`, () => audioGeneration.onCancel(runId))}
            onCreateResult={(runId, artifactId) =>
              invokeAudioAction(`result:${runId}:${artifactId}`, () =>
                audioGeneration.onCreateResult(runId, artifactId),
              )
            }
            onPin={(runId, artifactId) =>
              invokeAudioAction(`pin:${runId}:${artifactId}`, () => audioGeneration.onPin(runId, artifactId))
            }
            onDownload={(artifact) => invokeGenerationArtifactFileAction('audio', 'download', artifact)}
            onResumeAuto={() => invokeAudioAction('resume', audioGeneration.onResumeAuto)}
            onReveal={(artifact) => invokeGenerationArtifactFileAction('audio', 'reveal', artifact)}
            onRecover={(runId) => invokeAudioAction(`recover:${runId}`, () => audioGeneration.onRecover?.(runId))}
            onRetry={(runId) => invokeAudioAction(`retry:${runId}`, () => audioGeneration.onRetry(runId))}
            view={audioGeneration.view}
          />
        ) : node.type === 'video_generation' && videoGeneration ? (
          <VideoGenerationInspector
            disabled={disabled}
            language={language}
            onCancel={(runId) => invokeVideoAction(`cancel:${runId}`, () => videoGeneration.onCancel(runId))}
            onPin={(runId, artifactId) =>
              invokeVideoAction(`pin:${runId}:${artifactId}`, () => videoGeneration.onPin(runId, artifactId))
            }
            onResumeAuto={() => invokeVideoAction('resume', videoGeneration.onResumeAuto)}
            onReconcile={(runId) => invokeVideoAction(`reconcile:${runId}`, () => videoGeneration.onReconcile(runId))}
            onRetry={(runId) => invokeVideoAction(`retry:${runId}`, () => videoGeneration.onRetry(runId))}
            view={videoGeneration.view}
          />
        ) : (
          <>
            <ResultComparisonPanel
              entries={legacyComparisonEntries}
              language={language}
              unavailableLabel={getCopy(language).common.unavailable}
            />
            <OutputSelectionPanel {...sectionProps} />
            <RunHistoryPanel {...sectionProps} />
            <DiagnosticsPanel {...sectionProps} />
          </>
        )}
        {actionError && (textGeneration || imageGeneration || audioGeneration?.view || videoGeneration) ? (
          <output role="alert">{actionError.message}</output>
        ) : null}
      </div>
      {canRun ? (
        <footer className="workflow-inspector-run-footer">
          <button
            className="workflow-primary-action"
            aria-disabled={
              disabled || running || Boolean(runDisabledReason) || actionInvoker.isPending(`run:${node.id}`)
            }
            aria-busy={actionInvoker.isPending(`run:${node.id}`)}
            disabled={disabled || running || Boolean(runDisabledReason) || actionInvoker.isPending(`run:${node.id}`)}
            onClick={() => void actionInvoker.invoke(`run:${node.id}`, () => nodeRunActions.run(node.id))}
            title={runDisabledReason}
            type="button"
          >
            <Play aria-hidden="true" size={14} />
            {copy.runCurrent}
          </button>
          {runDisabledReason ? <output className="workflow-run-disabled-reason">{runDisabledReason}</output> : null}
        </footer>
      ) : null}
    </section>
  )
}
