import { reduceCanvasOperations, sanitizeEditSequenceOutputIntent, validateWorkflowConnection, type LocalMediaRecipe, type WorkflowDocument } from '@hoodmagic/video-core'
import { type ReactNode, useCallback, useEffect, useMemo, useState, useContext, useRef } from 'react'

import { VideoEditingNavigation } from '../../videoEditing/VideoEditingNavigation'
import type { CanvasLocalMediaIpcApi } from '../../../../../shared/ipc/canvasLocalMedia'
import { sequenceHistoryPatch, type WorkflowHistory } from '../../../workflow/history'
import { avSourceForTrack, canvasAvBlocker, canvasAvTimeline, isCanvasAvTrack } from '../../../workflow/canvasAvRoutes'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import { CanvasCommandOutcomeUnknownError, CanvasCommandRejectedError } from '../application/CanvasCommandClient'
import { canvasSequenceCanAdopt } from '../application/canvasSequenceCanAdopt'
import type { SequenceCommandEdit, SequencePatch } from '../application/sequenceEditorModel'
import type { CanvasSurfaceFoundation } from '../hooks/useCanvasSurfaceFoundation'
import type { CanvasSurfaceDocumentView } from '../hooks/useCanvasSurfaceDocumentView'
import { SequenceConnectedSources, type ConnectedSequenceSource } from './SequenceConnectedSources'
import { SequenceEditor } from './SequenceEditor'
import { SequenceOutputControls, type RoutedSequenceOutput } from './SequenceOutputControls'
import { SequenceNodeContext } from './SequenceNode'
import { controlledSequencePlaybackSources } from './sequencePlaybackModel'
import './canvas-sequence.css'

type Target = Readonly<{ workflowId: string; nodeId: string; sequenceId: string; opener: HTMLElement }>
type Props = Readonly<{
  workflow: WorkflowDocument
  workspaceItemId?: string
  history: WorkflowHistory
  foundation: CanvasSurfaceFoundation
  documentView: CanvasSurfaceDocumentView
  mediaApi?: CanvasLocalMediaIpcApi
  onSaveRecipe?: (nodeId: string, recipe: LocalMediaRecipe) => boolean
  disabled: boolean
  children: ReactNode
}>

const isPatchBatch = (edit: SequenceCommandEdit | readonly SequenceCommandEdit[]): edit is readonly SequenceCommandEdit[] =>
  Array.isArray(edit)

const sequenceHistoryTarget = (history: WorkflowHistory, direction: 'undo' | 'redo', nodeId: string): boolean =>
  sequenceHistoryPatch(history, direction)?.nodeId === nodeId

export const CanvasSequenceHost = ({ workflow, workspaceItemId, history, foundation, documentView, mediaApi, disabled, children, onSaveRecipe }: Props) => {
  const editing = useContext(VideoEditingNavigation)
  const opening = useRef(false)
  const [target, setTarget] = useState<Target>()
  const { historyRef, language, canvasElementRef, persistence, persistenceRef, persistenceActions } = foundation
  const open = useCallback((nodeId: string, opener: HTMLElement) => {
    if (disabled) return
    const current = historyRef.current.present
    const node = current.nodes.find(candidate => candidate.id === nodeId)
    if (node?.type !== 'edit_sequence') return
    if (node.data.editProjectId || (editing?.canAdoptLegacy && workspaceItemId && canvasSequenceCanAdopt(current, nodeId))) {
      if (!editing || !workspaceItemId || opening.current) return
      opening.current = true
      const navigate = (editProjectId: string) => editing.open({ source: 'canvas', editProjectId, workspaceItemId,
        workflowId: current.id, workflowOwnerId: current.projectId, nodeId })
      const openNative = async () => {
        if (node.data.editProjectId) {
          await navigate(node.data.editProjectId)
          return
        }
        await persistenceActions.autosave.flush()
        const saved = historyRef.current.present
        const candidate = saved.nodes.find(item => item.id === nodeId)
        if (saved.id !== current.id || saved.projectId !== current.projectId || candidate?.type !== 'edit_sequence' || candidate.data.sequence.id !== node.data.sequence.id ||
          !canvasSequenceCanAdopt(saved, nodeId) || persistenceRef.current.status !== 'idle' || persistenceRef.current.acknowledgedRevision !== saved.revision)
          throw Error(language === 'zh' ? '时间轴或画布已更改，请从当前节点重新打开。' : 'The timeline or Canvas changed. Reopen from the current node.')
        const project = await editing.api.adoptCanvasEditProject({ workflowId: saved.id, nodeId, expectedGraphRevision: saved.revision })
        if (project.canvas?.workflowId !== saved.id || project.canvas.workflowOwnerId !== saved.projectId || project.canvas.nodeId !== nodeId)
          throw Error('edit_project_identity_mismatch')
        const latest = historyRef.current.present
        if (latest.id === saved.id && latest.projectId === saved.projectId && opener.isConnected && !opener.closest('[hidden], [inert]'))
          await navigate(project.id)
      }
      void openNative().catch(error => editing.onError(error instanceof Error ? error.message : String(error)))
        .finally(() => { opening.current = false })
      return
    }
    setTarget({ workflowId: current.id, nodeId, sequenceId: node.data.sequence.id, opener })
  }, [disabled, editing, historyRef, language, persistenceActions, persistenceRef, workspaceItemId])
  const context = useMemo(() => ({ language, open, workflow, disabled, canAdopt: Boolean(workspaceItemId && editing?.canAdoptLegacy) }), [language, open, workflow, disabled, editing, workspaceItemId])
  const close = useCallback(() => {
    setTarget(undefined)
    if (target?.opener.isConnected) target.opener.focus({ preventScroll: true })
    else canvasElementRef.current?.focus({ preventScroll: true })
  }, [canvasElementRef, target])
  const node = target?.workflowId === workflow.id ? workflow.nodes.find(candidate => candidate.id === target.nodeId) : undefined
  const sequenceNode = node?.type === 'edit_sequence' && !node.data.editProjectId && node.data.sequence.id === target?.sequenceId ? node : undefined
  useEffect(() => { if (target && !sequenceNode) close() }, [close, sequenceNode, target])
  const getPlayback = mediaApi?.getCanvasSequencePlayback
  const sequence = sequenceNode?.data.sequence
  const canResolvePlayback = !disabled && persistence.status === 'idle' && persistence.acknowledgedRevision === workflow.revision
  const playbackRequest = useMemo(() => target && sequence && canResolvePlayback && getPlayback ? {
    workflowId: target.workflowId,
    sequenceNodeId: target.nodeId,
    expectedGraphRevision: workflow.revision,
    expectedSequenceRevision: sequence.revision,
  } : undefined, [target, sequence?.revision, workflow.revision, canResolvePlayback, getPlayback])
  const [resolvedPlayback, setResolvedPlayback] = useState<{
    request: NonNullable<typeof playbackRequest>
    sources: Awaited<ReturnType<NonNullable<typeof getPlayback>>>['sources']
  }>()
  useEffect(() => {
    if (!getPlayback || !playbackRequest) return
    let active = true
    void getPlayback(playbackRequest).then(({ sources }) => {
      if (active) setResolvedPlayback({ request: playbackRequest, sources })
    }).catch(() => {
      if (active) setResolvedPlayback({ request: playbackRequest, sources: [] })
    })
    return () => { active = false }
  }, [getPlayback, playbackRequest])
  const playbackSources = useMemo(() => sequence && resolvedPlayback && resolvedPlayback.request === playbackRequest
    ? controlledSequencePlaybackSources(sequence, resolvedPlayback.sources)
    : undefined, [playbackRequest, resolvedPlayback, sequence])

  const verifyTarget = () => {
    const current = historyRef.current.present
    const latest = current.nodes.find(candidate => candidate.id === target?.nodeId)
    if (disabled || persistenceRef.current.acknowledgedRevision !== current.revision || persistenceRef.current.status !== 'idle' || current.id !== target?.workflowId ||
      latest?.type !== 'edit_sequence' || latest.data.editProjectId || latest.data.sequence.id !== target.sequenceId) {
      throw new Error(language === 'zh' ? '时间轴已更改或正在保存。请检查当前版本。' : 'The timeline changed or is still saving. Check the current revision.')
    }
    return { current, latest }
  }
  const save = async () => {
    try { await persistenceActions.autosave.flush() }
    catch (error) {
      if (error instanceof CanvasCommandOutcomeUnknownError || persistenceActions.canvasCommandClient.exportPendingCommand()) {
        throw new Error(language === 'zh' ? '尚未确认时间轴是否保存。请在画板保存状态中核对原命令。' : 'Timeline save is unconfirmed. Check the original command from the Canvas save status.')
      }
      if (error instanceof CanvasCommandRejectedError && persistenceRef.current.status !== 'conflict') {
        persistenceActions.autosave.reportConflict(new Error('Stale workflow revision: timeline command was rejected.'))
      }
      throw new Error(language === 'zh' ? '时间轴未保存。请重新加载画板以查看已保存的版本。' : 'Timeline was not saved. Reload the Canvas to see the saved revision.')
    }
  }

  const connected = useMemo(() => {
    if (!sequenceNode) return []
    const sourceIds = new Set(workflow.edges.filter(edge => edge.targetNodeId === sequenceNode.id && edge.targetHandle === 'sequenceMedia').map(edge => edge.sourceNodeId))
    return workflow.nodes.flatMap((candidate): ConnectedSequenceSource[] => {
      const kind = candidate.type === 'video_asset' ? 'video' : candidate.type === 'image_asset' ? 'image' : candidate.type === 'audio_asset' ? 'audio' : undefined
      return kind && sourceIds.has(candidate.id) ? [{ id: candidate.id, kind, label: canvasNodeDisplayLabel(candidate, language) }] : []
    })
  }, [language, sequenceNode, workflow.edges, workflow.nodes])
  const outputSources = useMemo(() => {
    const sources = new Map<string, RoutedSequenceOutput>()
    for (const edge of workflow.edges) {
      if (!sequenceNode || edge.targetNodeId !== sequenceNode.id || !isCanvasAvTrack(edge.targetHandle) ||
        edge.sourceHandle !== avSourceForTrack[edge.targetHandle] || !validateWorkflowConnection(workflow, edge).ok) continue
      const source = workflow.nodes.find(candidate => candidate.id === edge.sourceNodeId)
      if (source?.type !== 'local_media_recipe' || source.data.recipe.kind !== 'separate_av') continue
      const previous = sources.get(source.id)
      sources.set(source.id, { nodeId: source.id, label: canvasNodeDisplayLabel(source, language),
        ports: [...new Set([...(previous?.ports ?? []), edge.sourceHandle])] })
    }
    return [...sources.values()]
  }, [language, sequenceNode, workflow])
  const routes = sequenceNode && canvasAvTimeline(workflow, sequenceNode.id)
  const film = routes?.routes.length ? routes : undefined
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const filmHint = film && !film.hasFrozenInputs && (!film.ready ? canvasAvBlocker('workflow_av_track_routes_invalid', language)
    : film.nonempty ? canvasAvBlocker('workflow_av_timeline_not_empty', language)
    : film.outputs.length ? t('Routed inputs are placed at render time. Run the linked Film output recipe.', '连线输入将在渲染时临时放入。请执行已连接的成片输出配方。')
    : t('Keep the timeline empty and add a Film output recipe to render the routed inputs.', '请保持时间轴为空，并添加成片输出配方来渲染连线输入。'))
  const resolveSource = mediaApi?.getCanvasSequenceSource
  const getOutput = mediaApi?.getCanvasSequenceOutput
  const onPatch = async (expectedSequenceRevision: number, edit: SequenceCommandEdit | readonly SequenceCommandEdit[]) => {
    const { current, latest } = verifyTarget()
    if (latest.data.sequence.revision !== expectedSequenceRevision) {
      throw new Error(language === 'zh' ? '时间轴版本已更改，未应用此次修改。' : 'The timeline revision changed. This edit was not applied.')
    }
    const patch: SequencePatch = { type: 'sequence_patch', nodeId: latest.id, expectedSequenceRevision, edits: isPatchBatch(edit) ? edit : [edit] }
    const intent = sanitizeEditSequenceOutputIntent(patch.edits)?.[0]
    if (intent) {
      const selections = 'outputInsert' in intent
        ? intent.outputInsert.map(item => ({ nodeId: item.nodeId, operationId: item.operationId }))
        : intent.outputAdopt.map(item => ({ operationId: item.operationId,
          nodeId: latest.data.sequence.tracks.flatMap(track => track.clips).find(clip => clip.id === item.clipId)?.source.nodeId }))
      const selectedRuns = new Map(selections.map(selection => [selection.nodeId, selection.operationId]))
      const stillCurrent = await Promise.all([...selectedRuns].map(async ([nodeId, operationId]) => {
        if (!getOutput || !nodeId) return false
        const receipt = await getOutput({ workflowId: current.id, nodeId })
        return receipt?.state === 'succeeded' && receipt.current === true && receipt.operationId === operationId &&
          receipt.nodeId === nodeId && receipt.workflowId === current.id
      })).catch(() => [false])
      if (!stillCurrent.every(Boolean)) throw new Error(t('The current output could not be confirmed. Refresh the recipe output.', '无法确认当前产物，请刷新配方产物。'))
      try { await persistenceActions.submitSequenceOutput(current, patch) }
      catch (error) {
        if (error instanceof CanvasCommandOutcomeUnknownError || persistenceActions.canvasCommandClient.exportPendingCommand()) {
          throw new Error(t('Timeline save is unconfirmed. Check the original command from the Canvas save status.', '尚未确认时间轴是否保存。请在画板保存状态中核对原命令。'))
        }
        if (error instanceof CanvasCommandRejectedError) {
          const issue = error.rejection.sequenceIssue
          if (issue?.startsWith('sequence_output_too_short')) throw new Error(t('The current output cannot cover the selected source range.', '当前产物无法覆盖所选片段的源范围。'))
          if (issue === 'sequence_output_stale') throw new Error(t('This run is stale. Run the separation recipe again and refresh the output.', '此次运行已过期。请重新执行音画分离配方并刷新产物。'))
          if (issue === 'sequence_output_no_audio_track') throw new Error(t('This run produced no audio track.', '本次运行未生成音轨。'))
          throw new Error(t('The output could not be applied. Refresh the recipe output and check the routed track.', '无法应用产物。请刷新配方产物并检查轨道连线。'))
        }
        throw new Error(t('The timeline changed or is still saving. Check the current revision.', '时间轴已更改或正在保存。请检查当前版本。'))
      }
      return
    }
    const operations = [patch]
    if (!documentView.commitDocument(reduceCanvasOperations(current, operations).workflow, operations)) {
      throw new Error(language === 'zh' ? '未应用时间轴修改。' : 'The timeline edit was not applied.')
    }
    await save()
  }

  return <SequenceNodeContext.Provider value={context}>
    {children}
    {sequenceNode && <SequenceEditor key={`${workflow.id}:${sequenceNode.id}:${sequenceNode.data.sequence.id}`}
      name={sequenceNode.data.name} sequence={sequenceNode.data.sequence} language={language}
      disabled={disabled || persistence.status !== 'idle'}
      sourceName={id => {
        const source = workflow.nodes.find(candidate => candidate.id === id)
        return source && canvasNodeDisplayLabel(source, language)
      }}
      playbackSources={playbackSources}
      canUndo={sequenceHistoryTarget(history, 'undo', sequenceNode.id)}
      canRedo={sequenceHistoryTarget(history, 'redo', sequenceNode.id)}
      onClose={close}
      {...(mediaApi && typeof mediaApi.startCanvasLocalMedia === 'function' && typeof mediaApi.getCanvasLocalMedia === 'function' && typeof mediaApi.cancelCanvasLocalMedia === 'function' ? {
        renderTarget: { ...(filmHint ? { filmHint } : {}), api: mediaApi, workflowId: workflow.id, nodeId: sequenceNode.id, sequenceId: sequenceNode.data.sequence.id,
          ...(onSaveRecipe && !film?.outputs.length ? { saveRecipe: (recipe: LocalMediaRecipe) => {
            const { latest } = verifyTarget()
            return onSaveRecipe(latest.id, recipe)
          } } : {}),
          getRevisions: () => {
            const { current, latest } = verifyTarget()
            return { graphRevision: current.revision, sequenceRevision: latest.data.sequence.revision }
          },
        },
      } : {})}
      sourceControls={!film && resolveSource && connected.length ? cursor => <SequenceConnectedSources
        sources={connected} sequence={sequenceNode.data.sequence} cursor={cursor} language={language}
        disabled={disabled || persistence.status !== 'idle'} onInsert={onPatch}
        resolve={async nodeId => {
          const { current, latest } = verifyTarget()
          return resolveSource({ workflowId: current.id, nodeId, sequenceNodeId: latest.id, expectedGraphRevision: current.revision })
        }} /> : undefined}
      {...(getOutput && outputSources.length ? { outputControls: state => <SequenceOutputControls
        {...state} sources={outputSources} language={language} sequence={sequenceNode.data.sequence}
        workflowId={workflow.id} graphRevision={workflow.revision} getReceipt={getOutput} /> } : {})}
      onPatch={onPatch}
      onHistory={async direction => {
        const { latest } = verifyTarget()
        if (!sequenceHistoryTarget(historyRef.current, direction, latest.id)) return
        documentView[direction]()
        await save()
      }} />}
  </SequenceNodeContext.Provider>
}
