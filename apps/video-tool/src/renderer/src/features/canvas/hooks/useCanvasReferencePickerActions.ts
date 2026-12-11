import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetItem, AssetType, WorkflowDocument, WorkflowOutputSelection } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  WorkflowImageModelOption,
  WorkflowVideoModelOption,
} from '../../../components/workflow/workflowNodeModels'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { ReferencePickerTargetHandle } from '../../../workflow/canvasReferencePickerModel'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import type { VideoToolApi } from '../../../../../shared/video'
import { CanvasCommandClient, deriveCanvasOperations } from '../application/CanvasCommandClient'
import { bindCanvasMaterials, canvasMaterialContext, type CanvasMaterialTarget } from '../application/canvasMaterialBinding'
import {
  captureCanvasAudioVideoReferenceIntent,
  isCurrentCanvasAudioVideoReferenceIntent,
  type CanvasAudioVideoReferenceIntent,
} from '../application/canvasAudioVideoReferenceIntent'
import { canvasPickBinding, pickCanvasNode } from '../application/canvasNodePicking'
import { pickCanvasAudioVideoNode } from '../application/canvasAudioVideoNodePicking'
import { removeWorkflowEdges } from '../../../workflow/canvasModel'
import { isCanvasPrimaryVideoEdge } from '../../../workflow/canvasPrimaryVideoSource'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'

type Options = {
  api: Pick<VideoToolApi, 'applyCanvasCommand'> & Partial<Pick<VideoToolApi, 'prepareCanvasNodePickBinding'>>
  publishHistory(history: WorkflowHistory): void
  synchronizeAuthoritativeWorkflow(workflow: WorkflowDocument): unknown
  audioModelOptions?: import('../../../workflow/canvasConnectionFeedback').CanvasConnectionCapabilities['audioModels']
  textModelOptions?: import('../../../workflow/canvasConnectionFeedback').CanvasConnectionCapabilities['textModels']
  assetsRef: RefObject<readonly AssetItem[]>
  canvasElementRef: RefObject<HTMLDivElement | null>
  closeCanvasMenu(): void
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  mutationsDisabled: boolean
  onError(message: string): void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  workflow: WorkflowDocument
  videoModelOptions?: readonly WorkflowVideoModelOption[]
  imageModelOptions?: readonly WorkflowImageModelOption[]
  runningNodeIds?: ReadonlySet<string>
  getSelection?: (nodeId: string) => WorkflowOutputSelection | undefined
  flushWorkflow?: () => Promise<WorkflowDocument>
  refreshAssets?: () => Promise<unknown>
}
type PickSession = {
  token: number
  targetNodeId: string
  targetHandle: ReferencePickerTargetHandle
  mediaType: AssetType
  purpose?: CanvasMaterialTarget | undefined
  workflowId: string
  projectId: string
  context: string
  capabilities: string
  opener: HTMLElement
  canRestoreFocus?: () => boolean
  audioVideoIntent?: CanvasAudioVideoReferenceIntent
}
/** A Canvas-only selection session. It never imports a library item or creates a node. */
export function useCanvasReferencePickerActions(options: Options) {
  const { historyRef, canvasElementRef, languageRef, persistenceRef, workflow } = options
  const [session, setSession] = useState<PickSession>()
  const mounted = useRef(true)
  const live = useRef<PickSession | undefined>(undefined)
  const serial = useRef(0)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const capabilityKey = JSON.stringify([
    options.imageModelOptions,
    options.videoModelOptions,
    options.audioModelOptions,
    options.textModelOptions,
  ])
  const unresolved = useRef<
    { client: CanvasCommandClient; workflow: WorkflowDocument; base: WorkflowDocument } | undefined
  >(undefined)
  const latest = useRef(options)
  latest.current = options
  const closeReferencePicker = useCallback(
    (config = { restoreFocus: true }) => {
      const old = live.current
      live.current = undefined
      setSession(undefined)
      setError('')
      serial.current++
      if (config.restoreFocus && old && (!old.canRestoreFocus || old.canRestoreFocus())) {
        const focus = old.opener.isConnected ? old.opener : canvasElementRef.current
        focus?.focus({ preventScroll: true })
      }
    },
    [canvasElementRef],
  )
  const valid = (captured: PickSession) => {
    const current = historyRef.current.present,
      target = current.nodes.find((n) => n.id === captured.targetNodeId)
    return (
      live.current?.token === captured.token &&
      current.id === captured.workflowId &&
      current.projectId === captured.projectId &&
      target &&
      canvasMaterialContext(target) === captured.context &&
      (!captured.audioVideoIntent || isCurrentCanvasAudioVideoReferenceIntent(current, captured.audioVideoIntent)) &&
      persistenceRef.current.status !== 'conflict' &&
      !latest.current.mutationsDisabled &&
      !latest.current.runningNodeIds?.has(captured.targetNodeId) &&
      JSON.stringify([
        latest.current.imageModelOptions,
        latest.current.videoModelOptions,
        latest.current.audioModelOptions,
        latest.current.textModelOptions,
      ]) === captured.capabilities
    )
  }
  const openContextPickerForNode = useCallback(
    (
      targetNodeId: string,
      targetHandle: ReferencePickerTargetHandle,
      mediaType: AssetType,
      opener: HTMLElement,
      purpose?: CanvasMaterialTarget,
      canRestoreFocus?: () => boolean,
    ) => {
      const o = latest.current,
        current = historyRef.current.present,
        target = current.nodes.find((n) => n.id === targetNodeId)
      if (
        o.mutationsDisabled ||
        o.runningNodeIds?.has(targetNodeId) ||
        persistenceRef.current.status === 'conflict' ||
        !target ||
        !['image_generation', 'video_generation', 'audio_generation', 'text_generation'].includes(target.type)
      )
        return false
      if (target.type === 'video_generation' && target.data.generationMode === 'text_only') return false
      let audioVideoIntent: CanvasAudioVideoReferenceIntent | undefined
      try {
        audioVideoIntent = captureCanvasAudioVideoReferenceIntent(current, targetNodeId)
        if (audioVideoIntent && (mediaType !== 'Video' || targetHandle !== 'referenceVideos')) return false
      } catch (cause) {
        o.onError(cause instanceof Error ? cause.message : '无法选择视频 / Cannot select video')
        return false
      }
      o.closeCanvasMenu()
      const next: PickSession = {
        token: ++serial.current,
        targetNodeId,
        targetHandle,
        mediaType,
        purpose,
        workflowId: current.id,
        projectId: current.projectId,
        context: canvasMaterialContext(target),
        capabilities: JSON.stringify([
          o.imageModelOptions,
          o.videoModelOptions,
          o.audioModelOptions,
          o.textModelOptions,
        ]),
        opener,
        ...(audioVideoIntent ? { audioVideoIntent } : {}),
        ...(canRestoreFocus ? { canRestoreFocus } : {}),
      }
      live.current = next
      setSession(next)
      setError('')
      canvasElementRef.current?.focus({ preventScroll: true })
      return true
    },
    [historyRef, persistenceRef, canvasElementRef],
  )
  const transact = async (
    base: WorkflowDocument,
    result: { workflow: WorkflowDocument; operations: readonly import('@hoodmagic/video-core').CanvasOperation[] },
  ) => {
    const o = latest.current
    const existing = unresolved.current
    const transaction = existing ?? {
      client: new CanvasCommandClient(o.api, base, () => `canvas-pick:${crypto.randomUUID()}`),
      workflow: result.workflow,
      base,
    }
    if (!existing) transaction.client.stage(base, result.workflow, result.operations)
    unresolved.current = transaction
    try {
      const saved = await transaction.client.save(transaction.workflow, transaction.base.revision)
      unresolved.current = undefined
      const current = historyRef.current
      if (!mounted.current || current.present.id !== base.id || current.present.projectId !== base.projectId) return
      // Events may have already published this receipt. Never add another undo item or roll back newer work.
      if (current.present.revision >= saved.revision) return
      if (
        JSON.stringify(current.present.nodes) !== JSON.stringify(base.nodes) ||
        JSON.stringify(current.present.edges) !== JSON.stringify(base.edges)
      )
        return
      // This fallback runs when the IPC reply wins the document-event race.
      // Main has already reserved the returned node IDs, exactly as in the
      // canvas-pick event path; redo must restore them rather than add them anew.
      const operations = deriveCanvasOperations(current.present, saved).map((operation) =>
        operation.type === 'add_nodes' ? { ...operation, type: 'restore_nodes' as const } : operation,
      )
      o.publishHistory(commitHistory(current, saved, operations))
      o.synchronizeAuthoritativeWorkflow(saved)
    } catch (cause) {
      if (!transaction.client.exportPendingCommand()) unresolved.current = undefined
      throw cause
    }
  }
  const handleCanvasNodePick = async (sourceNodeId: string, expectedToken?: number) => {
    const captured = live.current
    if (!captured || busy.current || (expectedToken !== undefined && captured.token !== expectedToken)) return
    if (!valid(captured)) {
      closeReferencePicker({ restoreFocus: false })
      return
    }
    // Pin the clicked output before flush can yield to a version switch.
    const selected = latest.current.getSelection?.(sourceNodeId)
    const source = historyRef.current.present.nodes.find((n) => n.id === sourceNodeId)
    const selection = selected
      ? structuredClone(selected)
      : source && (source.type === 'image_generation' || source.type === 'video_generation')
        ? structuredClone(source.data.selection)
        : undefined
    busy.current = true
    setPending(true)
    setError('')
    try {
      const o = latest.current
      const retry = unresolved.current
      if (retry) {
        await transact(retry.base, { workflow: retry.workflow, operations: [] })
        if (captured.audioVideoIntent && live.current?.token === captured.token) closeReferencePicker()
        return
      }
      const origin = historyRef.current.present
      const legacy = source?.type === 'video_result' || (source?.type === 'image_result' && !('binding' in source.data))
      const binding =
        legacy && o.api.prepareCanvasNodePickBinding
          ? await o.api.prepareCanvasNodePickBinding({
              workspaceItemId: origin.projectId,
              workflowId: origin.id,
              nodeId: source.id,
              expectedGraphRevision: origin.revision,
            })
          : source
            ? canvasPickBinding(source, selection)
            : undefined
      if (!valid(captured)) return
      if (o.flushWorkflow) await o.flushWorkflow()
      if (!valid(captured)) return
      const base = historyRef.current.present
      const pick = captured.audioVideoIntent ? pickCanvasAudioVideoNode : pickCanvasNode
      const result = pick(
        base,
        { ...captured, sourceNodeId, ...(captured.audioVideoIntent?.replaceEdgeId ? { replaceEdgeId: captured.audioVideoIntent.replaceEdgeId } : {}) },
        {
          imageModels: o.imageModelOptions ?? [],
          videoModels: o.videoModelOptions ?? [],
          audioModels: o.audioModelOptions ?? [],
          textModels: o.textModelOptions ?? [],
        },
        selection,
        binding,
      )
      if (result.operations.length) await transact(base, result)
      // The committed edge intentionally changes the captured reference context.
      // A single-video pick is complete; never leave the Canvas in picking mode.
      if (captured.audioVideoIntent && live.current?.token === captured.token) {
        closeReferencePicker()
        return
      }
      if (!valid(captured)) return
      if (captured.purpose && captured.purpose !== 'reference') closeReferencePicker()
    } catch (cause) {
      if (valid(captured)) setError(cause instanceof Error ? cause.message : '无法选择 / Cannot select')
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  const bindCanvasAudioVideoReference = async (asset: AssetItem, intent: CanvasAudioVideoReferenceIntent, selectionIsCurrent?: () => boolean): Promise<boolean> => {
    const current = historyRef.current.present
    const canApply = () => mounted.current && (!selectionIsCurrent || selectionIsCurrent()) && !latest.current.mutationsDisabled &&
      !latest.current.runningNodeIds?.has(intent.nodeId) && persistenceRef.current.status !== 'conflict' &&
      isCurrentCanvasAudioVideoReferenceIntent(historyRef.current.present, intent)
    if (busy.current || !canApply()) return false
    busy.current = true
    setPending(true)
    try {
      const retry = unresolved.current
      if (retry) {
        // Resolve the original command before considering any new selection.
        // Returning false keeps this picker from presenting the new asset as accepted.
        await transact(retry.base, { workflow: retry.workflow, operations: [] })
        return false
      }
      if (latest.current.flushWorkflow) await latest.current.flushWorkflow()
      if (!canApply()) return false
      // The specialized audio upload returns its imported asset directly. Refresh
      // the shared list before publishing its node so status reconciliation sees
      // the same original. A late refresh must still belong to this selection.
      if (latest.current.refreshAssets) await latest.current.refreshAssets()
      if (!canApply()) return false
      const base = historyRef.current.present
      const result = bindCanvasMaterials(base, intent.nodeId, [asset], 'reference', intent.replaceEdgeId)
      await transact(base, { workflow: result.next, operations: result.operations })
      return mounted.current && historyRef.current.present.id === current.id && historyRef.current.present.projectId === current.projectId
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  const removeCanvasReference = async (edgeId: string) => {
    const o = latest.current,
      current = historyRef.current.present,
      edge = current.edges.find((e) => e.id === edgeId)
    if (
      busy.current ||
      o.mutationsDisabled ||
      persistenceRef.current.status === 'conflict' ||
      !edge ||
      o.runningNodeIds?.has(edge.targetNodeId)
    )
      return
    busy.current = true
    setPending(true)
    try {
      const retry = unresolved.current
      if (retry) {
        await transact(retry.base, { workflow: retry.workflow, operations: [] })
        return
      }
      if (o.flushWorkflow) await o.flushWorkflow()
      const base = historyRef.current.present
      if (base.id !== current.id || base.projectId !== current.projectId) return
      const originTarget = current.nodes.find((node) => node.id === edge.targetNodeId)
      const target = base.nodes.find((node) => node.id === edge.targetNodeId)
      if (
        !originTarget ||
        !target ||
        canvasMaterialContext(originTarget) !== canvasMaterialContext(target) ||
        latest.current.mutationsDisabled ||
        latest.current.runningNodeIds?.has(edge.targetNodeId) ||
        JSON.stringify(base.edges.find((candidate) => candidate.id === edgeId)) !== JSON.stringify(edge)
      )
        return
      let next = removeWorkflowEdges(base, [edgeId])
      next = {
        ...next,
        nodes: next.nodes.map((node) => {
          if (node.id !== edge.targetNodeId || node.type !== 'video_generation') return node
          const slots = node.data.frameInputs?.slots.filter((slot) => slot.edgeId !== edgeId)
          const primary = isCanvasPrimaryVideoEdge(base, node, edge)
          const { sourceAsset, primarySource, primarySourceNodeId, ...data } = node.data
          return {
            ...node,
            data: {
              ...(primary ? data : node.data),
              ...(slots ? { frameInputs: { version: 1 as const, slots } } : {}),
            },
          }
        }),
      }
      await transact(base, { workflow: next, operations: deriveCanvasOperations(base, next) })
    } catch (cause) {
      o.onError(cause instanceof Error ? cause.message : '无法移除 / Cannot remove')
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  useEffect(() => {
    if (session && !valid(session)) closeReferencePicker({ restoreFocus: false })
  }, [workflow, options.mutationsDisabled, options.runningNodeIds, capabilityKey, session, closeReferencePicker])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      live.current = undefined
    }
  }, [])
  return {
    bindCanvasAudioVideoReference,
    removeCanvasReference,
    openContextPickerForNode,
    openInspectorReferencePicker: openContextPickerForNode,
    closeReferencePicker,
    handleCanvasNodePick,
    referencePickerIntent: session,
    referencePickerCurrentCount: session
      ? workflow.edges.filter(
          (e) =>
            e.targetNodeId === session.targetNodeId &&
            (session.purpose && session.purpose !== 'reference'
              ? e.targetHandle === session.targetHandle
              : ['referenceImages', 'referenceVideos', 'referenceAudios', ...(workflow.nodes.some(n => n.id === session.targetNodeId && n.type === 'text_generation') ? ['prompt'] : [])].includes(e.targetHandle)),
        ).length
      : 0,
    nodePickPending: pending,
    nodePickError: error,
    language: languageRef.current,
  }
}
