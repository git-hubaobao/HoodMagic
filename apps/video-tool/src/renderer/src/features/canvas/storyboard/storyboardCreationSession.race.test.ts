import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { CreateStoryboardOnCanvasRequest, StoryboardCanvasCreationReceipt } from '../../../../../shared/workbench/canvasStoryboardCreationContracts'
import { WorkflowAutosaveQueue, WorkflowSelectionAutosaveGate } from '../../../workflow/canvasLegacyAutosave'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { useCanvasStoryboardCreation } from './useCanvasStoryboardCreation'

// Each mount executes a fresh production hook closure with its own history,
// autosave and view refs. Only React scheduling and public Main IPC are doubles.
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function required<T>(value: T | undefined): T {
  expect(value).toBeDefined()
  if (value === undefined) throw Error('Expected fixture value')
  return value
}

function server() {
  const workflows = new Map<string, WorkflowDocument>()
  const operations = new Map<string, {
    request: CreateStoryboardOnCanvasRequest
    source: WorkflowStoryboardSourceNode
    receipt: StoryboardCanvasCreationReceipt
    published: boolean
  }>()
  let failure: 'before-publication' | 'lost-reply' | undefined
  const read = (itemId: string) => structuredClone(required(workflows.get(itemId)))
  const commit = async (request: CreateStoryboardOnCanvasRequest) => {
    let operation = operations.get(request.commandId)
    const workflow = read(request.workspaceItemId)
    if (!operation) {
      const id = String(operations.size + 1)
      const source: WorkflowStoryboardSourceNode = {
        id: `permanent-source-${id}`, type: 'storyboard_source', position: request.position,
        data: { bookId: `book-${id}`, rowScope: { kind: 'all' } },
      }
      operation = {
        request: structuredClone(request), source, published: false,
        receipt: { operationId: `parent-${id}`, bookId: source.data.bookId, nodeId: source.id,
          workflowId: workflow.id, workspaceItemId: request.workspaceItemId, graphRevision: workflow.revision + 1 },
      }
      operations.set(request.commandId, operation)
    } else {
      // Main fingerprints the complete original request, not just commandId.
      expect(request).toEqual(operation.request)
    }
    if (failure === 'before-publication') { failure = undefined; throw Error('storyboard_canvas_creation_not_committed') }
    if (!operation.published) {
      const published = { ...workflow, revision: workflow.revision + 1, nodes: [...workflow.nodes, operation.source] }
      workflows.set(request.workspaceItemId, published)
      operation.receipt = { ...operation.receipt, graphRevision: published.revision }
      operation.published = true
    }
    if (failure === 'lost-reply') { failure = undefined; throw Error('lost creation reply') }
    return structuredClone(operation.receipt)
  }
  const api = { createStoryboardOnCanvas: vi.fn(commit) }
  const addCanvas = (itemId: string, workflowOwnerId = itemId) => {
    const workflow = createPrimaryWorkflow(workflowOwnerId, '2026-10-18T00:00:00.000Z')
    workflows.set(itemId, workflow)
    return workflow
  }
  return { api, commit, read, workflows, operations, addCanvas,
    failNext: (value: typeof failure) => { failure = value } }
}

function mount(main: ReturnType<typeof server>, itemId: string) {
  const base = main.read(itemId)
  const save = vi.fn(async (workflow: WorkflowDocument) => {
    const saved = { ...workflow, revision: main.read(itemId).revision + 1 }
    main.workflows.set(itemId, saved)
    return saved
  })
  const autosave = new WorkflowAutosaveQueue(base, save)
  const gate = new WorkflowSelectionAutosaveGate()
  const client = new CanvasCommandClient({ applyCanvasCommand: async () => { throw Error('Unexpected second publication') } }, base)
  const historyRef = { current: createHistory(base) }
  const getWorkflow = vi.fn(async (id: string) => ({ status: 'ready' as const, value: main.read(id) }))
  const foundation = {
    historyRef, selectionPromiseRef: { current: undefined as Promise<boolean> | undefined },
    selectionInFlightRef: { current: false }, reloadingRef: { current: false },
    persistenceRef: { current: { status: 'idle' } }, mountedRef: { current: true },
    languageRef: { current: 'en' }, selectionAutosaveGateRef: { current: gate },
    setSelectionInFlight: vi.fn(), replaceHistory: vi.fn((history: typeof historyRef.current) => { historyRef.current = history }),
    reconcileNodeController: vi.fn(), selection: { reconcileSelection: vi.fn() },
    persistenceActions: { autosave, canvasCommandClient: client, clearSaveTimer: vi.fn(), scheduleAutosave: vi.fn() },
  }
  const onError = vi.fn()
  const invoke = useCanvasStoryboardCreation(
    { itemId, api: main.api, queryClient: { getWorkflow }, onError } as unknown as Parameters<typeof useCanvasStoryboardCreation>[0],
    foundation as unknown as Parameters<typeof useCanvasStoryboardCreation>[1],
  )
  const run = (position = { x: 640, y: 210 }) => {
    invoke(position)
    const pending = foundation.selectionPromiseRef.current
    return required(pending)
  }
  return { foundation, historyRef, getWorkflow, onError, autosave, save, invoke, run,
    unmount: () => { foundation.mountedRef.current = false } }
}

function expectRecoverableCreation(host: ReturnType<typeof mount>, source: WorkflowStoryboardSourceNode) {
  const history = host.historyRef.current
  expect(history.present.nodes.filter(node => node.id === source.id)).toEqual([source])
  expect(history.pastOperations).toHaveLength(1)
  expect(required(history.pastOperations[0]).forward[0]).toMatchObject({ type: 'restore_nodes', nodes: [source] })
  const undone = undoHistory(history)
  expect(undone.present.nodes.some(node => node.id === source.id)).toBe(false)
  expect(redoHistory(undone).present.nodes.find(node => node.id === source.id)).toEqual(source)
}

describe('Storyboard creation recovery across Canvas mounts', () => {
  it('creates and recovers a storyboard through the actual task while retaining a distinct legacy graph owner', async () => {
    const main = server(), taskId = 'legacy-canvas-task', ownerId = 'original-workflow-owner'
    const base = main.addCanvas(taskId, ownerId), first = mount(main, taskId)
    main.failNext('lost-reply')
    expect(await first.run()).toBe(false)
    const original = structuredClone(required(main.api.createStoryboardOnCanvas.mock.calls[0])[0])
    expect(original.workspaceItemId).toBe(taskId)
    first.unmount()
    const reopened = mount(main, taskId)
    expect(await reopened.run()).toBe(true)
    const operation = required([...main.operations.values()][0])
    expect(main.api.createStoryboardOnCanvas.mock.calls.map(([request]) => request)).toEqual([original, original])
    expect(operation.receipt).toMatchObject({ workspaceItemId: taskId, workflowId: base.id })
    expect(reopened.historyRef.current.present).toMatchObject({ id: base.id, projectId: ownerId })
    expectRecoverableCreation(reopened, operation.source)
    expect(reopened.onError).not.toHaveBeenCalled()
    expect(main.operations.size).toBe(1)
  })

  it.each(['before-publication', 'lost-reply'] as const)('recovers the same request/book/node after %s and a Canvas remount', async failure => {
    const main = server(), base = main.addCanvas('canvas-a'), first = mount(main, 'canvas-a')
    main.failNext(failure)
    expect(await first.run()).toBe(false)
    const original = structuredClone(required(main.api.createStoryboardOnCanvas.mock.calls[0])[0])
    first.unmount()

    // A different acknowledged graph revision and click position must not
    // alter the retained request fingerprint on recovery.
    const moved = main.read('canvas-a')
    main.workflows.set('canvas-a', { ...moved, revision: moved.revision + 1,
      nodes: moved.nodes.map((node, index) => index === 0 ? { ...node, position: { x: 78, y: 91 } } : node) })
    const recovered = mount(main, 'canvas-a')
    recovered.foundation.languageRef.current = 'zh'
    expect(await recovered.run({ x: 999, y: 888 })).toBe(true)
    expect(main.api.createStoryboardOnCanvas.mock.calls.map(([request]) => request)).toEqual([original, original])
    expect(main.operations.size).toBe(1)
    const operation = required(main.operations.get(original.commandId))
    expect(operation.receipt.operationId).toBe('parent-1')
    expectRecoverableCreation(recovered, operation.source)
    expect(recovered.historyRef.current.present.nodes[0]?.position).toEqual({ x: 78, y: 91 })
    expect(main.read('canvas-a').nodes).toHaveLength(base.nodes.length + 1)

    // Completion releases the pending request, so a genuinely new creation is allowed.
    expect(await recovered.run({ x: 1200, y: 0 })).toBe(true)
    expect(required(main.api.createStoryboardOnCanvas.mock.calls[2])[0].commandId).not.toBe(original.commandId)
    expect(main.operations.size).toBe(2)
    expect(recovered.historyRef.current.pastOperations).toHaveLength(2)
  })

  it('retains a received operation receipt across a failed graph read without resubmitting creation', async () => {
    const main = server(); main.addCanvas('canvas-a')
    const first = mount(main, 'canvas-a')
    first.getWorkflow.mockRejectedValueOnce(Error('lost graph read'))
    expect(await first.run()).toBe(false)
    first.unmount()
    const recovered = mount(main, 'canvas-a')
    expect(await recovered.run()).toBe(true)
    expect(main.api.createStoryboardOnCanvas).toHaveBeenCalledTimes(1)
    expectRecoverableCreation(recovered, required([...main.operations.values()][0]).source)
    expect(recovered.onError).not.toHaveBeenCalled()
  })

  it('keeps other Canvas saves/creation independent while an unmounted owner awaits its late receipt', async () => {
    const main = server(); main.addCanvas('canvas-a'); main.addCanvas('canvas-b')
    const reply = deferred<StoryboardCanvasCreationReceipt>()
    main.api.createStoryboardOnCanvas.mockImplementationOnce(async request => { await main.commit(request); return reply.promise })
    const first = mount(main, 'canvas-a'), pending = first.run()
    await vi.waitFor(() => expect(main.operations.size).toBe(1))
    const original = required([...main.operations.values()][0])
    first.unmount()
    const recovered = mount(main, 'canvas-a')
    recovered.invoke({ x: 1, y: 2 })
    expect(recovered.foundation.selectionPromiseRef.current).toBeUndefined()
    expect(main.api.createStoryboardOnCanvas).toHaveBeenCalledTimes(1)

    const unrelated = mount(main, 'canvas-b'), changed = { ...unrelated.historyRef.current.present, name: 'Independent save' }
    await unrelated.autosave.flush(changed)
    unrelated.historyRef.current = createHistory(main.read('canvas-b'))
    expect(unrelated.save).toHaveBeenCalledOnce()
    expect(await unrelated.run()).toBe(true)
    expect(main.api.createStoryboardOnCanvas).toHaveBeenCalledTimes(2)
    reply.resolve(original.receipt)
    expect(await pending).toBe(false)
    expect(first.foundation.replaceHistory).not.toHaveBeenCalled()
    expect(first.getWorkflow).not.toHaveBeenCalled()
    expect(first.onError).not.toHaveBeenCalled()

    expect(await recovered.run()).toBe(true)
    expect(main.api.createStoryboardOnCanvas).toHaveBeenCalledTimes(2)
    expectRecoverableCreation(recovered, original.source)
    expect(main.operations.size).toBe(2)
    expect(unrelated.historyRef.current.present.nodes.some(node => node.id === original.source.id)).toBe(false)
  })

  it('does not resurrect a published source removed before receipt recovery on a new mount', async () => {
    const main = server(); main.addCanvas('canvas-a')
    const first = mount(main, 'canvas-a')
    first.getWorkflow.mockRejectedValueOnce(Error('lost graph read'))
    expect(await first.run()).toBe(false)
    first.unmount()
    const source = required([...main.operations.values()][0]).source
    const deleted = main.read('canvas-a')
    main.workflows.set('canvas-a', { ...deleted, revision: deleted.revision + 1, nodes: deleted.nodes.filter(node => node.id !== source.id) })
    const recovered = mount(main, 'canvas-a')
    expect(await recovered.run()).toBe(true)
    expect(main.api.createStoryboardOnCanvas).toHaveBeenCalledTimes(1)
    expect(recovered.historyRef.current.present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(recovered.historyRef.current.pastOperations).toHaveLength(0)
    expect(main.operations.size).toBe(1)
  })
})
