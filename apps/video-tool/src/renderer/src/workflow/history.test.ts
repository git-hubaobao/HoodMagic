import { readFileSync } from 'node:fs'

import {
  type CanvasOperation,
  createCanvasPrimaryWorkflow,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, test } from 'vitest'

import { addTextGenerationNode } from './canvasModel'
import { addImageGenerationNode } from './canvasModelFactories'
import { createCanvasNodeController, transitionCanvasNodes } from './canvasNodeController'
import {
  acknowledgeCanvasHistory,
  commitHistory,
  createHistory,
  rebaseCanvasHistoryOperations,
  redoHistory,
  undoHistory,
} from './history'

const createDocument = (): WorkflowDocument => createPrimaryWorkflow('history-test', '2026-07-12T00:00:00.000Z')

const selectRun = (document: WorkflowDocument, selectedRunId: string): WorkflowDocument => ({
  ...document,
  nodes: document.nodes.map((node) =>
    node.type === 'video_generation' ? { ...node, data: { ...node.data, selectedRunId } } : node,
  ),
})

const canvasFoundationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceFoundation.ts', import.meta.url),
  'utf8',
)
const canvasNodeControllerActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasNodeControllerActions.ts', import.meta.url),
  'utf8',
)
const canvasReloadSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceReload.ts', import.meta.url),
  'utf8',
)
const canvasSelectionStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchSelectionState.ts', import.meta.url),
  'utf8',
)
const canvasFlowStageEventSource = readFileSync(
  new URL('../features/canvas/hooks/createCanvasFlowStageEventProps.ts', import.meta.url),
  'utf8',
)
const canvasFlowStagePropsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)
const canvasGraphChangeActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasGraphChangeActions.ts', import.meta.url),
  'utf8',
)

describe('workflow history', () => {
  test('keeps same-asset availability volatile through move undo and redo and semantic rebasing', () => {
    const initial = createDocument()
    const asset = {
      id: 'asset-status',
      type: 'image_asset' as const,
      position: { x: 0, y: 0 },
      data: {
        assetId: 'original',
        assetUrl: 'asset://original',
        name: 'Source',
        status: 'Unknown' as const,
        namespace: 'hoodmagic' as const,
      },
    }
    const base = { ...initial, nodes: [...initial.nodes, asset] }
    const operations: readonly CanvasOperation[] = [
      { type: 'move_nodes', positions: { 'asset-status': { x: 90, y: 40 } } },
    ]
    const moved = reduceCanvasOperations(base, operations).workflow
    const history = commitHistory(createHistory(base), moved, operations)
    const active = {
      ...history,
      present: {
        ...history.present,
        nodes: history.present.nodes.map((node) =>
          node.id === asset.id && node.type === 'image_asset'
            ? { ...node, data: { ...node.data, status: 'Active' as const } }
            : node,
        ),
      },
    }
    const undone = undoHistory(active)
    expect(undone.present.nodes.find((node) => node.id === asset.id)).toMatchObject({
      position: { x: 0, y: 0 },
      data: { status: 'Active' },
    })
    const inverse = active.pastOperations.at(-1)?.inverse ?? []
    expect(
      reduceCanvasOperations(active.present, rebaseCanvasHistoryOperations(active.present, undone.present, inverse))
        .workflow.nodes,
    ).toEqual(undone.present.nodes)
    const redone = redoHistory(undone)
    expect(redone.present.nodes.find((node) => node.id === asset.id)).toMatchObject({
      position: { x: 90, y: 40 },
      data: { status: 'Active' },
    })
    expect(
      reduceCanvasOperations(undone.present, rebaseCanvasHistoryOperations(undone.present, redone.present, operations))
        .workflow.nodes,
    ).toEqual(redone.present.nodes)
    const changedSource = {
      ...active,
      present: {
        ...active.present,
        nodes: active.present.nodes.map((node) =>
          node.id === asset.id && node.type === 'image_asset'
            ? { ...node, data: { ...node.data, assetId: 'different' } }
            : node,
        ),
      },
    }
    expect(undoHistory(changedSource).present.nodes.find((node) => node.id === asset.id)).toMatchObject({
      data: { assetId: 'original', status: 'Unknown' },
    })
  })
  test('wires CanvasWorkbench through the production node transition controller', () => {
    expect(canvasSelectionStateSource).toContain('createCanvasNodeController')
    expect(canvasFoundationSource).toContain('useCanvasNodeControllerActions')
    expect(canvasNodeControllerActionsSource).toContain('transitionCanvasNodes')
    expect(canvasSelectionStateSource).toContain('const nodeControllerRef = useRef(')
    expect(canvasGraphChangeActionsSource).toContain('queueMicrotask(() => {')
    expect(canvasGraphChangeActionsSource).toContain("type: 'pointer-abort'")
    expect(canvasFlowStageEventSource).toContain("type: 'pointer-stop'")
    expect(canvasFlowStageEventSource).toContain('draggedNodes,')
    expect(canvasNodeControllerActionsSource).toContain("type: 'select'")
    expect(canvasFoundationSource).not.toContain('pointerDragActiveRef')
    expect(canvasFoundationSource).not.toContain('flowNodesRef')
    expect(canvasFlowStagePropsSource).toContain('connectionLineType: ConnectionLineType.Bezier')
    expect(canvasFlowStagePropsSource).toContain("defaultEdgeOptions: { type: 'default' }")
    expect(canvasFoundationSource).not.toContain('dragStartHistoryRef')

    // Member-content drags also pass flowNode and optional scoped nodeIds.
    // Assert the transaction/abort contract, not the old callback formatting.
    const dragStartOffset = canvasFlowStageEventSource.indexOf('onNodeDragStart:')
    const dragStopOffset = canvasFlowStageEventSource.indexOf('onNodeDragStop:', dragStartOffset)
    expect(dragStartOffset).toBeGreaterThanOrEqual(0)
    expect(dragStopOffset).toBeGreaterThan(dragStartOffset)
    const dragStart = canvasFlowStageEventSource.slice(dragStartOffset, dragStopOffset)
    const pointerStartOffset = dragStart.indexOf("type: 'pointer-start'")
    const touchGuardOffset = dragStart.indexOf('hasMultipleCanvasTouches(event)')
    expect(dragStart).toContain('transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {')
    expect(pointerStartOffset).toBeGreaterThanOrEqual(0)
    expect(touchGuardOffset).toBeGreaterThanOrEqual(0)
    expect(pointerStartOffset).toBeLessThan(touchGuardOffset)
  })

  test('hard-resets a cancelled controller when the canvas reloads', () => {
    const commitStart = canvasReloadSource.indexOf('commit: (')
    const commitEnd = canvasReloadSource.indexOf('succeeded:', commitStart)
    expect(commitStart).toBeGreaterThanOrEqual(0)
    expect(commitEnd).toBeGreaterThan(commitStart)
    const reloadCommit = canvasReloadSource.slice(commitStart, commitEnd)

    expect(reloadCommit).toMatch(/const nextController = createCanvasNodeController\(\s*workflow\.nodes,/u)
    expect(reloadCommit).toMatch(/replaceNodeController\(\{\s*\.\.\.nextController,/u)
    expect(reloadCommit).toContain('replaceHistory(createHistory(workflow))')
    expect(reloadCommit).toContain('selected: selectedIds.has(node.id)')

    const document = createDocument()
    const history = createHistory(document)
    const started = transitionCanvasNodes(createCanvasNodeController(document.nodes), history, { type: 'pointer-start' })
    const cancelled = transitionCanvasNodes(started.controller, history, { type: 'cancel-pointer' })
    expect(cancelled.controller.pointer.phase).toBe('cancelled')
    const reloadedController = createCanvasNodeController(document.nodes)
    expect(reloadedController.pointer.phase).toBe('idle')
    const moved = transitionCanvasNodes(reloadedController, createHistory(document), {
      type: 'changes',
      mutationsDisabled: false,
      changes: [{ type: 'position', id: 'prompt-1', position: { x: 180, y: 220 } }],
    })
    expect(moved.commit).toBe('keyboard')
    expect(moved.history.past).toHaveLength(1)
    expect(undoHistory(moved.history).present).toEqual(document)
  })

  test('commits, undoes, and redoes immutable document edits', () => {
    const initial = createDocument()
    const renamed = { ...initial, name: 'Renamed canvas' }
    const committed = commitHistory(createHistory(initial), renamed)
    const undone = undoHistory(committed)
    const redone = redoHistory(undone)

    expect(committed.past).toHaveLength(1)
    expect(committed.present).toEqual(renamed)
    expect(committed.future).toEqual([])
    expect(undone.present).toEqual(initial)
    expect(undone.future).toHaveLength(1)
    expect(redone.present).toEqual(renamed)
    expect(redone.past).toHaveLength(1)

    renamed.nodes[0]!.position.x = 999
    expect(committed.present.nodes[0]!.position.x).toBe(80)
  })

  test('updates viewport and selected result versions without adding undo entries', () => {
    const initial = createDocument()
    const history = createHistory(initial)
    const volatileUpdate = selectRun({ ...initial, viewport: { x: 300, y: -40, zoom: 1.4 } }, 'run-selected')

    const updated = commitHistory(history, volatileUpdate)

    expect(updated.past).toEqual([])
    expect(updated.future).toEqual([])
    expect(updated.present).toEqual(volatileUpdate)
  })

  test('preserves current viewport and selected result version across undo and redo', () => {
    const initial = createDocument()
    const renamed = { ...initial, name: 'Renamed canvas' }
    const committed = commitHistory(createHistory(initial), renamed)
    const withVolatileState = commitHistory(
      committed,
      selectRun({ ...committed.present, viewport: { x: 55, y: 89, zoom: 1.25 } }, 'run-current'),
    )

    const undone = undoHistory(withVolatileState)
    const redone = redoHistory(undone)

    expect(undone.present.name).toBe(initial.name)
    expect(undone.present.viewport).toEqual({ x: 55, y: 89, zoom: 1.25 })
    expect(undone.present.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe(
      'run-current',
    )
    expect(redone.present.name).toBe('Renamed canvas')
    expect(redone.present.viewport).toEqual({ x: 55, y: 89, zoom: 1.25 })
    expect(redone.present.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe(
      'run-current',
    )
  })

  test('keeps repository metadata current without creating autosave history entries', () => {
    const initial = createDocument()
    const renamed = { ...initial, name: 'Renamed canvas' }
    const committed = commitHistory(createHistory(initial), renamed)
    const acknowledged = {
      ...committed.present,
      revision: 1,
      createdAt: '2026-07-12T00:00:01.000Z',
      updatedAt: '2026-07-12T00:00:02.000Z',
    }

    const withAcknowledgement = commitHistory(committed, acknowledged)
    const undone = undoHistory(withAcknowledgement)

    expect(withAcknowledgement.past).toHaveLength(1)
    expect(undone.present).toMatchObject({
      name: initial.name,
      revision: 1,
      createdAt: acknowledged.createdAt,
      updatedAt: acknowledged.updatedAt,
    })
  })

  test('clears redo only for a new undoable edit', () => {
    const initial = createDocument()
    const first = commitHistory(createHistory(initial), { ...initial, name: 'First' })
    const undone = undoHistory(first)
    const viewportOnly = commitHistory(undone, {
      ...undone.present,
      viewport: { x: 10, y: 20, zoom: 1.1 },
    })
    const branched = commitHistory(viewportOnly, { ...viewportOnly.present, name: 'Branch' })

    expect(viewportOnly.future).toHaveLength(1)
    expect(branched.future).toEqual([])
  })

  test('journals forward and inverse operations while rebasing current volatile node state', () => {
    const initial = createDocument()
    const video = initial.nodes.find((node) => node.id === 'video-1')
    if (video?.type !== 'video_generation') throw new Error('Expected video generation node.')
    const configuredVideo = { ...structuredClone(video), data: { ...video.data, duration: 8 } }
    const configured = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === video.id ? configuredVideo : structuredClone(node))),
    }
    const forward: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [configuredVideo] }]
    const committed = commitHistory(createHistory(initial), configured, forward)
    const withSelection = commitHistory(committed, selectRun(committed.present, 'run-current'))
    const batch = withSelection.pastOperations.at(-1)
    if (!batch) throw new Error('Expected semantic history batch.')

    const undone = undoHistory(withSelection)
    const inverse = rebaseCanvasHistoryOperations(withSelection.present, undone.present, batch.inverse)
    const restored = reduceCanvasOperations(withSelection.present, inverse).workflow
    expect(restored.nodes).toEqual(undone.present.nodes)
    expect(restored.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe('run-current')

    const redoBatch = undone.futureOperations[0]
    if (!redoBatch) throw new Error('Expected semantic redo batch.')
    const redone = redoHistory(undone)
    const rebasedForward = rebaseCanvasHistoryOperations(undone.present, redone.present, redoBatch.forward)
    const replayed = reduceCanvasOperations(undone.present, rebasedForward).workflow
    expect(replayed.nodes).toEqual(redone.present.nodes)
    expect(replayed.nodes.find((node) => node.type === 'video_generation')?.data.duration).toBe(8)
    expect(replayed.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe('run-current')
  })

  test('atomically remaps every history stack and converts an acknowledged creation into a restore', () => {
    const initial = createPrimaryWorkflow('history-identity-acknowledgement')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-prompt' }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const assignment = { draftNodeId: draft.id, permanentNodeId: 'prompt-2' } as const
    const authoritative = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: assignment.permanentNodeId }],
      appliedCanvasCommands: [
        {
          commandId: 'allocated-prompt',
          graphRevision: initial.revision + 1,
          changedNodeIds: [assignment.permanentNodeId],
          changedEdgeIds: [],
          nodeIdentityAssignments: [assignment],
          appliedAt: initial.updatedAt,
        },
      ],
    }
    const batch = {
      forward: [{ type: 'add_nodes' as const, nodes: [draft] }],
      inverse: [{ type: 'remove_nodes' as const, nodeIds: [draft.id] }],
    }
    const history = {
      past: [local],
      pastOperations: [batch],
      present: local,
      future: [local],
      futureOperations: [batch],
    }

    const acknowledged = acknowledgeCanvasHistory(history, authoritative, [assignment])

    expect(acknowledged.past[0]?.nodes.map((node) => node.id)).toContain(assignment.permanentNodeId)
    expect(acknowledged.present).toEqual(authoritative)
    expect(acknowledged.future[0]?.nodes.map((node) => node.id)).toContain(assignment.permanentNodeId)
    expect(acknowledged.pastOperations[0]).toEqual({
      forward: [{ type: 'restore_nodes', nodes: [{ ...draft, id: assignment.permanentNodeId }] }],
      inverse: [{ type: 'remove_nodes', nodeIds: [assignment.permanentNodeId] }],
    })
    expect(acknowledged.futureOperations[0]).toEqual(acknowledged.pastOperations[0])
    expect(acknowledgeCanvasHistory(acknowledged, authoritative, [assignment])).toEqual(acknowledged)
  })

  test('preserves a later local edit while applying an accepted identity assignment', () => {
    const initial = createPrimaryWorkflow('history-identity-acknowledgement-later-edit')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-prompt', position: { x: 120, y: 180 } }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const assignment = { draftNodeId: draft.id, permanentNodeId: 'prompt-2' } as const
    const authoritative = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: assignment.permanentNodeId }],
    }
    const moved = {
      ...local,
      nodes: local.nodes.map((node) =>
        node.id === draft.id ? { ...node, position: { x: 420, y: 360 } } : structuredClone(node),
      ),
    }

    const acknowledged = acknowledgeCanvasHistory(createHistory(moved), authoritative, [assignment])

    expect(acknowledged.present.revision).toBe(authoritative.revision)
    expect(acknowledged.present.nodes.find((node) => node.id === assignment.permanentNodeId)?.position).toEqual({
      x: 420,
      y: 360,
    })
  })

  test('keeps a prior permanent identity while remapping a colliding draft namespace identity', () => {
    const factoryWorkflow = addImageGenerationNode(
      createCanvasPrimaryWorkflow('history-draft-namespace-isolation'),
      { x: 80, y: 120 },
      {
        providerProfileId: 'profile-image',
        modelConfigId: 'model-image',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    )
    const factoryImage = factoryWorkflow.nodes.find((node) => node.type === 'image_generation')
    if (!factoryImage) throw new Error('Expected image generation node.')
    const initial = {
      ...factoryWorkflow,
      nodes: factoryWorkflow.nodes.map((node) =>
        node.id === factoryImage.id ? { ...node, id: 'image-1' } : structuredClone(node),
      ),
    }
    const image = initial.nodes.find((node) => node.type === 'image_generation')
    if (!image) throw new Error('Expected image generation node.')
    const historical = structuredClone(initial)
    const draft = { ...structuredClone(image), id: 'draft-image-1', position: { x: 520, y: 260 } }
    const local = { ...structuredClone(historical), nodes: [...historical.nodes, draft] }
    const assignment = { draftNodeId: 'draft-image-1', permanentNodeId: 'image-2' } as const
    const authoritative = {
      ...structuredClone(historical),
      revision: initial.revision + 1,
      nodes: [...historical.nodes, { ...draft, id: assignment.permanentNodeId }],
    }
    const history = commitHistory(createHistory(historical), local, [{ type: 'add_nodes', nodes: [draft] }])

    const acknowledged = acknowledgeCanvasHistory(history, authoritative, [assignment])

    expect(acknowledged.past[0]?.nodes.map((node) => node.id)).toContain('image-1')
    expect(acknowledged.past[0]?.nodes.map((node) => node.id)).not.toContain('image-2')
    expect(acknowledged.present.nodes.map((node) => node.id)).toEqual(authoritative.nodes.map((node) => node.id))
    expect(acknowledged.pastOperations[0]?.forward).toEqual([
      { type: 'restore_nodes', nodes: [{ ...draft, id: 'image-2' }] },
    ])
  })

  test('rebases a Text node drag undo through the semantic move operation', () => {
    const initial = createCanvasPrimaryWorkflow('history-text-drag', '2026-08-07T00:00:00.000Z')
    const created = addTextGenerationNode(
      initial,
      { x: 720, y: 480 },
      {
        modelConfigId: 'text-config',
        providerId: '',
        model: '',
      },
    )
    const text = created.nodes.find((node) => node.type === 'text_generation')
    if (!text) throw new Error('Expected the added Text node.')
    const createdHistory = commitHistory(createHistory(initial), created, [{ type: 'add_nodes', nodes: [text] }])
    const draggedPosition = { x: 820, y: 540 }
    const dragged = {
      ...created,
      nodes: created.nodes.map((node) => (node.id === text.id ? { ...node, position: draggedPosition } : node)),
    }
    const draggedHistory = commitHistory(createdHistory, dragged, [
      { type: 'move_nodes', positions: { [text.id]: draggedPosition } },
    ])
    const batch = draggedHistory.pastOperations.at(-1)
    if (!batch) throw new Error('Expected a Text drag history batch.')

    const undone = undoHistory(draggedHistory)
    const inverse = rebaseCanvasHistoryOperations(draggedHistory.present, undone.present, batch.inverse)

    expect(reduceCanvasOperations(draggedHistory.present, inverse).workflow.nodes).toEqual(undone.present.nodes)
  })

  test('discards the oldest snapshot on the 76th commit', () => {
    const initial = createDocument()
    const committed = Array.from({ length: 76 }, (_, index) => index + 1).reduce(
      (history, revision) => commitHistory(history, { ...history.present, name: `Canvas ${revision}` }),
      createHistory(initial),
    )

    expect(committed.past).toHaveLength(75)
    expect(committed.past[0]!.name).toBe('Canvas 1')
    expect(committed.present.name).toBe('Canvas 76')

    let earliest = committed
    for (let index = 0; index < 75; index += 1) {
      earliest = undoHistory(earliest)
    }
    expect(earliest.present.name).toBe('Canvas 1')
  })
})
