import {
  type CanvasOperation,
  createCanvasPrimaryWorkflow,
  reduceCanvasOperations,
  sanitizeWorkflowDocument,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/video'
import {
  applyCanvasPasteSelection,
  copyCanvasSelection,
  createCanvasPasteIdentity,
} from '../../../workflow/canvasClipboardModel'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { canvasVideoEditorDraft } from '../application/canvasVideoEditorDraft'
import { useCanvasBranchActions } from './useCanvasBranchActions'

const node = (workflow: WorkflowDocument, id: string): WorkflowVideoGenerationNode => {
  const result = workflow.nodes.find((candidate) => candidate.id === id)
  if (result?.type !== 'video_generation') throw Error('Expected video node')
  return result
}

function harness() {
  const base = createCanvasPrimaryWorkflow('extension-persistence', '2026-09-20T00:00:00.000Z')
  const source: WorkflowVideoGenerationNode = {
    id: 'video-source',
    type: 'video_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Video',
      provider: 'volcengine',
      model: 'doubao-seedance-2-0-260128',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
  }
  const initial: WorkflowDocument = { ...base, nodes: [source], edges: [] }
  const historyRef = { current: createHistory(initial) }
  const artifact = {
    id: 'chosen-artifact',
    runId: 'chosen-run',
    nodeId: source.id,
    mediaKind: 'video',
    origin: 'provider_generation',
    metadata: {},
  }
  const views = new Map([
    [
      source.id,
      {
        selection: { availability: 'available', artifactId: artifact.id, runId: artifact.runId },
        artifacts: [artifact],
      } as unknown as VideoGenerationNodeViewDto,
    ],
  ])
  const onError = vi.fn()
  const commitDocument = vi.fn((next: WorkflowDocument, operations: readonly CanvasOperation[]) => {
    expect(reduceCanvasOperations(historyRef.current.present, operations).workflow.nodes).toEqual(next.nodes)
    expect(reduceCanvasOperations(historyRef.current.present, operations).workflow.edges).toEqual(next.edges)
    historyRef.current = commitHistory(historyRef.current, next, operations)
    return true
  })
  let actions!: ReturnType<typeof useCanvasBranchActions>
  function Harness() {
    actions = useCanvasBranchActions({
      commitDocument,
      historyRef,
      videoGenerationViews: views,
      historicalRunNodeIds: new Set(),
      languageRef: { current: 'en' },
      onError,
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      selectCanvasNodes: vi.fn(),
      selectedEdgeIdsRef: { current: new Set() },
      setSelectedEdgeIds: vi.fn(),
    })
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  actions.createEditBranch(source.id, { x: 400, y: 0 }, 'extend')
  expect(onError).not.toHaveBeenCalled()
  const extender = historyRef.current.present.nodes.find((candidate) => candidate.id !== source.id)!
  return { initial, source, extenderId: extender.id, historyRef, actions, commitDocument, onError, views }
}

const expectedPrimary = { kind: 'generation_artifact', artifactId: 'chosen-artifact', runId: 'chosen-run' }
const expectFixed = (workflow: WorkflowDocument, id: string) => {
  expect(node(workflow, id).data).toMatchObject({
    functionMode: 'video_extender',
    generationMode: 'extend',
    primarySource: expectedPrimary,
    primarySourceNodeId: 'video-source',
  })
  expect(workflow.edges.find((edge) => edge.targetNodeId === id)).toMatchObject({
    sourceNodeId: 'video-source',
    binding: { mode: 'pinned', sourceNodeId: 'video-source', runId: 'chosen-run', artifactId: 'chosen-artifact' },
  })
}

describe('fixed video extension persistence and history', () => {
  it('creates node plus pinned edge in one undo step, redoes both and survives serialized recovery', () => {
    const { historyRef, extenderId, initial, commitDocument } = harness()
    expect(commitDocument).toHaveBeenCalledTimes(1)
    expect(historyRef.current.past).toHaveLength(1)
    expectFixed(historyRef.current.present, extenderId)
    const undone = undoHistory(historyRef.current)
    expect(undone.present.nodes).toEqual(initial.nodes)
    expect(undone.present.edges).toEqual([])
    const redone = redoHistory(undone)
    expectFixed(redone.present, extenderId)
    const restored = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(redone.present)))
    expect(restored).toBeDefined()
    expectFixed(restored!, extenderId)
  })

  it('recovers a legacy editor extend draft idempotently without clearing source, parameters or references', () => {
    const { historyRef, extenderId } = harness()
    const legacy = structuredClone(historyRef.current.present)
    const old = node(legacy, extenderId)
    old.data.functionMode = 'video_editor'
    old.data.prompt = '继续镜头，不切换场景'
    old.data.duration = 7
    old.data.extendDirection = 'backward'
    old.data.watermark = true
    const restored = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(legacy)))!
    expectFixed(restored, extenderId)
    expect(node(restored, extenderId).data).toMatchObject({
      prompt: old.data.prompt,
      duration: 7,
      extendDirection: 'backward',
      watermark: true,
    })
    expect(restored.edges).toEqual(legacy.edges)
    expect(sanitizeWorkflowDocument(restored)).toEqual(restored)
  })

  it('preserves the chosen primary when upstream selection changes, and duplicates without rebinding to the new output', () => {
    const { historyRef, extenderId, actions, views, onError } = harness()
    const newer = {
      id: 'new-artifact',
      runId: 'new-run',
      nodeId: 'video-source',
      mediaKind: 'video',
      origin: 'provider_generation',
      metadata: {},
    }
    views.set('video-source', {
      selection: { availability: 'available', artifactId: newer.id, runId: newer.runId },
      artifacts: [newer],
    } as unknown as VideoGenerationNodeViewDto)
    node(historyRef.current.present, 'video-source').data.selectedRunId = newer.runId
    expect(
      canvasVideoEditorDraft(historyRef.current.present, node(historyRef.current.present, extenderId)).source,
    ).toEqual(expectedPrimary)
    actions.duplicateBranch(extenderId)
    expect(onError).not.toHaveBeenCalled()
    const copied = historyRef.current.present.nodes.find(
      (candidate) => candidate.id !== extenderId && candidate.id !== 'video-source',
    )!
    expectFixed(historyRef.current.present, copied.id)
    const undone = undoHistory(historyRef.current)
    expect(undone.present.nodes.some((candidate) => candidate.id === copied.id)).toBe(false)
    expectFixed(redoHistory(undone).present, copied.id)
  })

  it('clipboard copy of upstream plus extension keeps the original artifact owner and pinned source', () => {
    const { historyRef, extenderId } = harness()
    const current = historyRef.current.present
    const clipboard = copyCanvasSelection(current, new Set(['video-source', extenderId]))
    let sequence = 0
    const identity = createCanvasPasteIdentity(clipboard, () => `copy-${++sequence}`)
    const pasted = applyCanvasPasteSelection(current, { type: 'paste-selection', clipboard, identity })
    expectFixed(pasted.workflow, identity.nodeIds[extenderId]!)
    expect(pasted.workflow.nodes.some((candidate) => candidate.id === identity.nodeIds['video-source'])).toBe(true)
    const restored = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(pasted.workflow)))
    expect(restored).toBeDefined()
    expectFixed(restored!, identity.nodeIds[extenderId]!)
  })

  it('copies an uploaded primary displayed by a generator without rebinding its pinned artifact', () => {
    const { historyRef, extenderId } = harness()
    const current = historyRef.current.present
    node(current, extenderId).data.primarySource = { kind: 'asset', assetId: 'uploaded-video' }
    const clipboard = copyCanvasSelection(current, new Set(['video-source', extenderId]))
    let sequence = 0
    const identity = createCanvasPasteIdentity(clipboard, () => `uploaded-copy-${++sequence}`)
    const pasted = applyCanvasPasteSelection(current, { type: 'paste-selection', clipboard, identity })
    const copiedId = identity.nodeIds[extenderId] ?? ''
    expect(node(pasted.workflow, copiedId).data).toMatchObject({
      functionMode: 'video_extender',
      generationMode: 'extend',
      primarySource: { kind: 'asset', assetId: 'uploaded-video' },
      primarySourceNodeId: 'video-source',
    })
    expect(pasted.workflow.edges.find((edge) => edge.targetNodeId === copiedId)).toMatchObject({
      sourceNodeId: 'video-source',
      binding: { mode: 'pinned', runId: 'chosen-run', artifactId: 'chosen-artifact' },
    })
  })

  it('copies a direct asset source and remaps its node association while keeping the same asset identity', () => {
    const { historyRef, extenderId } = harness()
    const current = historyRef.current.present
    current.nodes = current.nodes.map((candidate) =>
      candidate.id === 'video-source'
        ? {
            id: candidate.id,
            type: 'video_asset',
            position: candidate.position,
            data: {
              assetId: 'direct-video',
              assetUrl: 'asset://direct-video',
              name: 'Direct',
              status: 'Active',
              namespace: 'hoodmagic',
            },
          }
        : candidate,
    )
    node(current, extenderId).data.primarySource = { kind: 'asset', assetId: 'direct-video' }
    current.edges = current.edges.map((edge) => ({
      ...edge,
      binding: { mode: 'follow_active', sourceNodeId: 'video-source' },
    }))
    const clipboard = copyCanvasSelection(current, new Set(['video-source', extenderId]))
    let sequence = 0
    const identity = createCanvasPasteIdentity(clipboard, () => `asset-copy-${++sequence}`)
    const pasted = applyCanvasPasteSelection(current, { type: 'paste-selection', clipboard, identity })
    const copiedId = identity.nodeIds[extenderId] ?? ''
    expect(node(pasted.workflow, copiedId).data).toMatchObject({
      functionMode: 'video_extender',
      generationMode: 'extend',
      primarySource: { kind: 'asset', assetId: 'direct-video' },
      primarySourceNodeId: identity.nodeIds['video-source'],
    })
    expect(pasted.workflow.edges.find((edge) => edge.targetNodeId === copiedId)?.sourceNodeId).toBe(
      identity.nodeIds['video-source'],
    )
  })
})
