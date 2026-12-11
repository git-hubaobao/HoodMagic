import {
  type CanvasOperation,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasCommand } from '../../../workflow/canvasCommandModel'
import { createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { createHistory } from '../../../workflow/history'
import { useCanvasCommandDispatcher } from './useCanvasCommandDispatcher'

const createHarness = (confirmNodeRemoval: (nodeIds: ReadonlySet<string>) => boolean, grouped = false) => {
  const base = createPrimaryWorkflow('delete-policy', '2026-07-29T00:00:00.000Z')
  const workflow = grouped ? { ...base, nodes: base.nodes.map((node) => ({ ...node, groupId: 'delete-group' })) } : base
  const addAudio = vi.fn()
  const commitDocument = vi.fn((_workflow: WorkflowDocument, _operations?: readonly CanvasOperation[]): boolean => true)
  let execute: ((command: CanvasCommand) => void) | undefined
  const Harness = () => {
    execute = useCanvasCommandDispatcher({
      addEmptyAsset: vi.fn(),
      addAudio,
      addImage: vi.fn(),
      addText: vi.fn(),
      addVideo: vi.fn(),
      assetBindingTargetRef: { current: undefined },
      assetInsertionCoordinatorRef: { current: { setAnchor: vi.fn() } },
      closeMultiSelectionToolbar: vi.fn(),
      commitDocument,
      confirmNodeRemoval,
      createEditBranch: vi.fn(),
      duplicateBranch: vi.fn(),
      ensureCompactSelectionVisible: vi.fn(async () => true),
      executeCanvasClipboardCommand: vi.fn(),
      fitView: vi.fn(async () => true),
      historyRef: { current: createHistory(workflow) },
      nodeControllerRef: { current: createCanvasNodeController(workflow.nodes, 'video-1') },
      openAssetDrawer: vi.fn(),
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } },
      redo: vi.fn(),
      runNode: vi.fn(async () => true),
      saveNodeOutput: vi.fn(async () => undefined),
      selectedEdgeIdsRef: { current: new Set() },
      selectedNodeIdRef: { current: 'video-1' },
      setAssetBindingTarget: vi.fn(),
      setSelectedEdgeIds: vi.fn(),
      undo: vi.fn(),
    })
    return createElement('output')
  }
  renderToStaticMarkup(createElement(Harness))
  if (!execute) throw new Error('Canvas command dispatcher was not initialized.')
  return { addAudio, commitDocument, execute, workflow }
}

describe('useCanvasCommandDispatcher destructive action policy', () => {
  it('deletes only the selected member rather than implicitly deleting its whole group', () => {
    const confirm = vi.fn(() => true)
    const { execute, commitDocument, workflow } = createHarness(confirm, true)
    execute({ type: 'delete-selection' })
    expect(confirm).toHaveBeenCalledExactlyOnceWith(new Set(['video-1']))
    const call = commitDocument.mock.calls[0]
    expect(call?.[0].nodes.map((node) => node.id)).toEqual(['prompt-1'])
    expect(reduceCanvasOperations(workflow, call?.[1] ?? []).workflow).toEqual(call?.[0])
  })

  it('routes direct Audio creation through the governed creation action', () => {
    const { addAudio, execute } = createHarness(vi.fn(() => true))

    execute({ type: 'create-audio', position: { x: 320, y: 240 } })

    expect(addAudio).toHaveBeenCalledExactlyOnceWith({ x: 320, y: 240 })
  })

  it('does not remove a generation node when the paid-run warning is declined', () => {
    const confirmedNodeIds: string[][] = []
    const confirmNodeRemoval = vi.fn((nodeIds: ReadonlySet<string>) => {
      confirmedNodeIds.push([...nodeIds])
      return false
    })
    const { commitDocument, execute } = createHarness(confirmNodeRemoval)

    execute({ type: 'delete-node', nodeId: 'video-1' })

    expect(confirmNodeRemoval).toHaveBeenCalledOnce()
    expect(confirmedNodeIds).toEqual([['video-1']])
    expect(commitDocument).not.toHaveBeenCalled()
  })

  it('removes the node after confirmation and never prompts for edge-only deletion', () => {
    const confirmNodeRemoval = vi.fn(() => true)
    const { commitDocument, execute, workflow } = createHarness(confirmNodeRemoval)

    execute({ type: 'delete-node', nodeId: 'video-1' })
    execute({ type: 'delete-edge', edgeId: 'missing-edge' })

    expect(confirmNodeRemoval).toHaveBeenCalledOnce()
    expect(commitDocument).toHaveBeenCalledOnce()
    const call = commitDocument.mock.calls[0]
    if (!call) throw new Error('Expected semantic delete commit.')
    const [next, operations] = call
    if (!operations) throw new Error('Expected semantic delete operations.')
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
  })

  it('saves generated output while a Canvas document conflict is unresolved', () => {
    const saveNodeOutput = vi.fn(async () => undefined)
    const workflow = createPrimaryWorkflow('save-output-conflict', '2026-07-29T00:00:00.000Z')
    let execute: ((command: CanvasCommand) => void) | undefined
    const Harness = () => {
      execute = useCanvasCommandDispatcher({
        addEmptyAsset: vi.fn(),
        addAudio: vi.fn(),
        addImage: vi.fn(),
        addText: vi.fn(),
        addVideo: vi.fn(),
        assetBindingTargetRef: { current: undefined },
        assetInsertionCoordinatorRef: { current: { setAnchor: vi.fn() } },
        closeMultiSelectionToolbar: vi.fn(),
        commitDocument: vi.fn(() => true),
        createEditBranch: vi.fn(),
        duplicateBranch: vi.fn(),
        ensureCompactSelectionVisible: vi.fn(async () => true),
        executeCanvasClipboardCommand: vi.fn(),
        fitView: vi.fn(async () => true),
        historyRef: { current: createHistory(workflow) },
        nodeControllerRef: { current: createCanvasNodeController(workflow.nodes, 'video-1') },
        openAssetDrawer: vi.fn(),
        persistenceRef: { current: { status: 'conflict', acknowledgedRevision: workflow.revision } },
        redo: vi.fn(),
        runNode: vi.fn(async () => true),
        saveNodeOutput,
        selectedEdgeIdsRef: { current: new Set() },
        selectedNodeIdRef: { current: 'video-1' },
        setAssetBindingTarget: vi.fn(),
        setSelectedEdgeIds: vi.fn(),
        undo: vi.fn(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    if (!execute) throw new Error('Canvas command dispatcher was not initialized.')
    execute({ type: 'save-output', nodeId: 'video-1', targetLibrary: 'local' })

    expect(saveNodeOutput).toHaveBeenCalledWith('video-1', 'local')
  })
})
