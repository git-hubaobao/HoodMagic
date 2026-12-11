import type { InterfaceLanguage } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import type { VideoToolApi } from '../../../../../shared/video'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasTransferEventJournal } from '../../canvasTransfer/CanvasTransferEventJournal'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { useCanvasWorkflowEvents } from './useCanvasWorkflowEvents'

const effects = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }))
// Run the production effect subscriptions/closures in Node, with no browser,
// React Flow, Electron instance, portal or native input.
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    useRef: (current: unknown) => ({ current }),
    useEffect: (effect: () => (() => void) | undefined) => {
      const cleanup = effect()
      if (cleanup) effects.cleanups.push(cleanup)
    },
  }
})
afterEach(() => { for (const cleanup of effects.cleanups.splice(0)) cleanup() })

function fixture(loadedAfter = false) {
  const before = createCanvasPrimaryWorkflow('target')
  const node = {
    id: 'transferred-node', type: 'image_generation' as const, position: { x: 100, y: 100 },
    data: {
      label: 'Transferred', prompt: 'Accepted original', modelConfigId: 'historical-model', providerProfileId: 'historical-provider',
      size: '1024x1024', quality: 'high' as const, outputFormat: 'png' as const, count: 4,
      selectedRunId: 'V1-run', selectedOutputId: 'V1-artifact',
    },
  }
  const workflow: WorkflowDocument = { ...before, revision: 1, nodes: [node] }
  const event: ChatResultCanvasTransferredEvent = {
    beforeWorkflow: before, workflow,
    receipt: {
      operationId: 'operation', state: 'published', targetWorkspaceItemId: before.projectId, targetTitle: before.name,
      workflowId: before.id, nodeId: node.id, runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 1,
    },
  }
  const transferListeners = new Set<(event: ChatResultCanvasTransferredEvent) => void>()
  const workflowListeners = new Set<Parameters<VideoToolApi['onWorkflowEvent']>[0]>()
  const api = {
    onChatResultCanvasTransferred: (listener: (event: ChatResultCanvasTransferredEvent) => void) => {
      transferListeners.add(listener)
      return () => { transferListeners.delete(listener) }
    },
    onWorkflowEvent: (listener: Parameters<VideoToolApi['onWorkflowEvent']>[0]) => {
      workflowListeners.add(listener)
      return () => { workflowListeners.delete(listener) }
    },
  } as VideoToolApi
  const initial = loadedAfter ? workflow : before
  const historyRef = { current: createHistory(initial) }
  const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
  const canvasCommandClient = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)
  const journal = new CanvasTransferEventJournal()
  const onError = vi.fn(), scheduleAutosave = vi.fn()
  const replaceHistory = vi.fn((history: typeof historyRef.current) => { historyRef.current = history })
  const mount = () => useCanvasWorkflowEvents({
    api, autosave, canvasCommandClient, historyRef, transferJournal: journal,
    languageRef: { current: 'en' as InterfaceLanguage }, onError, scheduleAutosave, replaceHistory,
    acknowledgeCanvasWorkflow: vi.fn(), reconcileSelection: vi.fn(), upsertRun: vi.fn(), workflowId: before.id,
  })
  return {
    before, event, workflow, api, historyRef, autosave, canvasCommandClient, journal, onError, scheduleAutosave, replaceHistory, mount,
    emitTransfer: (value = event) => { for (const listener of transferListeners) listener(structuredClone(value)) },
    emitDocument: (value = workflow) => {
      for (const listener of workflowListeners) listener({ type: 'document_updated', workflow: structuredClone(value) })
    },
    listeners: transferListeners,
  }
}

describe('production Canvas workflow subscriptions consume the shared inbox once', () => {
  it('drains the canonical-sorted persisted event on first Canvas mount without a false conflict or repeated replay entry', () => {
    const f = fixture(true)
    const persisted: ChatResultCanvasTransferredEvent = JSON.parse(JSON.stringify(f.event, (_key, item: unknown) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
        : item,
    ))
    expect(JSON.stringify(persisted.workflow.nodes)).not.toBe(JSON.stringify(f.workflow.nodes))
    f.journal.record(persisted)
    f.mount()
    expect(f.historyRef.current.present).toEqual(f.workflow)
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.journal.pending(f.workflow.id)).toEqual([])
    const undone = undoHistory(f.historyRef.current)
    f.historyRef.current = undone
    f.emitTransfer(persisted)
    f.emitTransfer(f.event)
    expect(f.historyRef.current).toEqual(undone)
    expect(undone.present.nodes).toEqual([])
    expect(redoHistory(undone).present.nodes[0]?.data).toMatchObject({
      selectedRunId: f.event.receipt.runId, selectedOutputId: f.event.receipt.artifactId,
    })
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    expect(f.autosave.getAcknowledgedWorkflow()).toEqual(f.workflow)
  })

  it.each(['root-first', 'canvas-first'] as const)('deduplicates the root/live callback order (%s), including receipt replay after undo', (order) => {
    const f = fixture()
    const root = () => f.api.onChatResultCanvasTransferred((event) => { f.journal.record(event) })
    const disconnect = order === 'root-first' ? root() : undefined
    f.mount()
    const lateDisconnect = order === 'canvas-first' ? root() : undefined
    f.emitTransfer()
    f.emitTransfer()
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.replaceHistory).toHaveBeenCalledTimes(1)
    expect(f.journal.hasConsumed(f.event.receipt.operationId)).toBe(true)
    const undone = undoHistory(f.historyRef.current)
    f.historyRef.current = undone
    f.emitTransfer()
    expect(f.historyRef.current).toEqual(undone)
    expect(f.historyRef.current.present.nodes).toEqual([])
    expect(redoHistory(undone).present.nodes).toEqual(f.workflow.nodes)
    expect(f.onError).not.toHaveBeenCalled()
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    disconnect?.()
    lateDisconnect?.()
  })

  it('adds one semantic History entry if a document_updated event already loaded the post-transfer graph', () => {
    const f = fixture()
    f.mount()
    f.emitDocument()
    expect(f.historyRef.current.present).toEqual(f.workflow)
    expect(f.historyRef.current.past).toEqual([])
    f.emitTransfer()
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(undoHistory(f.historyRef.current).present.nodes).toEqual([])
    expect(f.autosave.getAcknowledgedWorkflow()).toEqual(f.workflow)
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
  })

  it('drains a pre-mount event once without resetting the current acknowledgement/client to an old frozen graph', () => {
    const f = fixture(true)
    const remote = {
      id: 'remote-node', type: 'prompt' as const, position: { x: 0, y: 0 }, data: { label: 'Remote', text: 'Latest remote edit' },
    }
    const current = { ...f.workflow, revision: 8, name: 'Latest name', nodes: [...f.workflow.nodes, remote] }
    f.autosave.acceptRemote(current)
    f.canvasCommandClient.reset(current)
    f.historyRef.current = createHistory(current)
    const reset = vi.spyOn(f.canvasCommandClient, 'reset')
    f.journal.record(f.event)
    f.mount()
    expect(f.historyRef.current.present).toEqual(current)
    expect(undoHistory(f.historyRef.current).present.nodes).toEqual([remote])
    expect(f.autosave.getAcknowledgedWorkflow()).toEqual(current)
    expect(reset).not.toHaveBeenCalled()
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
    expect(f.journal.pending(current.id)).toEqual([])
    f.emitTransfer()
    expect(f.historyRef.current.past).toHaveLength(1)
  })

  it('keeps a changed target pending and reports once without blocking ordinary saving or replacing the graph', () => {
    const f = fixture(true)
    const current = structuredClone(f.workflow)
    current.revision = 8
    current.nodes[0]!.position.x = 500
    f.autosave.acceptRemote(current)
    f.historyRef.current = createHistory(current)
    f.journal.record(f.event)
    f.mount()
    f.emitTransfer()
    f.emitTransfer()
    expect(f.historyRef.current).toEqual(createHistory(current))
    expect(f.journal.pending(current.id)).toHaveLength(1)
    expect(f.journal.hasConsumed(f.event.receipt.operationId)).toBe(false)
    expect(f.autosave.getSnapshot().status).toBe('idle')
    expect(f.onError).toHaveBeenCalledTimes(1)
    expect(f.scheduleAutosave).not.toHaveBeenCalled()
  })

  it('does not subscribe/leave callbacks after unmount or consume an event intended for another Canvas', () => {
    const f = fixture()
    f.mount()
    const foreign = {
      ...f.event,
      beforeWorkflow: { ...f.before, id: 'workflow-foreign', projectId: 'foreign' },
      workflow: { ...f.workflow, id: 'workflow-foreign', projectId: 'foreign' },
      receipt: { ...f.event.receipt, operationId: 'foreign-operation', workflowId: 'workflow-foreign', targetWorkspaceItemId: 'foreign' },
    }
    f.journal.record(foreign)
    f.emitTransfer(foreign)
    expect(f.historyRef.current.past).toEqual([])
    expect(f.journal.pending('workflow-foreign')).toEqual([foreign])
    for (const cleanup of effects.cleanups.splice(0)) cleanup()
    expect(f.listeners.size).toBe(0)
    f.journal.record(f.event)
    expect(f.historyRef.current.past).toEqual([])
  })
})
