import { createPrimaryWorkflow, reduceCanvasOperations, type CanvasOperation, type WorkflowDocument, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useCallback: (fn: unknown) => fn, useRef: (value: unknown) => ({ current: value }) }))
vi.mock('../../storyboard/storyboardHostSessions', () => ({ flushStoryboardBookHosts: vi.fn(), flushStoryboardHost: vi.fn() }))
import { createHistory, commitHistory, undoHistory } from '../../../workflow/history'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import { useCanvasDocumentEditing } from './useCanvasDocumentEditing'

function deferred() {
  let resolve!: () => void, reject!: (error: unknown) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const settle = async () => { for (let count = 0; count < 8; count++) await Promise.resolve() }
const fixture = () => {
  const base = createPrimaryWorkflow('barrier-canvas', '2026-10-17T00:00:00Z')
  const node: WorkflowStoryboardSourceNode = { id: 'permanent-source', type: 'storyboard_source', position: { x: 500, y: 50 }, data: { bookId: 'book-1', rowScope: { kind: 'all' } } }
  const withSource = { ...base, nodes: [...base.nodes, node] }
  const created = commitHistory(createHistory(base), withSource, [{ type: 'restore_nodes', nodes: [node] }])
  const historyRef = { current: created }
  const save = vi.fn(), error = vi.fn(), conflict = vi.fn()
  const gate = deferred()
  const before = vi.fn((current: WorkflowDocument, target: WorkflowDocument) =>
    current.nodes.some(n => n.type === 'storyboard_source' && !target.nodes.some(candidate => candidate.id === n.id)) ? gate.promise : undefined)
  const editing = useCanvasDocumentEditing({
    cancelPointer: vi.fn(), beforeRemovingStoryboardNodes: before, onStoryboardSaveError: error,
    mountedRef: { current: true }, historyRef,
    nodeControllerRef: { current: { pointer: { phase: 'idle' } } } as never,
    persistenceRef: { current: { status: 'idle' } } as never,
    reconcileNodeController: vi.fn() as never, reconcileSelection: vi.fn(),
    reportHistoryIdentityConflict: conflict, replaceHistory: next => { historyRef.current = next },
    scheduleAutosave: save,
  })
  const remove: CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: [node.id] }]
  return { base, node, withSource, created, historyRef, save, error, conflict, gate, before, editing, remove }
}

describe('Canvas Storyboard removal save barrier', () => {
  it('keeps the editor mounted and leaves history untouched until direct removal saves successfully', async () => {
    const f = fixture(), target = reduceCanvasOperations(f.withSource, f.remove).workflow
    expect(f.editing.commitDocument(target, f.remove)).toBe(false)
    expect(f.historyRef.current).toBe(f.created)
    expect(f.save).not.toHaveBeenCalled()
    f.gate.resolve(); await settle()
    expect(f.historyRef.current.present.nodes.some(node => node.id === f.node.id)).toBe(false)
    expect(f.historyRef.current.past).toHaveLength(2)
    expect(f.save).toHaveBeenCalledOnce()
  })
  it('rejects save/IME failure without moving the graph or its history cursor', async () => {
    const f = fixture()
    f.editing.undo()
    expect(f.historyRef.current).toBe(f.created)
    f.gate.reject(Error('storyboard_composition_pending')); await settle()
    expect(f.historyRef.current).toBe(f.created)
    expect(f.save).not.toHaveBeenCalled()
    expect(f.error).toHaveBeenCalledOnce()
  })
  it('undoes creation only after save, then redoes it with the same book and permanent node identities', async () => {
    const f = fixture()
    f.editing.undo(); f.gate.resolve(); await settle()
    expect(f.historyRef.current.present.nodes.some(node => node.id === f.node.id)).toBe(false)
    f.editing.redo()
    expect(f.historyRef.current.present.nodes.find(node => node.id === f.node.id)).toEqual(f.node)
    expect(f.historyRef.current.pastOperations.at(-1)?.forward[0]?.type).toBe('restore_nodes')
  })
  it('also guards redo of a deletion', async () => {
    const f = fixture()
    const removed = reduceCanvasOperations(f.withSource, f.remove).workflow
    const deleted = commitHistory(f.created, removed, f.remove)
    f.historyRef.current = undoHistory(deleted)
    const before = f.historyRef.current
    f.editing.redo()
    expect(f.historyRef.current).toBe(before)
    f.gate.resolve(); await settle()
    expect(f.historyRef.current.present.nodes.some(node => node.id === f.node.id)).toBe(false)
  })
  it('rechecks graph identity after waiting and preserves newer edits instead of applying a stale delete', async () => {
    const f = fixture()
    f.editing.undo()
    const local = { ...f.withSource, nodes: f.withSource.nodes.map((node, index) => index ? node : { ...node, position: { x: 78, y: 91 } }) }
    f.historyRef.current = commitHistory(f.historyRef.current, local, deriveCanvasOperations(f.withSource, local))
    f.gate.resolve(); await settle()
    expect(f.historyRef.current.present.nodes.some(node => node.id === f.node.id)).toBe(true)
    expect(f.historyRef.current.present.nodes[0]?.position).toEqual({ x: 78, y: 91 })
    expect(f.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'storyboard_canvas_changed_while_saving' }))
    expect(f.save).not.toHaveBeenCalled()
  })
  it('keeps ordinary non-removing graph edits synchronous', () => {
    const f = fixture()
    const local = { ...f.withSource, nodes: f.withSource.nodes.map((node, index) => index ? node : { ...node, position: { x: 10, y: 20 } }) }
    expect(f.editing.commitDocument(local, deriveCanvasOperations(f.withSource, local))).toBe(true)
    expect(f.save).toHaveBeenCalledOnce()
  })
})
