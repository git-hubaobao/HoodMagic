import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { type CanvasCommandEnvelope, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { GenerationRuntimeHost } from '../../../../../main/features/generation/GenerationRuntimeHost'
import { CanvasTextDocumentSaveService } from '../../../../../main/workflows/CanvasTextDocumentSaveService'
import { WorkflowRepository } from '../../../../../main/workflows/workflowRepository'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { createCanvasNodeController, transitionCanvasNodes } from '../../../workflow/canvasNodeController'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { trackCanvasDocumentOperation } from '../application/CanvasPendingDocumentOperations'
import type { CanvasSurfaceRunActionsOptions } from '../canvasSurfaceRunTypes'
import { useCanvasSurfaceRunActions } from './useCanvasSurfaceRunActions'
import { applyCanvasWorkflowDocumentEvent } from './useCanvasWorkflowEvents'

// Keep only unrelated generation/panel composition out of this save regression.
// The hook, save barrier, workflow event reconciliation, queue, command client,
// Main text-save service and disk repository below are real implementations.
vi.mock('./useCanvasSurfaceRunCommands', () => ({ useCanvasSurfaceRunCommands: () => ({}) }))
vi.mock('./canvasWorkbenchHooks', () => ({
  useCanvasMediaLifecycleActions: () => ({ videoActions: {} }),
}))
vi.mock('./canvasWorkbenchInteractionHooks', () => ({
  useCanvasWorkflowNodeActions: (options: { updateText: unknown }) => ({ onUpdateText: options.updateText }),
}))

const hosts: GenerationRuntimeHost[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
})

const textOf = (workflow: WorkflowDocument, nodeId = 'text-1'): string | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (node?.type !== 'text_generation') throw new Error('Expected a synthetic text node.')
  return node.data.documentText
}

const fixture = async (eventOrder: 'before' | 'after' | 'twice-before' = 'before') => {
  const root = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'grouped-document-save-'))
  const repository = new WorkflowRepository({ dataDirectory: directory })
  const initial = await repository.getPrimaryWorkflow('synthetic-grouped-save', (projectId, at) => ({
    ...createPrimaryWorkflow(projectId, at),
    nodes: [
      {
        id: 'text-1',
        type: 'text_generation',
        groupId: 'group-1',
        position: { x: 80, y: 140 },
        data: {
          label: 'First',
          documentText: 'Original grouped document',
          prompt: 'Original generation prompt',
          model: 'fixture-model',
          providerId: 'fixture-provider',
          temperature: 0.7,
          maxTokens: 256,
        },
      },
      {
        id: 'text-2',
        type: 'text_generation',
        groupId: 'group-1',
        position: { x: 520, y: 140 },
        data: {
          label: 'Sibling',
          documentText: 'Sibling must not change',
          prompt: 'Sibling prompt',
          model: 'fixture-model',
          providerId: 'fixture-provider',
          temperature: 0.7,
          maxTokens: 256,
        },
      },
    ],
    groups: [{ id: 'group-1', name: 'Synthetic group' }],
    edges: [],
  }))
  const host = new GenerationRuntimeHost({
    dataDirectory: directory,
    getWorkflow: (id) => repository.getWorkflow(id),
  })
  hosts.push(host)
  const service = new CanvasTextDocumentSaveService({ workflows: repository, generationHost: host })
  const historyRef = { current: createHistory(initial) }
  const controllerRef = { current: createCanvasNodeController(initial.nodes, 'text-1') }
  const persistenceRef = { current: { status: 'idle' as const, acknowledgedRevision: initial.revision } }
  const replaceHistory = vi.fn((history: typeof historyRef.current) => {
    historyRef.current = history
  })
  const reconcileNodeController = vi.fn((history = historyRef.current) => {
    controllerRef.current = transitionCanvasNodes(controllerRef.current, history, { type: 'reconcile' }).controller
  })
  const onError = vi.fn()
  const scheduleAutosave = vi.fn()
  let publish: (workflow: WorkflowDocument) => void
  let delayedEvent: (() => void) | undefined
  let beforeReply: (() => void) | undefined
  let beforeApply: (() => Promise<void>) | undefined
  const api = {
    applyCanvasCommand: vi.fn(async (command: CanvasCommandEnvelope) => {
      await beforeApply?.()
      const result = await service.apply(command)
      beforeReply?.()
      // registerWorkflowIpc publishes document_updated before returning the IPC
      // result. Electron may deliver that event before OR after the reply.
      if (eventOrder === 'after') delayedEvent = () => publish(result.workflow)
      else {
        publish(result.workflow)
        if (eventOrder === 'twice-before') publish(result.workflow)
      }
      return { ok: true as const, result }
    }),
  }
  const client = new CanvasCommandClient(api, initial)
  const autosave = new WorkflowAutosaveQueue(initial, client.saveAcknowledgement)
  publish = (workflow) =>
    applyCanvasWorkflowDocumentEvent(workflow, {
      autosave,
      canvasCommandClient: client,
      acknowledgeCanvasWorkflow: vi.fn(),
      historyRef,
      languageRef: { current: 'en' },
      onError,
      reconcileSelection: () => reconcileNodeController(),
      replaceHistory,
      scheduleAutosave,
    })
  const clearSaveTimer = vi.fn()
  const legacyUpdateText = vi.fn()
  const pendingDocumentOperations = new Set<Promise<unknown>>()
  const reloadingRef = { current: false }
  const trackDocumentOperation = <T,>(operation: () => Promise<T>) =>
    trackCanvasDocumentOperation(pendingDocumentOperations, reloadingRef.current, operation)
  const options = {
    assetActions: { updateText: legacyUpdateText },
    props: { api, initialWorkflow: initial, onError, onToast: vi.fn() },
    scopes: {
      foundation: {
        delivery: { imageArtifacts: [] },
        language: 'en',
        languageRef: { current: 'en' },
        modelOptions: {},
        runtime: { audioGenerationState: { views: new Map() } },
        panels: {},
        selection: { selectedFlowNodeCount: 1 },
        overlay: {},
        persistenceRef,
        historyRef,
        persistenceActions: { autosave, canvasCommandClient: client, clearSaveTimer },
        replaceHistory,
        reconcileNodeController,
        trackDocumentOperation,
      },
      runtimeModel: { derived: {}, workflow: initial, mutationsDisabled: false },
    },
  } as unknown as CanvasSurfaceRunActionsOptions
  let updateText: ReturnType<typeof useCanvasSurfaceRunActions>['nodeActions']['onUpdateText']
  const Harness = () => {
    updateText = useCanvasSurfaceRunActions(options).nodeActions.onUpdateText
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (!updateText) throw new Error('Text update callback missing.')
  return {
    updateText,
    initial,
    repository,
    service,
    historyRef,
    controllerRef,
    autosave,
    client,
    api,
    clearSaveTimer,
    legacyUpdateText,
    onError,
    scheduleAutosave,
    pendingDocumentOperations,
    reloadingRef,
    setBeforeApply: (action: () => Promise<void>) => {
      beforeApply = action
    },
    deliverAfterReply: () => delayedEvent?.(),
    setBeforeReply: (action: () => void) => {
      beforeReply = action
    },
  }
}

describe('Canvas Surface grouped text document save barrier', () => {
  it('registers a direct text save until Main and local adoption finish so reload can await it', async () => {
    const f = await fixture()
    let complete!: () => void
    const pending = new Promise<void>((resolve) => {
      complete = resolve
    })
    f.setBeforeApply(() => pending)
    const save = Promise.resolve(
      f.updateText('text-1', { documentText: 'Await before reload' }, { revision: 0 }, textOf(f.initial), null),
    )
    expect(f.pendingDocumentOperations.size).toBe(1)
    let reloadReady = false
    const waiting = Promise.all([...f.pendingDocumentOperations]).then(() => {
      reloadReady = true
    })
    await vi.waitFor(() => expect(f.api.applyCanvasCommand).toHaveBeenCalledOnce())
    expect(reloadReady).toBe(false)
    complete()
    await save
    await waiting
    expect(f.pendingDocumentOperations.size).toBe(0)
    expect(textOf(f.historyRef.current.present)).toBe('Await before reload')
  })

  it('blocks a new direct Main document save while reload owns the editing boundary', async () => {
    const f = await fixture()
    f.reloadingRef.current = true
    await expect(
      f.updateText('text-1', { documentText: 'Keep this draft' }, { revision: 0 }, textOf(f.initial), null),
    ).rejects.toThrow('Canvas is reloading')
    expect(f.pendingDocumentOperations.size).toBe(0)
    expect(f.api.applyCanvasCommand).not.toHaveBeenCalled()
    expect(f.clearSaveTimer).not.toHaveBeenCalled()
    expect(f.historyRef.current).toEqual(createHistory(f.initial))
  })
  it.each(['before', 'after', 'twice-before'] as const)(
    'resolves the durable Main save with a document event delivered %s the reply and keeps one undo',
    async (order) => {
      const f = await fixture(order)
      const error = await Promise.resolve(
        f.updateText(
          'text-1',
          { documentText: 'Edited own grouped document' },
          { revision: 0 },
          textOf(f.initial),
          null,
        ),
      ).then(
        () => undefined,
        (reason: unknown) => reason,
      )
      const saved = await f.repository.getWorkflow(f.initial.id)
      // This is the reported failure shape: Main has saved the document, yet
      // Renderer rejects and therefore the modal cannot close.
      expect(textOf(saved)).toBe('Edited own grouped document')
      expect(error).toBeUndefined()
      f.deliverAfterReply()
      expect(textOf(f.historyRef.current.present)).toBe('Edited own grouped document')
      expect(f.historyRef.current.past).toHaveLength(1)
      expect(textOf(undoHistory(f.historyRef.current).present)).toBe('Original grouped document')
      expect(textOf(redoHistory(undoHistory(f.historyRef.current)).present)).toBe('Edited own grouped document')
      expect(f.historyRef.current.present.nodes[1]).toEqual(f.initial.nodes[1])
      expect(f.historyRef.current.present.nodes[0]?.data).toHaveProperty('prompt', 'Original generation prompt')
      expect(f.controllerRef.current.flowNodes.filter((node) => node.selected).map((node) => node.id)).toEqual([
        'text-1',
      ])
      expect(f.autosave.getSnapshot()).toEqual({ status: 'idle', acknowledgedRevision: saved.revision })
      expect(f.api.applyCanvasCommand).toHaveBeenCalledOnce()
      expect(f.legacyUpdateText).not.toHaveBeenCalled()
      expect(f.onError).not.toHaveBeenCalled()
      expect(f.scheduleAutosave).not.toHaveBeenCalled()
    },
  )

  it('preserves a genuine concurrent sibling edit instead of treating it as its own acknowledgement', async () => {
    const f = await fixture()
    f.setBeforeReply(() => {
      const sibling = f.initial.nodes[1]
      if (sibling?.type !== 'text_generation') throw new Error('Sibling missing.')
      const edited = { ...sibling, data: { ...sibling.data, documentText: 'New concurrent sibling document' } }
      const next = { ...f.initial, nodes: [f.initial.nodes[0], edited] } as WorkflowDocument
      f.client.stage(f.initial, next, [{ type: 'replace_nodes', nodes: [edited] }])
      f.historyRef.current = commitHistory(f.historyRef.current, next, [{ type: 'replace_nodes', nodes: [edited] }])
    })
    await expect(
      f.updateText('text-1', { documentText: 'Edited own grouped document' }, { revision: 0 }, textOf(f.initial), null),
    ).rejects.toThrow('Canvas changed while saving document')
    expect(textOf(f.historyRef.current.present, 'text-2')).toBe('New concurrent sibling document')
    expect(textOf(await f.repository.getWorkflow(f.initial.id))).toBe('Edited own grouped document')
    expect(f.historyRef.current.past).toHaveLength(1)
    expect(f.autosave.getSnapshot().status).toBe('conflict')
  })

  it('keeps history unchanged after a Main save rejection and permits an explicit retry', async () => {
    const f = await fixture()
    vi.spyOn(f.service, 'apply').mockRejectedValueOnce(new Error('Synthetic persistence failure'))
    await expect(
      f.updateText('text-1', { documentText: 'Retained draft' }, { revision: 0 }, textOf(f.initial), null),
    ).rejects.toThrow('Synthetic persistence failure')
    expect(f.historyRef.current).toEqual(createHistory(f.initial))
    expect(textOf(await f.repository.getWorkflow(f.initial.id))).toBe('Original grouped document')
    await expect(
      f.updateText('text-1', { documentText: 'Retained draft' }, { revision: 0 }, textOf(f.initial), null),
    ).resolves.toBeUndefined()
    expect(f.historyRef.current.past).toHaveLength(1)
  })

  it('does not discard a concurrent undo journal even when the adopted event exactly matches the reply', async () => {
    const f = await fixture()
    f.setBeforeReply(() => {
      const sibling = f.initial.nodes[1]
      if (sibling?.type !== 'text_generation') throw new Error('Sibling missing.')
      const edited = { ...sibling, data: { ...sibling.data, documentText: 'Undone sibling edit' } }
      const next = { ...f.initial, nodes: [f.initial.nodes[0], edited] } as WorkflowDocument
      const editedHistory = commitHistory(f.historyRef.current, next, [{ type: 'replace_nodes', nodes: [edited] }])
      f.historyRef.current = undoHistory(editedHistory)
    })
    await expect(
      f.updateText('text-1', { documentText: 'Edited own grouped document' }, { revision: 0 }, textOf(f.initial), null),
    ).rejects.toThrow('Canvas changed while saving document')
    expect(textOf(f.historyRef.current.present)).toBe('Edited own grouped document')
    expect(f.historyRef.current.past).toHaveLength(0)
    expect(f.historyRef.current.future).toHaveLength(1)
    expect(textOf(f.historyRef.current.future[0] as WorkflowDocument, 'text-2')).toBe('Undone sibling edit')
  })

  it('adds exactly one text-save undo to the existing history after an early acknowledgement', async () => {
    const f = await fixture()
    const first = f.initial.nodes[0]
    if (first?.type !== 'text_generation') throw new Error('Text missing.')
    const earlier = {
      ...f.initial,
      nodes: [{ ...first, data: { ...first.data, documentText: 'Earlier document' } }, f.initial.nodes[1]],
    } as WorkflowDocument
    f.historyRef.current = commitHistory(createHistory(earlier), f.initial, [
      { type: 'edit_text_document', nodeId: 'text-1', documentText: 'Original grouped document' },
    ])
    await f.updateText(
      'text-1',
      { documentText: 'Edited own grouped document' },
      { revision: 0 },
      textOf(f.initial),
      null,
    )
    expect(f.historyRef.current.past).toHaveLength(2)
    const once = undoHistory(f.historyRef.current)
    expect(textOf(once.present)).toBe('Original grouped document')
    expect(textOf(undoHistory(once).present)).toBe('Earlier document')
  })

  it('does not send a text edit when the preceding persistence flush rejects', async () => {
    const f = await fixture()
    vi.spyOn(f.autosave, 'flush').mockRejectedValueOnce(new Error('Synthetic save barrier failure'))
    await expect(
      f.updateText('text-1', { documentText: 'Retained draft' }, { revision: 0 }, textOf(f.initial), null),
    ).rejects.toThrow('Synthetic save barrier failure')
    expect(f.api.applyCanvasCommand).not.toHaveBeenCalled()
    expect(f.historyRef.current).toEqual(createHistory(f.initial))
  })

  it('keeps ordinary parameter changes on their established semantic update path', async () => {
    const f = await fixture()
    await f.updateText('text-1', { temperature: 0.4 })
    expect(f.legacyUpdateText).toHaveBeenCalledExactlyOnceWith('text-1', { temperature: 0.4 }, undefined)
    expect(f.api.applyCanvasCommand).not.toHaveBeenCalled()
    expect(f.clearSaveTimer).not.toHaveBeenCalled()
  })
})
