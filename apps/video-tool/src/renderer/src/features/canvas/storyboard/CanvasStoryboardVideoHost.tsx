import { storyboardContextErrorMessage } from '../../../../../shared/workbench/storyboardErrors'
import { findStoryboardInputEdge, type WorkflowDocument, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { cloneElement, isValidElement, type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { StoryboardMediaSource, StoryboardShotPreview } from '../../../../../shared/workbench/storyboardContracts'
import { CanvasComposerModalScope, ModalSurface } from '../../../components/ModalSurface'
import { ComposerPrompt } from '../../../components/generation/MediaComposer'
import { WorkflowNodeActionsProvider, useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { CanvasVideoOperationComposer } from '../components/CanvasVideoOperationComposer'
import { CanvasComposerReferences } from '../components/CanvasComposerReferences'
import type { ComposerInput } from '../components/canvasNodeComposerInputs'
import { useCanvasStoryboard, useStoryboardPreview } from './CanvasStoryboardContext'
import { flushFollowingStoryboardInput, storyboardCanvasGraphIdentity } from './storyboardCanvasSaveBarrier'
import { projectStoryboardVideoNode, storyboardVideoControlPatch } from './storyboardVideoProjection'

/** Canvas supplies host state/actions to the ordinary video composer for this real video node. */
export function CanvasStoryboardVideoHost({ node, disabled, submit, flushWorkflow, onError }: Readonly<{
  node: WorkflowVideoGenerationNode; disabled: boolean; submit: ReactNode
  flushWorkflow?: (() => Promise<WorkflowDocument>) | undefined; onError(message: string): void
}>) {
  const context = useCanvasStoryboard(), actions = useWorkflowNodeActions(node.id), zh = actions.language === 'zh'
  const edge = findStoryboardInputEdge(actions.workflow, node.id), binding = edge?.binding?.mode === 'storyboard_row' ? edge.binding : undefined
  const retained = node.data.storyboardInput?.retainedSnapshotId
  const owner = JSON.stringify([actions.workflow.id,node.id,retained,binding?.bookId,binding?.rowId])
  const latestOwner = useRef(owner); latestOwner.current = owner
  // Node actions expose a bounded input projection; the book host owns the full graph.
  const latestWorkflow = useRef(context?.workflow ?? actions.workflow); latestWorkflow.current = context?.workflow ?? actions.workflow
  const live = useStoryboardPreview(binding?.bookId, binding?.rowId, node.data.storyboardInput?.overrides, { workflowId: actions.workflow.id, nodeId: node.id })
  const [frozen, setFrozen] = useState<{ owner: string; preview: StoryboardShotPreview }>(), [frozenError, setFrozenError] = useState('')
  useEffect(() => {
    let alive = true
    setFrozenError('')
    if (retained && context) void context.api.previewCanvasStoryboardInput({ workflowId: actions.workflow.id, nodeId: node.id })
      .then(preview => { if (alive && latestOwner.current === owner) setFrozen({ owner, preview }) })
      .catch(cause => { if (alive) setFrozenError(storyboardContextErrorMessage(cause, actions.language)) })
    return () => { alive = false }
  }, [retained, context?.api, owner, actions.workflow.revision, node.data.storyboardInput?.overrides])
  const cached = useRef<{ owner: string; preview: StoryboardShotPreview } | undefined>(undefined)
  const next = retained ? frozen?.owner === owner ? frozen.preview : undefined : live.preview?.bookId === binding?.bookId && live.preview?.rowId === binding?.rowId ? live.preview : undefined
  if (next) cached.current = { owner, preview: next }
  const preview = next ?? (cached.current?.owner === owner ? cached.current.preview : undefined), projected = projectStoryboardVideoNode(node, preview)
  const [checking, setChecking] = useState(false), [media, setMedia] = useState<StoryboardMediaSource>()
  const pending = useRef(false), mediaTitle = useId(), reported = useRef('')
  useEffect(() => { setMedia(undefined) }, [owner])
  useEffect(() => {
    const error = retained ? frozenError : live.error
    if (error && reported.current !== error) { reported.current = error; onError(error) }
    if (!error) reported.current = ''
  }, [retained, frozenError, live.error, onError])
  const update = (patch: Partial<WorkflowVideoGenerationNode['data']>) => {
    if (!retained) actions.onUpdateVideo?.(node.id, storyboardVideoControlPatch(node, patch, preview))
    else if (preview?.requiresModelRebind && typeof patch.modelConfigId === 'string') actions.onUpdateVideo?.(node.id, { modelConfigId: patch.modelConfigId, storyboardInput: { ...node.data.storyboardInput, overrides: { configuration: { modelConfigId: patch.modelConfigId } } } })
  }
  const run = async () => {
    if (!context || pending.current || disabled) return
    pending.current = true; setChecking(true)
    try {
      await flushFollowingStoryboardInput(latestWorkflow.current, node.id)
      const acknowledged = flushWorkflow ? await flushWorkflow() : latestWorkflow.current
      if (latestOwner.current !== owner) return
      const graphIdentity = storyboardCanvasGraphIdentity(acknowledged)
      if (storyboardCanvasGraphIdentity(latestWorkflow.current) !== graphIdentity) throw new Error(zh ? '画板输入已变化，请重新检查后生成。' : 'Canvas inputs changed. Review and submit again.')
      const result = await context.api.preflightCanvasNodeGeneration({ workflowId: acknowledged.id, nodeId: node.id, expectedWorkflowRevision: acknowledged.revision })
      if (latestOwner.current !== owner) return
      if (storyboardCanvasGraphIdentity(latestWorkflow.current) !== graphIdentity || latestWorkflow.current.revision !== acknowledged.revision) throw new Error(zh ? '检查期间画板输入已变化，请重新检查后生成。' : 'Canvas inputs changed during preflight. Review and submit again.')
      if (!result.ok) { onError(result.diagnostics.map(item => item.message).join('\n') || (zh ? '请调整模型或参考素材后重试。' : 'Adjust the model or references and retry.')); return }
      actions.onRunNode(node.id)
    } catch (cause) { if (latestOwner.current === owner) onError(cause instanceof Error && !('code' in cause) ? cause.message : storyboardContextErrorMessage(cause, actions.language)) }
    finally { pending.current = false; if (latestOwner.current === owner) setChecking(false) }
  }
  const materials: ComposerInput[] = (preview?.references ?? []).map(ref => ({ id: [ref.cellId,ref.slotId,ref.versionId].join(':'), mode: undefined, kind: ref.source.mediaKind === 'image' ? 'Image' : ref.source.mediaKind === 'video' ? 'Video' : 'Audio', label: ref.source.name, ...(ref.source.previewUrl ? {previewUrl:ref.source.previewUrl} : {}), ...(ref.source.availability !== 'available' ? { unavailable: zh ? '原件缺失' : 'Original unavailable' } : {}) }))
  const normalSubmit = isValidElement(submit) && (submit.props as { status?: string }).status === 'run' ? cloneElement(submit as ReactElement<{ disabled?: boolean; reason?: string; onClick?: () => void }>, { disabled: disabled || checking || actions.mutationsDisabled, reason: checking ? (zh ? '正在检查输入…' : 'Checking inputs…') : '', onClick: () => { void run() } }) : submit
  return <CanvasComposerModalScope enabled>
    <WorkflowNodeActionsProvider value={{ ...actions,onUpdateVideo: (id,patch) => id === node.id ? update(patch) : actions.onUpdateVideo?.(id,patch) }}>
      <CanvasVideoOperationComposer node={projected} disabled={disabled || checking || Boolean(retained && !preview?.requiresModelRebind)} fixedMode onError={onError} submit={normalSubmit}
        prompt={<ComposerPrompt variant="canvas" aria-label={zh ? '提示词' : 'Prompt'} value={projected.data.prompt ?? ''} disabled={disabled || checking || Boolean(retained)} onChange={event => update({ prompt: event.currentTarget.value })} onKeyDown={event => { if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault();void run() } }} />}
        references={<CanvasComposerReferences node={projected} disabled={disabled || checking || Boolean(retained)} prefixInputs={materials} onPreviewInput={id=>{const ref=preview?.references.find(ref=>[ref.cellId,ref.slotId,ref.versionId].join(':')===id);if(ref)setMedia(ref.source)}} />} />
    </WorkflowNodeActionsProvider>
    <ModalSurface open={Boolean(media)} portal labelledBy={mediaTitle} backdropClassName="modal-backdrop" surfaceClassName="storyboard-recipe-dialog storyboard-readonly-preview nodrag nopan" onClose={() => setMedia(undefined)}><h2 id={mediaTitle}>{media?.name}</h2>{media?.previewUrl ? media.mediaKind === 'image' ? <img src={media.previewUrl} alt={media.name} /> : media.mediaKind === 'video' ? <video src={media.previewUrl} controls /> : <audio src={media.previewUrl} controls /> : <p>{zh ? '原件暂不可读' : 'Original unavailable'}</p>}<button type="button" onClick={() => setMedia(undefined)}>{zh ? '关闭' : 'Close'}</button></ModalSurface>
  </CanvasComposerModalScope>
}
