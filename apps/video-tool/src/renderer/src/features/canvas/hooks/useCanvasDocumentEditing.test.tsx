import type { CanvasOperation } from '@hoodmagic/video-core'
import { createCanvasPrimaryWorkflow, createPrimaryWorkflow, reduceCanvasOperations } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { addTextGenerationNode, addVideoGenerationNode } from '../../../workflow/canvasModelFactories'
import { createHistory } from '../../../workflow/history'
import { historyPersistenceOperations, useCanvasDocumentEditing } from './useCanvasDocumentEditing'

describe('useCanvasDocumentEditing', () => {
  it('fails closed when a historical undo batch cannot prove the target node identity', () => {
    const withText = addTextGenerationNode(
      createCanvasPrimaryWorkflow('canvas-history-fallback'),
      { x: 80, y: 120 },
      { modelConfigId: 'text-config', providerId: '', model: 'gpt-5.5' },
    )
    const initial = addVideoGenerationNode(
      withText,
      { x: 440, y: 120 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'video-config',
        model: '',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    const text = initial.nodes.find((node) => node.type === 'text_generation')
    const video = initial.nodes.find((node) => node.type === 'video_generation')
    if (!text || !video) throw new Error('Expected the explicit Text and Video test nodes.')
    const current = {
      ...initial,
      nodes: initial.nodes.map((node) => {
        if (node.id === text.id && node.type === 'text_generation') {
          return { ...node, data: { ...node.data, documentText: 'Current durable Text' } }
        }
        if (node.id === video.id) return { ...node, position: { x: 760, y: 280 } }
        return node
      }),
    }
    const target = {
      ...initial,
      nodes: initial.nodes.map((node) => {
        if (node.id === text.id && node.type === 'text_generation') {
          return { ...node, data: { ...node.data, documentText: 'Recovered Text' } }
        }
        return node
      }),
    }

    expect(() =>
      historyPersistenceOperations(current, target, [
        { type: 'move_nodes', positions: { [video.id]: video.position } },
      ]),
    ).toThrow('Canvas history identity conflict')
  })

  it('schedules exact forward, inverse, and replay batches for commit, undo, and redo', () => {
    const initial = createPrimaryWorkflow('canvas-document-editing')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const replacement = {
      ...structuredClone(prompt),
      data: { ...prompt.data, text: 'semantic edit' },
    }
    const next = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === prompt.id ? replacement : structuredClone(node))),
    }
    const forward: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [replacement] }]
    const historyRef = { current: createHistory(initial) }
    const nodeControllerRef = { current: createCanvasNodeController(initial.nodes) }
    const persistenceRef = {
      current: { status: 'idle' as const, acknowledgedRevision: initial.revision },
    }
    const scheduleAutosave = vi.fn()
    const replaceHistory = vi.fn((history: typeof historyRef.current) => {
      historyRef.current = history
    })
    let actions: ReturnType<typeof useCanvasDocumentEditing> | undefined
    const Harness = () => {
      actions = useCanvasDocumentEditing({
        cancelPointer: vi.fn(),
        historyRef,
        nodeControllerRef,
        persistenceRef,
        reconcileNodeController: () => nodeControllerRef.current,
        reconcileSelection: vi.fn(),
        reportHistoryIdentityConflict: vi.fn(),
        replaceHistory,
        scheduleAutosave,
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Editing actions were not captured.')

    expect(actions.commitDocument(next, forward)).toBe(true)
    expect(scheduleAutosave).toHaveBeenLastCalledWith(next, forward, initial)

    scheduleAutosave.mockClear()
    actions.undo()
    const undoCall = scheduleAutosave.mock.calls[0]
    expect(undoCall).toBeDefined()
    expect(reduceCanvasOperations(undoCall?.[2], undoCall?.[1]).workflow.nodes).toEqual(undoCall?.[0].nodes)

    scheduleAutosave.mockClear()
    actions.redo()
    const redoCall = scheduleAutosave.mock.calls[0]
    expect(redoCall).toBeDefined()
    expect(reduceCanvasOperations(redoCall?.[2], redoCall?.[1]).workflow.nodes).toEqual(redoCall?.[0].nodes)
  })

  it('reconciles the React Flow node projection after undoing and redoing a node deletion', () => {
    const initial = createPrimaryWorkflow('canvas-document-editing-projection')
    const forward: readonly CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: ['prompt-1'] }]
    const deleted = reduceCanvasOperations(initial, forward).workflow
    const historyRef = { current: createHistory(initial) }
    const nodeControllerRef = { current: createCanvasNodeController(initial.nodes) }
    const persistenceRef = {
      current: { status: 'idle' as const, acknowledgedRevision: initial.revision },
    }
    const replaceHistory = vi.fn((history: typeof historyRef.current) => {
      historyRef.current = history
    })
    const reconcileNodeController = vi.fn((history = historyRef.current) => {
      const controller = createCanvasNodeController(history.present.nodes)
      nodeControllerRef.current = controller
      return controller
    })
    let actions: ReturnType<typeof useCanvasDocumentEditing> | undefined
    const Harness = () => {
      actions = useCanvasDocumentEditing({
        cancelPointer: vi.fn(),
        historyRef,
        nodeControllerRef,
        persistenceRef,
        reconcileNodeController,
        reconcileSelection: vi.fn(),
        reportHistoryIdentityConflict: vi.fn(),
        replaceHistory,
        scheduleAutosave: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Editing actions were not captured.')

    expect(actions.commitDocument(deleted, forward)).toBe(true)
    expect(nodeControllerRef.current.flowNodes.map((node) => node.id)).toEqual(deleted.nodes.map((node) => node.id))

    actions.undo()
    expect(reconcileNodeController).toHaveBeenLastCalledWith(historyRef.current)
    expect(nodeControllerRef.current.flowNodes.map((node) => node.id)).toEqual(initial.nodes.map((node) => node.id))

    actions.redo()
    expect(reconcileNodeController).toHaveBeenLastCalledWith(historyRef.current)
    expect(nodeControllerRef.current.flowNodes.map((node) => node.id)).toEqual(deleted.nodes.map((node) => node.id))
  })
})
