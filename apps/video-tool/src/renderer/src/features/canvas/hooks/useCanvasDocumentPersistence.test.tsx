import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkflowSelectionAutosaveGate } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, commitHistory, createHistory } from '../../../workflow/history'
import { useCanvasDocumentPersistence } from './useCanvasDocumentPersistence'
import { CANVAS_PERSISTENCE_LEAVE_TIMEOUT_MS, CanvasPersistenceWaitExpiredError } from './canvasPersistenceWait'

afterEach(() => vi.useRealTimers())

describe('useCanvasDocumentPersistence', () => {
  it('settles an explicitly rejected connection locally and saves unrelated edits under a new command', async () => {
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('rejected-connection')
    const edge = { ...initial.edges[0]!, id: 'invalid-new-edge' }
    const draft = { ...initial, nodes: initial.nodes.map(node => ({ ...node, position: { x: 900, y: 300 } })), edges: [...initial.edges, edge] }
    const historyRef = { current: createHistory(draft) }
    const rejected = vi.fn((corrected: WorkflowDocument) => { historyRef.current = createHistory(corrected) })
    const requests: string[] = []
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: {
          applyCanvasCommand: async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
            requests.push(command.commandId)
            if (requests.length === 1) return { ok: false, rejected: { code: 'canvas_reference_invalid', stage: 'reference_validation', edgeId: edge.id, nodeId: edge.targetNodeId, committed: false, retryable: false } }
            const saved = { ...reduceCanvasOperations(initial, command.operations).workflow, revision: initial.revision + 1 }
            return { ok: true, result: { commandId: command.commandId, workflow: saved, graphRevision: saved.revision, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
          }, checkpointCanvasRecovery: async () => undefined,
        } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(), onReferenceRejected: rejected,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    const saved = await actions.autosave.flush(draft)
    expect(saved.edges).toEqual(initial.edges)
    expect(saved.nodes).toEqual(draft.nodes)
    expect(rejected).toHaveBeenCalledOnce()
    expect(new Set(requests).size).toBe(2)
    expect(actions.autosave.getSnapshot().status).toBe('idle')
  })
  it('settles a frame-field rejection without an edge identity and preserves unrelated edits', async () => {
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('rejected-connection')
    const draft = structuredClone(initial)
    const target = draft.nodes.find(node => node.type === 'video_generation')!
    if (target.type !== 'video_generation') throw Error('fixture')
    target.position = { x: 900, y: 300 }
    target.data.frameInputs = { version: 1, slots: [{ role: 'first_frame', edgeId: 'missing', sourceNodeId: 'source', source: { kind: 'asset', assetId: 'bad' } }] }
    const historyRef = { current: createHistory(draft) }
    const rejected = vi.fn((corrected: WorkflowDocument) => { historyRef.current = createHistory(corrected) })
    const requests: string[] = []
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: {
          applyCanvasCommand: async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
            requests.push(command.commandId)
            if (requests.length === 1) return { ok: false, rejected: { code: 'canvas_frame_dependency_invalid', stage: 'reference_validation', nodeId: target.id, field: `nodes.${target.id}.data.frameInputs`, committed: false, retryable: false } }
            const saved = { ...reduceCanvasOperations(initial, command.operations).workflow, revision: initial.revision + 1 }
            return { ok: true, result: { commandId: command.commandId, workflow: saved, graphRevision: saved.revision, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
          }, checkpointCanvasRecovery: async () => undefined,
        } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(), onReferenceRejected: rejected,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    const saved = await actions.autosave.flush(draft)
    expect(saved.edges).toEqual(initial.edges)
    expect(saved.nodes.find(node => node.id === target.id)?.position).toEqual(target.position)
    expect(saved.nodes.find(node => node.id === target.id)?.data).toEqual(initial.nodes.find(node => node.id === target.id)?.data)
    expect(rejected).toHaveBeenCalledOnce()
    expect(new Set(requests).size).toBe(2)
    expect(actions.autosave.getSnapshot().status).toBe('idle')
  })
  it('resolves a restored unknown command even when the editable draft was undone to the acknowledged graph', async () => {
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('restored-unknown-undo')
    const target = structuredClone(initial); target.nodes[0]!.position.x += 100
    const pendingCommand = { envelope: { commandId: 'original-unknown', workflowId: initial.id, expectedGraphRevision: initial.revision, operations: [{ type: 'move_nodes' as const, positions: { [target.nodes[0]!.id]: target.nodes[0]!.position } }] }, target }
    let saved = structuredClone(initial)
    const requests: string[] = []
    const checkpoints: import('../../../../../shared/ipc/canvasRecovery').CanvasRecoveryCheckpoint[] = []
    const restoredRecovery = { version: 1 as const, id: 'recovery', kind: 'pending' as const, workflowId: initial.id, workspaceItemId: initial.projectId, sessionId: 'restored-session', draftRevision: 7, baseRevision: initial.revision, contentHash: 'hash', updatedAt: initial.updatedAt, workflow: initial, pendingCommand }
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: {
          applyCanvasCommand: async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
            requests.push(command.commandId)
            saved = { ...reduceCanvasOperations(saved, command.operations).workflow, revision: saved.revision + 1 }
            return { ok: true, result: { commandId: command.commandId, graphRevision: saved.revision, workflow: saved, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
          },
          checkpointCanvasRecovery: async (request: import('../../../../../shared/ipc/canvasRecovery').CanvasRecoveryCheckpoint) => { checkpoints.push(request); return { id: 'recovery', workflowId: request.workflow.id, draftRevision: request.draftRevision, contentHash: 'hash' } },
          confirmCanvasRecovery: async () => false,
        } as never,
        historyRef: { current: createHistory(initial) }, initialWorkflow: initial, restoredRecovery,
        mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(), persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    await actions.autosave.flush(initial)
    expect(requests).toHaveLength(2)
    expect(requests[0]).toBe('original-unknown')
    expect(saved.nodes).toEqual(initial.nodes)
    expect(saved.revision).toBe(initial.revision + 2)
    expect(checkpoints).toEqual([])
    expect(actions.canvasCommandClient.exportPendingCommand()).toBeUndefined()
  })
  it.each(['key order', 'server receipts', 'optional undefined'] as const)('does not checkpoint or save acknowledged content that differs only in %s', async (difference) => {
    const saved: WorkflowDocument = { ...createPrimaryWorkflow('recovery-acknowledged', '2026-10-05T07:58:40.836Z'), revision: 6 }
    const draft: WorkflowDocument = difference === 'key order'
      ? JSON.parse(JSON.stringify(saved, (_key, item: unknown) =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
          ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
          : item,
      ))
      : structuredClone(saved)
    if (difference === 'server receipts') {
      saved.appliedCanvasCommands = [{ commandId: 'main-ack', graphRevision: 6, changedNodeIds: [], changedEdgeIds: [], appliedAt: saved.updatedAt }]
    }
    if (difference === 'optional undefined') {
      const node = draft.nodes.find((item) => item.type === 'video_generation')
      if (node?.type !== 'video_generation') throw new Error('Video fixture is missing.')
      node.data.seed = undefined
    }
    const checkpointCanvasRecovery = vi.fn()
    const applyCanvasCommand = vi.fn()
    const historyRef = { current: createHistory(draft) }
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: { checkpointCanvasRecovery, applyCanvasCommand } as never,
        historyRef, initialWorkflow: saved, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(),
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: 6 } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.scheduleAutosave(draft)
    await actions.disposePersistence()
    expect(checkpointCanvasRecovery).not.toHaveBeenCalled()
    expect(applyCanvasCommand).not.toHaveBeenCalled()
    expect(actions.autosave.getSnapshot()).toEqual({ status: 'idle', acknowledgedRevision: 6 })
  })

  it('rejects a conflicted leave without creating a recovery copy or asking for a recovery decision', async () => {
    const initial = createPrimaryWorkflow('leave-conflict')
    const historyRef = { current: createHistory(initial) }
    const checkpointCanvasRecovery = vi.fn()
    const prepareCanvasLeave = vi.fn()
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: { checkpointCanvasRecovery, prepareCanvasLeave } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(),
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.reportHistoryIdentityConflict(new Error('Canvas history identity conflict'))
    await expect(actions.disposePersistence(true)).rejects.toThrow('Canvas save conflict.')
    expect(prepareCanvasLeave).not.toHaveBeenCalled()
    expect(checkpointCanvasRecovery).not.toHaveBeenCalled()
  })

  it('saves immediately when recovery checkpoint and confirmation never settle', async () => {
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('formal-save-independent')
    const draft = structuredClone(initial)
    draft.nodes[0]!.position.x += 100
    const checkpointCanvasRecovery = vi.fn(() => new Promise<never>(() => {}))
    const confirmCanvasRecovery = vi.fn(() => new Promise<never>(() => {}))
    const prepareCanvasLeave = vi.fn()
    const historyRef = { current: createHistory(draft) }
    let saved = structuredClone(initial)
    const applyCanvasCommand = vi.fn(async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
      saved = { ...reduceCanvasOperations(saved, command.operations).workflow, revision: saved.revision + 1 }
      return { ok: true as const, result: { commandId: command.commandId, graphRevision: saved.revision, workflow: saved, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
    })
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: { applyCanvasCommand, checkpointCanvasRecovery, confirmCanvasRecovery, prepareCanvasLeave } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(),
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.scheduleAutosave(draft)
    expect(applyCanvasCommand).toHaveBeenCalledOnce()
    await expect(actions.disposePersistence(true)).resolves.toBeUndefined()
    expect(saved.nodes).toEqual(draft.nodes)
    expect(actions.autosave.getSnapshot()).toEqual({ status: 'idle', acknowledgedRevision: initial.revision + 1 })
    expect(checkpointCanvasRecovery).not.toHaveBeenCalled()
    expect(confirmCanvasRecovery).not.toHaveBeenCalled()
    expect(prepareCanvasLeave).not.toHaveBeenCalled()
  })

  it('bounds leaving a pending formal save and retains its command without a late flush', async () => {
    vi.useFakeTimers()
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('leave-pending-save')
    const draft = structuredClone(initial)
    draft.nodes[0]!.position.x += 100
    const historyRef = { current: createHistory(draft) }
    let finish!: () => void
    const suspended = new Promise<void>(resolve => { finish = resolve })
    const applyCanvasCommand = vi.fn(async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
      await suspended
      const saved = { ...reduceCanvasOperations(initial, command.operations).workflow, revision: initial.revision + 1 }
      return { ok: true as const, result: { commandId: command.commandId, graphRevision: saved.revision, workflow: saved, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
    })
    const checkpointCanvasRecovery = vi.fn()
    const prepareCanvasLeave = vi.fn()
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: { applyCanvasCommand, checkpointCanvasRecovery, prepareCanvasLeave } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true }, onCanvasAcknowledged: vi.fn(),
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.scheduleAutosave(draft)
    const original = actions.canvasCommandClient.exportPendingCommand()
    expect(original).toBeDefined()
    let settled = false
    const leaving = actions.disposePersistence(true).finally(() => { settled = true })
    const rejected = expect(leaving).rejects.toBeInstanceOf(CanvasPersistenceWaitExpiredError)
    await vi.advanceTimersByTimeAsync(CANVAS_PERSISTENCE_LEAVE_TIMEOUT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    expect(settled).toBe(true)
    expect(actions.canvasCommandClient.exportPendingCommand()).toEqual(original)
    expect(applyCanvasCommand).toHaveBeenCalledOnce()
    expect(checkpointCanvasRecovery).not.toHaveBeenCalled()
    expect(prepareCanvasLeave).not.toHaveBeenCalled()

    const newer = structuredClone(draft)
    newer.nodes[0]!.position.x += 200
    historyRef.current = commitHistory(historyRef.current, newer)
    finish()
    await actions.autosave.settleInFlight()
    await Promise.resolve()
    // Completion of the expired leave cannot submit the snapshot from a later visit.
    expect(applyCanvasCommand).toHaveBeenCalledOnce()
    expect(historyRef.current.present.nodes).toEqual(newer.nodes)
    expect(actions.canvasCommandClient.exportPendingCommand()).toBeUndefined()
  })

  it('saves the latest queued edits after an older acknowledgement without restoring the old snapshot', async () => {
    const { reduceCanvasOperations } = await import('@hoodmagic/video-core')
    const initial = createPrimaryWorkflow('latest-autosave')
    const first = structuredClone(initial)
    first.nodes[0]!.position.x += 100
    const firstPrompt = first.nodes.find(node => node.type === 'prompt')
    if (firstPrompt?.type !== 'prompt') throw new Error('Expected prompt fixture.')
    firstPrompt.data.text = 'first saved prompt'
    const intermediate = structuredClone(first)
    intermediate.nodes[0]!.position.x += 200
    const intermediatePrompt = intermediate.nodes.find(node => node.type === 'prompt')!
    if (intermediatePrompt.type !== 'prompt') throw new Error('Expected prompt fixture.')
    intermediatePrompt.data.text = 'intermediate prompt'
    const latest = structuredClone(intermediate)
    latest.nodes[0]!.position.x += 300
    latest.nodes[1]!.position.y += 400
    const latestPrompt = latest.nodes.find(node => node.type === 'prompt')!
    if (latestPrompt.type !== 'prompt') throw new Error('Expected prompt fixture.')
    latestPrompt.data.text = 'latest prompt and unrelated node movement'
    const historyRef = { current: createHistory(first) }
    let finish!: () => void
    const suspended = new Promise<void>(resolve => { finish = resolve })
    let saved = structuredClone(initial)
    const applyCanvasCommand = vi.fn(async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => {
      if (command.expectedGraphRevision === initial.revision) await suspended
      saved = { ...reduceCanvasOperations(saved, command.operations).workflow, revision: saved.revision + 1 }
      return { ok: true as const, result: { commandId: command.commandId, graphRevision: saved.revision, workflow: saved, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false } }
    })
    let actions!: ReturnType<typeof useCanvasDocumentPersistence>
    function Harness() {
      actions = useCanvasDocumentPersistence({
        api: { applyCanvasCommand } as never,
        historyRef, initialWorkflow: initial, mountedRef: { current: true },
        onCanvasAcknowledged: ack => { historyRef.current = acknowledgeCanvasHistory(historyRef.current, ack.workflow, ack.nodeIdentityAssignments) },
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: initial.revision } }, saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() }, selectionPromiseRef: { current: undefined }, setPersistence: vi.fn(),
      }); return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.scheduleAutosave(first)
    historyRef.current = commitHistory(historyRef.current, intermediate)
    actions.scheduleAutosave(intermediate)
    historyRef.current = commitHistory(historyRef.current, latest)
    actions.scheduleAutosave(latest)
    const leaving = actions.disposePersistence()
    finish()
    await leaving
    expect(applyCanvasCommand).toHaveBeenCalledTimes(2)
    expect(saved.nodes).toEqual(latest.nodes)
    expect(historyRef.current.present.nodes).toEqual(latest.nodes)
    expect(actions.autosave.getAcknowledgedWorkflow().nodes).toEqual(latest.nodes)
    expect(actions.autosave.getSnapshot()).toEqual({ status: 'idle', acknowledgedRevision: initial.revision + 2 })
  })
  it('sends a semantic command to Main in the same turn and exposes disposal completion', async () => {
    const initial = createPrimaryWorkflow('canvas-immediate-persistence')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const replacement = {
      ...structuredClone(prompt),
      data: { ...prompt.data, text: 'persist immediately' },
    }
    const next = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === prompt.id ? replacement : structuredClone(node))),
    }
    const applyCanvasCommand = vi.fn(async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => ({
      ok: true as const,
      result: {
        commandId: command.commandId,
        workflow: { ...next, revision: initial.revision + 1 },
        graphRevision: initial.revision + 1,
        changedNodeIds: [prompt.id],
        changedEdgeIds: [],
      },
    }))
    const historyRef = { current: createHistory(initial) }
    const persistenceRef = {
      current: { status: 'idle' as const, acknowledgedRevision: initial.revision },
    }
    let actions: ReturnType<typeof useCanvasDocumentPersistence> | undefined
    const Harness = () => {
      actions = useCanvasDocumentPersistence({
        api: {
          applyCanvasCommand,
          checkpointCanvasRecovery: vi.fn(async (request: import('../../../../../shared/ipc/canvasRecovery').CanvasRecoveryCheckpoint) => ({ id: 'copy', workflowId: request.workflow.id, draftRevision: request.draftRevision, contentHash: `hash-${request.draftRevision}` })),
          confirmCanvasRecovery: vi.fn(async () => true),
        } as never,
        historyRef,
        initialWorkflow: initial,
        mountedRef: { current: true },
        onCanvasAcknowledged: vi.fn(),
        persistenceRef,
        saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() },
        selectionPromiseRef: { current: undefined },
        setPersistence: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Persistence actions were not captured.')

    historyRef.current = commitHistory(historyRef.current, next)
    actions.scheduleAutosave(next, [{ type: 'replace_nodes', nodes: [replacement] }], initial)

    expect(applyCanvasCommand).toHaveBeenCalledOnce()
    await expect(actions.disposePersistence()).resolves.toBeUndefined()
  })

  it('replaces a Renderer draft ID with the permanent identity returned by Main', async () => {
    const initial = createPrimaryWorkflow('canvas-main-identity-acknowledgement')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-text' }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const saved = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: 'text-2' }],
      appliedCanvasCommands: [
        {
          commandId: 'main-allocated-text',
          graphRevision: initial.revision + 1,
          changedNodeIds: ['text-2'],
          changedEdgeIds: [],
          nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
          appliedAt: initial.updatedAt,
        },
      ],
    }
    const applyCanvasCommand = vi.fn(async (command: import('@hoodmagic/video-core').CanvasCommandEnvelope) => ({
      ok: true as const,
      result: {
        commandId: command.commandId,
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: ['text-2'],
        changedEdgeIds: [],
        nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
        duplicate: false,
      },
    }))
    const historyRef = { current: createHistory(initial) }
    const persistenceRef = {
      current: { status: 'idle' as const, acknowledgedRevision: initial.revision },
    }
    let actions: ReturnType<typeof useCanvasDocumentPersistence> | undefined
    const Harness = () => {
      actions = useCanvasDocumentPersistence({
        api: {
          applyCanvasCommand,
          checkpointCanvasRecovery: vi.fn(async (request: import('../../../../../shared/ipc/canvasRecovery').CanvasRecoveryCheckpoint) => ({ id: 'copy', workflowId: request.workflow.id, draftRevision: request.draftRevision, contentHash: `hash-${request.draftRevision}` })),
          confirmCanvasRecovery: vi.fn(async () => true),
        } as never,
        historyRef,
        initialWorkflow: initial,
        mountedRef: { current: true },
        onCanvasAcknowledged: (acknowledgement) => {
          historyRef.current = acknowledgeCanvasHistory(
            historyRef.current,
            acknowledgement.workflow,
            acknowledgement.nodeIdentityAssignments,
          )
        },
        persistenceRef,
        saveTimerRef: { current: undefined },
        selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() },
        selectionPromiseRef: { current: undefined },
        setPersistence: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Persistence actions were not captured.')

    historyRef.current = commitHistory(createHistory(initial), local, [{ type: 'add_nodes', nodes: [draft] }])
    actions.scheduleAutosave(local, [{ type: 'add_nodes', nodes: [draft] }], initial)
    await expect(actions.disposePersistence()).resolves.toBeUndefined()

    expect(historyRef.current.present.nodes.map((node) => node.id)).toContain('text-2')
    expect(historyRef.current.present.nodes.map((node) => node.id)).not.toContain('renderer-draft-text')
    expect(historyRef.current.pastOperations[0]?.forward).toEqual([
      { type: 'restore_nodes', nodes: [{ ...draft, id: 'text-2' }] },
    ])
  })
})
