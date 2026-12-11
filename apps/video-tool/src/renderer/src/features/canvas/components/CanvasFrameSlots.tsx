import type {
  AssetItem,
  WorkflowFrameInput,
  WorkflowFrameRole,
  WorkflowImportedResultRef,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { workflowFrameRoles } from '@hoodmagic/video-core'
import { ArrowLeftRight, Plus, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { ImportedResultPreview, ImportedResultSummary } from '../../../../../shared/workbench/importedResults'
import { getVideoToolApi } from '../../../api'
import { MaterialPreview } from '../../../components/generation/ComposerMaterialStack'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'

import {
  type CanvasFrameImportedPreviews,
  type CanvasFramePreviewStates,


  canvasFrameImportedPreviewKey,
  legacyCanvasFrameSelections,
  selectedCanvasFrameInputs,
} from './canvasFrameSources'
import './canvas-frames.css'

type FrameImportHistory = {
  scope: string
  status: 'loading' | 'ready' | 'failed'
  snapshots: readonly ImportedResultSummary[]
  previews: CanvasFrameImportedPreviews
  previewStates: CanvasFramePreviewStates
}
type FrameImportScope = {
  owner: string
  workflowId: string
  sources: readonly { edgeId: string; nodeId: string; kind?: string; reference?: WorkflowImportedResultRef }[]
}

export function CanvasFrameSlots({
  node,
  assets = [],
  disabled = false,
}: {
  node: WorkflowVideoGenerationNode
  assets?: readonly AssetItem[]
  disabled?: boolean
}) {
  const actions = useWorkflowNodeActions(node.id)
  const chinese = actions.language === 'zh'
  const workflow = actions.workflow
  const owner = JSON.stringify([workflow.projectId, workflow.id, node.id])
  const context = JSON.stringify([owner, node.data.generationMode, node.data.modelConfigId])
  const currentContext = useRef(context)
  currentContext.current = context

  const [history, setHistory] = useState<FrameImportHistory>()
  const [reload, setReload] = useState(0)
  const connected = workflow.edges
    .filter(
      (edge) =>
        edge.targetNodeId === node.id && edge.sourceHandle === 'image' && edge.targetHandle === 'referenceImages',
    )
    .map((edge) => ({ edge, source: workflow.nodes.find((source) => source.id === edge.sourceNodeId) }))
  // Prompt, position, slot, language and unrelated runtime changes do not invalidate imported media.
  const scope = JSON.stringify({
    owner,
    workflowId: workflow.id,
    reload,
    sources: connected
      .map(({ edge, source }) => ({
        edgeId: edge.id,
        nodeId: edge.sourceNodeId,
        kind: source?.type,
        reference: source?.type === 'imported_result' ? source.data.reference : undefined,
        selection: source?.type !== 'imported_result' ? source?.importedSelection : undefined,
      }))
      .sort((a, b) => a.edgeId.localeCompare(b.edgeId)),
  })
  const currentScope = useRef(scope)
  currentScope.current = scope
  const cache = useRef<{ owner: string; previews: Map<string, ImportedResultPreview> }>({
    owner,
    previews: new Map(),
  })
  const previewRequest = useRef<
    | {
        scope: string
        load(sourceNodeId: string, reference: WorkflowImportedResultRef): void
      }
    | undefined
  >(undefined)
  useEffect(() => {
    // The serialized query is the captured project/node/candidate snapshot, not a mutable workflow object.
    const query = JSON.parse(scope) as FrameImportScope
    let alive = true
    const api = getVideoToolApi()
    if (cache.current.owner !== query.owner) cache.current = { owner: query.owner, previews: new Map() }
    const scopedCache = cache.current.previews
    const tokens = new Map<string, symbol>()
    const requests = new Map<string, { sourceNodeId: string; reference: WorkflowImportedResultRef }>()
    const live = () => alive && currentScope.current === scope
    const empty: FrameImportHistory = {
      scope,
      status: 'loading',
      snapshots: [],
      previews: new Map(),
      previewStates: new Map(),
    }
    setHistory(empty)
    const load = (sourceNodeId: string, reference: WorkflowImportedResultRef) => {
      const key = canvasFrameImportedPreviewKey(reference.snapshotId, reference.outputId)
      const identity = JSON.stringify([sourceNodeId, key])
      if (!live() || !requests.has(identity) || !api?.previewImportedCanvasResult) return
      const token = Symbol()
      tokens.set(identity, token)
      setHistory((value) =>
        value?.scope === scope ? { ...value, previewStates: new Map(value.previewStates).set(key, 'loading') } : value,
      )
      void api
        .previewImportedCanvasResult(query.workflowId, reference)
        .then((projected) => {
          if (!live() || tokens.get(identity) !== token) return
          if (
            projected.mediaKind !== 'image' ||
            projected.reference.snapshotId !== reference.snapshotId ||
            projected.reference.outputId !== reference.outputId
          )
            throw new Error('Imported frame preview identity mismatch')
          scopedCache.set(identity, projected)
          setHistory((value) => {
            if (value?.scope !== scope) return value
            const states = new Map(value.previewStates)
            states.delete(key)
            return { ...value, previews: new Map(value.previews).set(key, projected), previewStates: states }
          })
        })
        .catch(() => {
          if (!live() || tokens.get(identity) !== token) return
          // A failed preview query says nothing about whether the original exists.
          setHistory((value) =>
            value?.scope === scope
              ? { ...value, previewStates: new Map(value.previewStates).set(key, 'failed') }
              : value,
          )
        })
    }
    previewRequest.current = { scope, load }
    if (!api?.listImportedCanvasResults || !api.previewImportedCanvasResult) {
      setHistory({
        ...empty,
        status: query.sources.some((source) => source.kind === 'imported_result') ? 'failed' : 'ready',
      })
    } else
      void api
        .listImportedCanvasResults(query.workflowId)
        .then((snapshots) => {
          if (!live()) return
          const refs = snapshots.filter((snapshot) => {
            if (snapshot.workflowId !== query.workflowId || snapshot.mediaKind !== 'image') return false
            return query.sources.some(
              (source) =>
                source.nodeId === snapshot.sourceNodeId ||
                (source.kind === 'imported_result' && source.reference?.snapshotId === snapshot.id),
            )
          })
          const previews = new Map<string, ImportedResultPreview>()
          const previewStates = new Map<string, 'loading' | 'failed'>()
          for (const snapshot of refs)
            for (const source of query.sources) {
              if (
                !source.kind ||
                !(
                  source.nodeId === snapshot.sourceNodeId ||
                  (source.kind === 'imported_result' && source.reference?.snapshotId === snapshot.id)
                )
              )
                continue
              for (const output of snapshot.outputs) {
                if (
                  output.mediaKind !== 'image' ||
                  (source.kind === 'imported_result' && source.reference?.outputId !== output.id)
                )
                  continue
                const reference = { snapshotId: snapshot.id, outputId: output.id }
                const key = canvasFrameImportedPreviewKey(snapshot.id, output.id)
                const identity = JSON.stringify([source.nodeId, key])
                requests.set(identity, { sourceNodeId: source.nodeId, reference })
                const cached = scopedCache.get(identity)
                if (cached) previews.set(key, cached)
                else previewStates.set(key, 'loading')
              }
            }
          // Publish healthy outputs independently; a slow/damaged sibling cannot hold the whole picker hostage.
          setHistory({ scope, status: 'ready', snapshots: refs, previews, previewStates })
          for (const [identity, request] of requests)
            if (!scopedCache.has(identity)) load(request.sourceNodeId, request.reference)
        })
        .catch(() => {
          if (live()) setHistory({ ...empty, status: 'failed' })
        })
    return () => {
      alive = false
      if (previewRequest.current?.scope === scope) previewRequest.current = undefined
    }
  }, [scope])
  const imports = history?.scope === scope ? history : undefined
  const imported = imports?.status === 'ready' ? imports.snapshots : undefined
  const importedPreviews = imports?.previews ?? new Map()
  const previewStates = imports?.previewStates ?? new Map()
  const selection =
    node.data.frameInputs?.slots ?? legacyCanvasFrameSelections(actions.workflow, node, { ...actions, assets })
  const roles = workflowFrameRoles(node.data.generationMode)
  const inputs = selectedCanvasFrameInputs(
    workflow,
    node,
    chinese,
    { ...actions, assets },
    imported,
    importedPreviews,
    previewStates,
  )
  const active = actions.videoGenerationViews
    ?.get(node.id)
    ?.runs.some((run) => !['succeeded', 'failed', 'cancelled', 'interrupted', 'expired'].includes(run.status))
  const locked = disabled || actions.mutationsDisabled || active || !actions.onUpdateVideo
  const update = (slots: readonly WorkflowFrameInput[]) => {
    if (locked || currentContext.current !== context) return
    actions.onUpdateVideo?.(node.id, { frameInputs: { version: 1, slots } })
  }

  return (
    <section className="canvas-frame-slots nodrag nowheel" aria-label={chinese ? '视频帧输入' : 'Video frame inputs'}>
      <div className="canvas-frame-slots__cards">
        {roles.map((role, index) => {
          const slot = selection.find((slot) => slot.role === role)
          const input = inputs.find(
            (item) =>
              item.id === slot?.edgeId &&
              item.role ===
                (role === 'first_frame' ? (chinese ? '首帧' : 'First frame') : chinese ? '尾帧' : 'Last frame'),
          )
          const label = role === 'first_frame' ? (chinese ? '首帧' : 'First frame') : chinese ? '尾帧' : 'Last frame'
          return (
            <Fragment key={role}>
              {index === 1 ? (
                <button
                  type="button"
                  className="canvas-frame-slots__swap"
                  aria-label={chinese ? '交换首尾帧' : 'Swap frames'}
                  title={chinese ? '交换首尾帧' : 'Swap frames'}
                  disabled={locked || !roles.every((role) => selection.some((slot) => slot.role === role))}
                  onClick={() =>
                    update(
                      selection.map((slot) => ({
                        ...slot,
                        role: slot.role === 'first_frame' ? 'last_frame' : 'first_frame',
                      })),
                    )
                  }
                >
                  <ArrowLeftRight size={16} aria-hidden="true" />
                </button>
              ) : null}
              <div className="canvas-frame-slot-wrap">
                <section className="canvas-frame-slot" data-frame-role={role}>
                  <button
                    className="canvas-frame-slot__select"
                    type="button"
                    disabled={locked}
                    aria-label={`${label}: ${slot ? (chinese ? '替换' : 'Replace') : chinese ? '添加' : 'Add'}`}
                    title={input?.label ?? label}

                    onClick={(event) => actions.onOpenContextPicker?.(node.id, 'referenceImages', 'Image', event.currentTarget, role)}
                  >
                    <div className="canvas-frame-slot__preview">
                      {input ? (
                        <MaterialPreview key={input.identity} item={input} />
                      ) : (
                        <Plus size={20} aria-hidden="true" />
                      )}
                    </div>
                    <span className="canvas-frame-slot__label">{label}</span>
                  </button>
                  {slot ? (
                    <button
                      type="button"
                      className="canvas-frame-slot__remove"
                      aria-label={`${chinese ? '移除' : 'Remove '}${label}`}
                      title={`${chinese ? '移除' : 'Remove '}${label}`}
                      disabled={locked}
                      onClick={(event) => {
                        event.stopPropagation()
                        event.currentTarget.parentElement
                          ?.querySelector<HTMLButtonElement>('.canvas-frame-slot__select')
                          ?.focus()
                        update(selection.filter((slot) => slot.role !== role))
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  ) : null}
                </section>
                {input?.unavailable ? <output className="canvas-frame-slot__error">{input.unavailable}</output> : null}
                {slot?.source.kind === 'imported' && previewStates.get(canvasFrameImportedPreviewKey(slot.source.snapshotId, slot.source.outputId)) === 'failed' ? <output className="canvas-frame-slot__error">{chinese ? '预览读取失败' : 'Preview failed'}<button type="button" aria-label={chinese ? '重试预览' : 'Retry preview'} onClick={() => { if (slot.source.kind === 'imported' && previewRequest.current?.scope === scope) previewRequest.current.load(slot.sourceNodeId, { snapshotId: slot.source.snapshotId, outputId: slot.source.outputId }) }}>{chinese ? '重试' : 'Retry'}</button></output> : null}
              </div>
            </Fragment>
          )
        })}
      </div>

    </section>
  )
}

