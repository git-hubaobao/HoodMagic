import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import { createPrimaryWorkflow, reduceCanvasOperations } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { WorkflowAutosaveQueue, WorkflowSelectionAutosaveGate } from '../../../workflow/canvasModel'
import { createHistory } from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { useCanvasRunSelectionAction } from './useCanvasRunSelectionAction'

const deferred = <T,>() => {
  let resolve: ((value: T) => void) | undefined
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return {
    promise,
    resolve: (value: T): void => {
      if (!resolve) throw new Error('Deferred resolver is unavailable.')
      resolve(value)
    },
  }
}

type SelectionHarnessOptions = Readonly<{
  api: { selectWorkflowRun: ReturnType<typeof vi.fn> }
  autosave: WorkflowAutosaveQueue
  canvasCommandClient: CanvasCommandClient
  historyRef: { current: ReturnType<typeof createHistory> }
  scheduleAutosave: ReturnType<typeof vi.fn>
  selectionAutosaveGateRef: { current: WorkflowSelectionAutosaveGate }
  reloadingRef?: { current: boolean }
}>

const renderSelectionAction = ({
  api,
  autosave,
  canvasCommandClient,
  historyRef,
  scheduleAutosave,
  selectionAutosaveGateRef,
  reloadingRef = { current: false },
}: SelectionHarnessOptions) => {
  let action: ReturnType<typeof useCanvasRunSelectionAction> | undefined
  const selectionPromiseRef = { current: undefined as Promise<boolean> | undefined }
  const Harness = () => {
    action = useCanvasRunSelectionAction({
      api,
      autosave,
      canvasCommandClient,
      clearSaveTimer: vi.fn(),
      historyRef,
      languageRef: { current: 'en' as InterfaceLanguage },
      mountedRef: { current: true },
      onError: vi.fn(),
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      reloadingRef,
      reconcileSelection: vi.fn(),
      replaceHistory: (history) => {
        historyRef.current = history
      },
      runsRef: { current: [] },
      scheduleAutosave,
      selectionAutosaveGateRef,
      selectionInFlightRef: { current: false },
      selectionPromiseRef,
      setSelectionInFlight: vi.fn(),
    })
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (!action) throw new Error('Selection action was not captured.')
  return { action, selectionPromiseRef }
}

describe('useCanvasRunSelectionAction', () => {
  it('rejects a late selection event while reload owns the graph without starting a Main write', async () => {
    const initial = createPrimaryWorkflow('canvas-reload-selection-lock')
    const api = { selectWorkflowRun: vi.fn() }
    const client = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)
    const historyRef = { current: createHistory(initial) }
    const reloadingRef = { current: true }
    const { action, selectionPromiseRef } = renderSelectionAction({
      api,
      autosave: new WorkflowAutosaveQueue(initial, client.save),
      canvasCommandClient: client,
      historyRef,
      scheduleAutosave: vi.fn(),
      selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() },
      reloadingRef,
    })
    const before = historyRef.current
    await expect(action('video-1', 'late-selection')).resolves.toBe(false)
    expect(api.selectWorkflowRun).not.toHaveBeenCalled()
    expect(selectionPromiseRef.current).toBeUndefined()
    expect(historyRef.current).toBe(before)
  })
  it('rebases edits made during selection onto the authoritative selected run', async () => {
    const initial = createPrimaryWorkflow('canvas-run-selection')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    const video = initial.nodes.find((node) => node.id === 'video-1')
    if (prompt?.type !== 'prompt' || video?.type !== 'video_generation') {
      throw new Error('Expected primary Canvas nodes.')
    }
    const response = deferred<WorkflowDocument>()
    const api = { selectWorkflowRun: vi.fn(() => response.promise) }
    const client = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)
    const autosave = new WorkflowAutosaveQueue(initial, client.save)
    const historyRef = { current: createHistory(initial) }
    const scheduleAutosave = vi.fn()
    const selectionAutosaveGateRef = { current: new WorkflowSelectionAutosaveGate() }
    const { action, selectionPromiseRef } = renderSelectionAction({
      api,
      autosave,
      canvasCommandClient: client,
      historyRef,
      scheduleAutosave,
      selectionAutosaveGateRef,
    })

    const selection = action(video.id, 'run-selected')
    await vi.waitFor(() => expect(api.selectWorkflowRun).toHaveBeenCalledOnce())
    const localPrompt = { ...structuredClone(prompt), data: { ...prompt.data, text: 'edit during selection' } }
    const local = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === prompt.id ? localPrompt : structuredClone(node))),
    }
    historyRef.current = { ...historyRef.current, present: local }
    const operations: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [localPrompt] }]
    expect(selectionAutosaveGateRef.current.defer(local, operations, initial)).toBe(true)
    const selected: WorkflowDocument = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: initial.nodes.map((node) =>
        node.id === video.id && node.type === 'video_generation'
          ? { ...structuredClone(node), data: { ...node.data, selectedRunId: 'run-selected' } }
          : structuredClone(node),
      ),
    }
    response.resolve(selected)

    await expect(selection).resolves.toBe(true)
    expect(scheduleAutosave).toHaveBeenCalledOnce()
    const [workflow, rebased, operationBase] = (scheduleAutosave.mock.calls[0] ?? []) as [
      WorkflowDocument,
      readonly CanvasOperation[],
      WorkflowDocument,
    ]
    expect(operationBase).toEqual(selected)
    expect(reduceCanvasOperations(operationBase, rebased).workflow.nodes).toEqual(workflow.nodes)
    expect(workflow.nodes.find((node) => node.type === 'prompt')?.data.text).toBe('edit during selection')
    expect(workflow.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe('run-selected')
    expect(selectionPromiseRef.current).toBeUndefined()
  })

  it('retains the exact staged plan when the pre-selection flush fails transiently', async () => {
    const initial = createPrimaryWorkflow('canvas-run-selection-retry')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const replacement = { ...structuredClone(prompt), data: { ...prompt.data, text: 'retry this edit' } }
    const local = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === prompt.id ? replacement : structuredClone(node))),
    }
    const operations: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [replacement] }]
    const client = new CanvasCommandClient(
      { applyCanvasCommand: vi.fn(async () => Promise.reject(new Error('transport failed'))) },
      initial,
    )
    client.stage(initial, local, operations)
    const autosave = new WorkflowAutosaveQueue(initial, client.save)
    const api = { selectWorkflowRun: vi.fn() }
    const scheduleAutosave = vi.fn()
    const { action } = renderSelectionAction({
      api,
      autosave,
      canvasCommandClient: client,
      historyRef: { current: createHistory(local) },
      scheduleAutosave,
      selectionAutosaveGateRef: { current: new WorkflowSelectionAutosaveGate() },
    })

    await expect(action('video-1', 'run-never-submitted')).resolves.toBe(false)

    expect(api.selectWorkflowRun).not.toHaveBeenCalled()
    expect(scheduleAutosave).toHaveBeenCalledWith(local, operations, initial)
    expect(client.getPlannedOperationEnvelope()).toEqual({
      operationBase: initial,
      operations,
      workflow: local,
    })
  })
})
