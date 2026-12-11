import {
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type CanvasOperation,
  type WorkflowDocument,
  type WorkflowStoryboardSourceNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardCanvasCreationReceipt } from '../../../../../shared/workbench/canvasStoryboardCreationContracts'
import { WorkflowAutosaveQueue, WorkflowSelectionAutosaveGate } from '../../../workflow/canvasLegacyAutosave'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { useCanvasStoryboardCreation } from './useCanvasStoryboardCreation'

// Execute the production closure without fabricating a React tree or its
// private state. All persistence, history and gate implementations are real;
// the public API/query boundary and view callbacks are observable test doubles.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function fixture() {
  const base = createPrimaryWorkflow('storyboard-creation-publication-race', '2026-10-18T00:00:00.000Z')
  expect(base.nodes.length).toBeGreaterThan(0)
  const source: WorkflowStoryboardSourceNode = {
    id: 'permanent-storyboard-race-source', type: 'storyboard_source', position: { x: 650, y: 210 },
    data: { bookId: 'owned-storyboard-race-book', name: 'Source already published', rowScope: { kind: 'all' } },
  }
  const publication: WorkflowDocument = { ...base, revision: base.revision + 1, nodes: [...base.nodes, source] }
  const receipt: StoryboardCanvasCreationReceipt = {
    operationId: 'owned-storyboard-race-parent', bookId: source.data.bookId, nodeId: source.id,
    workflowId: base.id, workspaceItemId: base.projectId, graphRevision: publication.revision,
  }
  const save = vi.fn(async (workflow: WorkflowDocument) => workflow)
  const autosave = new WorkflowAutosaveQueue(base, save)
  const gate = new WorkflowSelectionAutosaveGate()
  const rebase = vi.spyOn(gate, 'rebase'), finish = vi.spyOn(gate, 'finish')
  const canvasCommandClient = new CanvasCommandClient({
    applyCanvasCommand: async () => { throw Error('The creation publication must not submit a second Canvas command') },
  }, base)
  const reset = vi.spyOn(canvasCommandClient, 'reset')
  const historyRef = { current: createHistory(base) }
  const replaceHistory = vi.fn((history: typeof historyRef.current) => { historyRef.current = history })
  const selectionPromiseRef: { current: Promise<boolean> | undefined } = { current: undefined }
  const scheduleAutosave = vi.fn()
  const loaded = deferred<{ status: 'ready'; value: WorkflowDocument }>()
  const getWorkflow = vi.fn(() => loaded.promise)
  const createStoryboardOnCanvas = vi.fn(async () => receipt)
  const onError = vi.fn()
  const foundation = {
    historyRef, selectionPromiseRef,
    selectionInFlightRef: { current: false }, reloadingRef: { current: false },
    persistenceRef: { current: { status: 'idle' } }, mountedRef: { current: true },
    languageRef: { current: 'en' }, selectionAutosaveGateRef: { current: gate },
    setSelectionInFlight: vi.fn(), replaceHistory, reconcileNodeController: vi.fn(),
    selection: { reconcileSelection: vi.fn() },
    persistenceActions: { autosave, canvasCommandClient, clearSaveTimer: vi.fn(), scheduleAutosave },
  }
  const invoke = useCanvasStoryboardCreation({
    itemId: base.projectId, api: { createStoryboardOnCanvas }, queryClient: { getWorkflow }, onError,
  } as unknown as Parameters<typeof useCanvasStoryboardCreation>[0],
  foundation as unknown as Parameters<typeof useCanvasStoryboardCreation>[1])
  return { base, source, publication, receipt, autosave, save, gate, rebase, finish, canvasCommandClient, reset,
    historyRef, replaceHistory, scheduleAutosave, loaded, getWorkflow, createStoryboardOnCanvas, onError, foundation, invoke }
}

describe('Storyboard creation publication and deferred-save races', () => {
  it('rejects an obsolete publication before rebasing, so failure cleanup preserves the newer deletion and local move', async () => {
    const f = fixture()
    f.invoke({ x: 650, y: 210 })
    const completed = f.foundation.selectionPromiseRef.current
    expect(completed).toBeDefined()
    await vi.waitFor(() => expect(f.getWorkflow).toHaveBeenCalledTimes(1))

    // Main publishes N, then a different acknowledged command deletes the
    // source at N+1 while the earlier getWorkflow reply is still in flight.
    expect(f.autosave.acceptRemote(f.publication)).toBe(true)
    const removed = reduceCanvasOperations(f.publication, [{ type: 'remove_nodes', nodeIds: [f.source.id] }]).workflow
    const newer: WorkflowDocument = { ...removed, revision: f.publication.revision + 1 }
    expect(f.autosave.acceptRemote(newer)).toBe(true)
    f.canvasCommandClient.reset(newer)
    f.reset.mockClear() // Only mutations caused by processing the old reply count below.

    const anchor = newer.nodes[0]!
    const position = { x: anchor.position.x + 37, y: anchor.position.y + 19 }
    const operations: readonly CanvasOperation[] = [{ type: 'move_nodes', positions: {
      [anchor.id]: position,
    } }]
    const moved = reduceCanvasOperations(newer, operations).workflow
    const newerHistory = commitHistory(createHistory(newer), moved, operations)
    f.historyRef.current = newerHistory
    expect(f.gate.defer(moved, operations, newer)).toBe(true)

    f.loaded.resolve({ status: 'ready', value: f.publication })
    expect(await completed).toBe(false)
    expect(f.rebase).not.toHaveBeenCalled()
    expect(f.reset).not.toHaveBeenCalled()
    expect(f.replaceHistory).not.toHaveBeenCalled()
    expect(f.historyRef.current).toBe(newerHistory)
    expect(f.autosave.getAcknowledgedWorkflow()).toEqual(newer)
    expect(f.save).not.toHaveBeenCalled()
    expect(f.onError).toHaveBeenCalledTimes(1)
    expect(f.onError.mock.calls[0]?.[0]).toContain('storyboard_canvas_local_merge_conflict')
    expect(f.finish).toHaveBeenCalledTimes(1)
    expect(f.scheduleAutosave).toHaveBeenCalledTimes(1)
    expect(f.scheduleAutosave).toHaveBeenCalledWith(moved, operations, newer)
    const scheduled = f.scheduleAutosave.mock.calls[0]?.[0] as WorkflowDocument
    expect(scheduled.revision).toBe(newer.revision)
    expect(scheduled.nodes.some(node => node.id === f.source.id)).toBe(false)
    expect(scheduled.nodes.find(node => node.id === anchor.id)?.position).toEqual(position)
    expect(f.foundation.selectionInFlightRef.current).toBe(false)
    expect(f.gate.defer(moved, operations, newer)).toBe(false)
    expect(f.createStoryboardOnCanvas).toHaveBeenCalledTimes(1)
  })

  it('integrates one reversible creation through the complete hook when the exact document event preceded its reply', async () => {
    const f = fixture()
    f.invoke({ x: 650, y: 210 })
    const completed = f.foundation.selectionPromiseRef.current
    await vi.waitFor(() => expect(f.getWorkflow).toHaveBeenCalledTimes(1))

    // This is the ordinary document event path's already-acknowledged state.
    // The reply must add semantic creation history without resetting the client.
    expect(f.autosave.acceptRemote(f.publication)).toBe(true)
    f.canvasCommandClient.reset(f.publication)
    f.reset.mockClear()
    f.historyRef.current = { ...f.historyRef.current, present: structuredClone(f.publication) }
    f.loaded.resolve({ status: 'ready', value: structuredClone(f.publication) })

    expect(await completed).toBe(true)
    expect(f.reset).not.toHaveBeenCalled()
    expect(f.rebase).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.historyRef.current.pastOperations[0]?.forward).toEqual([
      { type: 'restore_nodes', nodes: [f.source], insertAt: f.base.nodes.length },
    ])
    expect(f.historyRef.current.present.nodes).toEqual(f.publication.nodes)
    const undone = undoHistory(f.historyRef.current)
    expect(undone.present.nodes.some(node => node.id === f.source.id)).toBe(false)
    const redone = redoHistory(undone)
    expect(redone.present.nodes).toEqual(f.publication.nodes)
    expect(redone.present.nodes.find(node => node.id === f.source.id)?.data).toEqual(f.source.data)
    expect(f.autosave.getAcknowledgedWorkflow()).toEqual(f.publication)
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    expect(f.finish).toHaveBeenCalledTimes(1)
    expect(f.foundation.setSelectionInFlight.mock.calls).toEqual([[true], [false]])
    expect(f.foundation.reconcileNodeController).toHaveBeenCalledWith(f.historyRef.current)
    expect(f.foundation.selection.reconcileSelection).toHaveBeenCalledWith(f.historyRef.current.present)
  })
})
