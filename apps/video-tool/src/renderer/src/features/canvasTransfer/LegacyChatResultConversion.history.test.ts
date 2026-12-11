import { createCanvasPrimaryWorkflow, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatResultCanvasTransferredEvent } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { createHistory, redoHistory, undoHistory, type WorkflowHistory } from '../../workflow/history'
import { useCanvasWorkflowEvents } from '../canvas/hooks/useCanvasWorkflowEvents'
import { LegacyChatResultConversionController } from './LegacyChatResultConversionController'

const effects = vi.hoisted(() => ({ cleanup: [] as Array<() => void> }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (initial: unknown) => ({ current: initial }),
  useEffect: (effect: () => (() => void) | undefined) => {
    const cleanup = effect()
    if (cleanup) effects.cleanup.push(cleanup)
  },
}))
afterEach(() => {
  for (const cleanup of effects.cleanup.splice(0)) cleanup()
})

let fixtureSequence = 0
function fixture(dirty = false) {
  // Independent operations/Canvases must not reuse a profile-journal tombstone.
  // Replays within a fixture deliberately keep the same permanent identity.
  const sequence = ++fixtureSequence
  const old: WorkflowNode = {
    id: 'legacy-node',
    type: 'imported_result',
    groupId: 'group-A',
    position: { x: 123, y: 456 },
    data: {
      name: 'Kept original name',
      mediaKind: 'image',
      reference: { snapshotId: 'immutable-original', outputId: 'image' },
    },
  }
  const target: WorkflowNode = {
    id: 'downstream',
    type: 'image_generation',
    position: { x: 700, y: 300 },
    data: {
      label: 'Downstream',
      prompt: 'Use reference',
      providerProfileId: 'provider',
      modelConfigId: 'image',
      size: 'auto',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const prompt: WorkflowNode = {
    id: 'unrelated-prompt',
    type: 'prompt',
    position: { x: 0, y: 0 },
    data: { label: 'Other work', text: 'Saved text' },
  }
  const before: WorkflowDocument = {
    ...createCanvasPrimaryWorkflow(`canvas-history-conversion-${sequence}`),
    revision: 5,
    nodes: [old, target, prompt],
    groups: [{ id: 'group-A', name: 'Preserved group' }],
    edges: [
      {
        id: 'kept-edge',
        sourceNodeId: old.id,
        sourceHandle: 'image',
        targetNodeId: target.id,
        targetHandle: 'referenceImages',
        order: 0,
      },
    ],
  }
  const next: WorkflowNode = {
    ...old,
    type: 'image_generation',
    data: {
      label: old.data.name,
      prompt: 'Original historical recipe',
      providerProfileId: 'provider',
      modelConfigId: 'historical-model',
      size: 'auto',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const workflow: WorkflowDocument = { ...before, revision: 6, nodes: [next, target, prompt] }
  const event: ChatResultCanvasTransferredEvent = {
    beforeWorkflow: before,
    workflow,
    receipt: {
      operationId: `legacy-conversion-${sequence}`,
      conversion: true,
      state: 'published',
      workflowId: before.id,
      targetWorkspaceItemId: before.projectId,
      targetTitle: before.name,
      nodeId: old.id,
      runId: 'V1-retained',
      artifactId: 'original-retained',
      graphRevision: 6,
    },
  }
  const local: WorkflowDocument = dirty
    ? { ...before, nodes: [old, target, { ...prompt, data: { ...prompt.data, text: 'Unsent independent edit' } }] }
    : before
  const historyRef = { current: createHistory(local) },
    listeners = new Set<(value: ChatResultCanvasTransferredEvent) => void>()
  let acknowledged = before
  const api = {
    onWorkflowEvent: vi.fn(() => () => {}),
    onChatResultCanvasTransferred: vi.fn((listener: (value: ChatResultCanvasTransferredEvent) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }),
    getChatResultCanvasLegacySource: vi.fn(async () => ({
      kind: 'image_artifact' as const,
      workspaceItemId: 'source-chat',
      taskId: 'source-task',
      artifactId: 'source-image',
    })),
    getChatResultCanvasTransferReceipt: vi.fn(async () => undefined),
    convertChatResultCanvasNode: vi.fn(async () => event.receipt),
  }
  const autosave = {
    getAcknowledgedWorkflow: () => acknowledged,
    acceptRemote: vi.fn((remote: WorkflowDocument) => {
      acknowledged = remote
      return true
    }),
    reportConflict: vi.fn(),
  }
  const canvasCommandClient = { reset: vi.fn(), acceptInFlightCommandDocumentEvent: vi.fn(() => undefined) }
  const replaceHistory = vi.fn((history: WorkflowHistory) => {
    historyRef.current = history
  })
  const reconcileSelection = vi.fn(),
    onError = vi.fn(),
    scheduleAutosave = vi.fn()
  type Options = Parameters<typeof useCanvasWorkflowEvents>[0]
  const mount = () => {
    const previousCleanups = effects.cleanup.length
    useCanvasWorkflowEvents({
      api: api as unknown as Options['api'],
      autosave: autosave as unknown as Options['autosave'],
      canvasCommandClient: canvasCommandClient as unknown as Options['canvasCommandClient'],
      historyRef,
      workflowId: before.id,
      languageRef: { current: 'zh' },
      onError,
      replaceHistory,
      reconcileSelection,
      scheduleAutosave,
      acknowledgeCanvasWorkflow: vi.fn(),
      upsertRun: vi.fn(),
    })
    const cleanups = effects.cleanup.slice(previousCleanups)
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }
  let disconnect = mount()
  return {
    before,
    old,
    next,
    local,
    event,
    api,
    listeners,
    historyRef,
    replaceHistory,
    reconcileSelection,
    scheduleAutosave,
    onError,
    autosave,
    remount: () => {
      disconnect()
      disconnect = mount()
    },
    emit: (value = event) => {
      for (const listener of listeners) listener(value)
    },
  }
}

describe('legacy conversion through the actual Main-event History hook', () => {
  it('adds exactly one undoable/redoable semantic entry and preserves unrelated dirty work on duplicate events', () => {
    const f = fixture(true)
    f.emit()
    f.emit()
    expect(f.autosave.reportConflict.mock.calls).toEqual([])
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.historyRef.current.present.nodes[2]?.data).toMatchObject({ text: 'Unsent independent edit' })
    expect(f.historyRef.current.present.nodes[0]).toEqual(f.next)
    expect(f.historyRef.current.present.edges).toEqual(f.before.edges)
    const undone = undoHistory(f.historyRef.current)
    expect(undone.present.nodes).toEqual(f.local.nodes)
    expect(undone.present.edges).toEqual(f.local.edges)
    expect(redoHistory(undone).present.nodes[0]).toEqual(f.next)
    expect(f.historyRef.current.pastOperations[0]?.forward[0]?.type).toBe('replace_nodes')
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('does not write a history entry or adopt a graph from the conversion response; only the Main event does so', async () => {
    const f = fixture()
    const controller = new LegacyChatResultConversionController({
      workflowId: f.before.id,
      api: f.api,
      readWorkflow: () => f.historyRef.current.present,
      flushWorkflow: async () => f.before,
      operationId: () => f.event.receipt.operationId,
    })
    const disconnect = controller.connect()
    await controller.verifySource(f.old.id)
    await controller.submit(f.old.id)
    expect(controller.snapshot().nodes[f.old.id]?.status).toBe('published')
    expect(f.historyRef.current.past).toHaveLength(0)
    expect(f.historyRef.current.present).toEqual(f.before)
    expect(f.replaceHistory).not.toHaveBeenCalled()
    f.emit()
    f.emit()
    expect(f.autosave.reportConflict.mock.calls).toEqual([])
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    disconnect()
  })
  it('ignores another workflow and refuses conflicting unsaved edits of the converted node instead of overwriting', () => {
    const f = fixture()
    f.emit({ ...f.event, workflow: { ...f.event.workflow, id: 'different-workflow' } })
    expect(f.replaceHistory).not.toHaveBeenCalled()
    // Main keeps the old position, so a local-only move is mergeable. Dirty
    // legacy data cannot be mixed into the new generation node's data schema.
    const edited = { ...f.old, data: { ...f.old.data, name: 'Unsent local rename' } }
    f.historyRef.current = createHistory({ ...f.before, nodes: [edited, ...f.before.nodes.slice(1)] })
    const retained = structuredClone(f.historyRef.current)
    f.emit()
    expect(f.autosave.reportConflict).toHaveBeenCalledTimes(1)
    expect(f.onError).toHaveBeenCalledTimes(1)
    expect(f.historyRef.current).toEqual(retained)
    expect(f.replaceHistory).not.toHaveBeenCalled()
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    expect(f.autosave.acceptRemote).not.toHaveBeenCalled()
  })
  it('merges a local-only move of the converted node and preserves it through one Undo/Redo', () => {
    const f = fixture()
    const position = { x: 800, y: 900 }
    const edited = { ...f.old, position }
    f.historyRef.current = createHistory({ ...f.before, nodes: [edited, ...f.before.nodes.slice(1)] })
    f.emit()
    f.emit()
    expect(f.autosave.reportConflict).not.toHaveBeenCalled()
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.historyRef.current.present.nodes).toEqual([{ ...f.next, position }, ...f.before.nodes.slice(1)])
    expect(f.scheduleAutosave).toHaveBeenCalledExactlyOnceWith(
      f.historyRef.current.present,
      [{ type: 'move_nodes', positions: { [f.old.id]: position } }],
      f.event.workflow,
    )
    const undone = undoHistory(f.historyRef.current)
    expect(undone.present.nodes).toEqual([edited, ...f.before.nodes.slice(1)])
    expect(undone.present.edges).toEqual(f.before.edges)
    expect(undone.present.groups).toEqual(f.before.groups)
    expect(redoHistory(undone).present).toEqual(f.historyRef.current.present)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('refuses divergent local/publication edits of the same position without adopting or saving either graph', () => {
    const f = fixture()
    const edited = { ...f.old, position: { x: 800, y: 900 } }
    f.historyRef.current = createHistory({ ...f.before, nodes: [edited, ...f.before.nodes.slice(1)] })
    const retained = structuredClone(f.historyRef.current)
    const event = {
      ...f.event,
      workflow: {
        ...f.event.workflow,
        nodes: [{ ...f.next, position: { x: 500, y: 600 } }, ...f.event.workflow.nodes.slice(1)],
      },
    }
    f.emit(event)
    f.emit(event)
    expect(f.autosave.reportConflict).toHaveBeenCalledTimes(1)
    expect(f.autosave.reportConflict.mock.calls[0]?.[0]).toBeInstanceOf(Error)
    expect(f.autosave.reportConflict.mock.calls[0]?.[0].message).toContain('same node')
    expect(f.onError).toHaveBeenCalledTimes(1)
    expect(f.historyRef.current).toEqual(retained)
    expect(f.replaceHistory).not.toHaveBeenCalled()
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    expect(f.autosave.acceptRemote).not.toHaveBeenCalled()
  })
  it('keeps Undo intact across a hook remount and consumed-event replay; Redo restores the same node without another conversion', () => {
    const f = fixture()
    f.emit()
    expect(f.historyRef.current.past).toHaveLength(1)
    const converted = structuredClone(f.historyRef.current.present)
    f.historyRef.current = undoHistory(f.historyRef.current)
    const undone = structuredClone(f.historyRef.current)
    expect(undone.present.nodes).toEqual(f.before.nodes)
    expect(undone.present.edges).toEqual(f.before.edges)

    // The mocked React useRef creates a fresh per-mount Set, while the actual
    // profile journal retains its consumed operation. Replaying the same Main
    // event must not undo the user's Undo or append another history entry.
    f.remount()
    f.emit()
    f.emit()
    expect(f.historyRef.current).toEqual(undone)
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    const redone = redoHistory(f.historyRef.current)
    expect(redone.present.nodes).toEqual(converted.nodes)
    expect(redone.present.edges).toEqual(converted.edges)
    expect(redone.present.groups).toEqual(converted.groups)
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.autosave.reportConflict).not.toHaveBeenCalled()
  })
})
