import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, test } from 'vitest'

import { createCanvasNodeController, transitionCanvasNodes } from './canvasNodeController'
import { commitHistory, createHistory, redoHistory, undoHistory, type WorkflowHistory } from './history'

const createDocument = (): WorkflowDocument =>
  createPrimaryWorkflow('canvas-node-controller-test', '2026-07-14T00:00:00.000Z')

describe('canvas node controller', () => {
  test.each(['click', 'return-to-origin', 'rounded-coordinate', 'empty-stop'] as const)(
    'does not commit a pointer %s without a changed domain position',
    (scenario) => {
      const document = createDocument()
      const history = createHistory(document)
      let controller = createCanvasNodeController(document.nodes)
      controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
      if (scenario === 'return-to-origin') {
        controller = transitionCanvasNodes(controller, history, {
          type: 'changes',
          mutationsDisabled: false,
          changes: [{ type: 'position', id: 'prompt-1', position: { x: 180, y: 220 }, dragging: true }],
        }).controller
      }
      const finalNodes = createCanvasNodeController(document.nodes).flowNodes
      const stopped = transitionCanvasNodes(controller, history, {
        type: 'pointer-stop',
        mutationsDisabled: false,
        draggedNodes: scenario === 'empty-stop' ? [] : finalNodes,
      })

      expect(stopped.commit).toBe('none')
      expect(stopped.history).toBe(history)
      expect(stopped.controller.pointer).toEqual({ phase: 'idle' })
      expect(stopped.controller.flowNodes.map((node) => node.position)).toEqual(
        document.nodes.map((node) => node.position),
      )
      const repeated = transitionCanvasNodes(stopped.controller, stopped.history, {
        type: 'pointer-stop',
        mutationsDisabled: false,
        draggedNodes: finalNodes,
      })
      expect(repeated.commit).toBe('none')
      expect(repeated.history).toBe(history)
    },
  )

  test('does not save zero-distance keyboard or dragging-state-only position changes', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    for (const change of [
      { type: 'position' as const, id: 'prompt-1', position: document.nodes[0]!.position, dragging: false },
      { type: 'position' as const, id: 'prompt-1', dragging: false },
      { type: 'position' as const, id: 'missing-node', position: { x: 90, y: 90 } },
    ]) {
      const next = transitionCanvasNodes(controller, history, {
        type: 'changes',
        mutationsDisabled: false,
        changes: [change],
      })
      expect(next.commit).toBe('none')
      expect(next.history).toBe(history)
      controller = next.controller
    }
  })

  test('limits a grouped member pointer to its explicit node IDs even when React Flow emits the former group batch', () => {
    const base = createDocument()
    const document = { ...base, nodes: base.nodes.map((node) => ({ ...node, groupId: 'g' })) }
    const history = createHistory(document)
    const controller = createCanvasNodeController(document.nodes)
    const started = transitionCanvasNodes(controller, history, { type: 'pointer-start', nodeIds: ['prompt-1'] })
    const moving = transitionCanvasNodes(started.controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: document.nodes.map((node) => ({
        type: 'position' as const,
        id: node.id,
        dragging: true,
        position: { x: node.position.x + 60, y: node.position.y + 30 },
      })),
    })
    expect(moving.controller.flowNodes.find((node) => node.id === 'video-1')?.position).toEqual(
      document.nodes.find((node) => node.id === 'video-1')?.position,
    )
    const finalBatch = transitionCanvasNodes(moving.controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: document.nodes.map((node) => ({ type: 'position' as const, id: node.id, dragging: false })),
    })
    const stopped = transitionCanvasNodes(finalBatch.controller, history, {
      type: 'pointer-stop',
      mutationsDisabled: false,
      draggedNodes: moving.controller.flowNodes.map((node) =>
        node.id === 'video-1' ? { ...node, position: { x: 900, y: 900 } } : node,
      ),
    })
    expect(stopped.history.present.nodes.find((node) => node.id === 'video-1')).toEqual(
      document.nodes.find((node) => node.id === 'video-1'),
    )
    expect(stopped.history.present.nodes.every((node) => node.groupId === 'g')).toBe(true)
    expect(stopped.history.past).toHaveLength(1)
    expect(stopped.history.pastOperations[0]?.forward).toEqual([
      { type: 'move_nodes', positions: { 'prompt-1': { x: 140, y: 150 } } },
    ])
    expect(undoHistory(stopped.history).present).toEqual(document)
  })

  test('moves and removes image generation/result nodes through the generic history controller', () => {
    const base = createDocument()
    const document: WorkflowDocument = {
      ...base,
      nodes: [
        ...base.nodes,
        {
          id: 'image-1',
          type: 'image_generation',
          position: { x: 320, y: 100 },
          data: {
            label: 'Image 1',
            providerProfileId: 'profile-1',
            modelConfigId: 'model-1',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            count: 1,
          },
        },
        {
          id: 'image-result-1',
          type: 'image_result',
          position: { x: 680, y: 100 },
          data: {
            name: 'Image result 1',
            source: { kind: 'image_artifact', artifactId: 'artifact-1' },
            snapshot: {
              id: 'artifact-1',
              taskId: 'task-1',
              outputId: 'output-1',
              outputIndex: 0,
              fileUrl: 'hoodmagic-image://artifact/artifact-1',
              mimeType: 'image/png',
              sizeBytes: 3,
              source: 'provider_base64',
              contentHash: 'a'.repeat(64),
              contentIdentity: 'identity-1',
              promotions: [],
              createdAt: '2026-07-17T00:00:00.000Z',
            },
          },
        },
      ],
    }
    const history = createHistory(document)
    const controller = createCanvasNodeController(document.nodes, 'image-1')
    const moved = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [{ type: 'position', id: 'image-1', position: { x: 400, y: 180 } }],
    })
    expect(moved.history.present.nodes.find((node) => node.id === 'image-1')?.position).toEqual({ x: 400, y: 180 })
    expect(undoHistory(moved.history).present.nodes.find((node) => node.id === 'image-1')?.position).toEqual({
      x: 320,
      y: 100,
    })
    const removed = transitionCanvasNodes(moved.controller, moved.history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [{ type: 'remove', id: 'image-result-1' }],
    })
    expect(removed.controller.flowNodes.some((node) => node.id === 'image-result-1')).toBe(false)
    expect(removed.history.present.nodes.some((node) => node.id === 'image-result-1')).toBe(true)
  })

  test('creates renderer-local nodes with an idle pointer controller', () => {
    const document = createDocument()
    const controller = createCanvasNodeController(document.nodes, 'prompt-1')

    expect(controller).toMatchObject({
      primarySelectedNodeId: 'prompt-1',
      pointer: { phase: 'idle' },
      nextAbortToken: 1,
    })
    expect(controller?.flowNodes.map((node) => [node.id, Boolean(node.selected)])).toEqual([
      ['prompt-1', true],
      ['video-1', false],
    ])
  })

  test('preserves Ctrl or box multi-selection through semantic reconciliation', () => {
    const document = createDocument()
    const history = createHistory(document)
    const controller = createCanvasNodeController(document.nodes)
    const selected = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        { type: 'select', id: 'prompt-1', selected: true },
        { type: 'select', id: 'video-1', selected: true },
      ],
    })

    expect(selected).toBeDefined()
    if (!selected) {
      return
    }
    expect(selected.controller.primarySelectedNodeId).toBe('video-1')
    expect(selected.controller.flowNodes.filter((node) => node.selected).map((node) => node.id)).toEqual([
      'prompt-1',
      'video-1',
    ])

    const semanticallyCloned: WorkflowHistory = {
      ...history,
      present: {
        ...history.present,
        revision: history.present.revision + 1,
        nodes: structuredClone(history.present.nodes),
      },
    }
    const reconciled = transitionCanvasNodes(selected.controller, semanticallyCloned, {
      type: 'reconcile',
    })

    expect(reconciled.controller.flowNodes.filter((node) => node.selected).map((node) => node.id)).toEqual([
      'prompt-1',
      'video-1',
    ])
  })

  test('applies programmatic selection and clear through official node changes', () => {
    const document = createDocument()
    const history = createHistory(document)
    const controller = createCanvasNodeController(document.nodes, 'prompt-1')

    const selected = transitionCanvasNodes(controller, history, {
      type: 'select',
      nodeIds: ['video-1'],
      primarySelectedNodeId: 'video-1',
    })

    expect(selected.controller.primarySelectedNodeId).toBe('video-1')
    expect(selected.controller.flowNodes.map((node) => [node.id, Boolean(node.selected)])).toEqual([
      ['prompt-1', false],
      ['video-1', true],
    ])
    expect(selected.history).toBe(history)
    expect(selected.commit).toBe('none')

    const cleared = transitionCanvasNodes(selected.controller, history, {
      type: 'select',
      nodeIds: [],
    })

    expect(cleared.controller.primarySelectedNodeId).toBeUndefined()
    expect(cleared.controller.flowNodes.every((node) => !node.selected)).toBe(true)
  })

  test('keeps unchanged node references for a 500-node programmatic selection', () => {
    const document = createDocument()
    const prompt = document.nodes.find((node) => node.type === 'prompt')
    if (!prompt) throw new Error('Expected the primary workflow prompt node.')
    const nodes = Array.from({ length: 500 }, (_, index) => ({
      ...prompt,
      id: `prompt-${index}`,
      position: { x: index * 20, y: 0 },
      data: { ...prompt.data, text: `Prompt ${index}` },
    }))
    const history = createHistory({ ...document, nodes })
    const controller = createCanvasNodeController(nodes)

    const selected = transitionCanvasNodes(controller, history, {
      type: 'select',
      nodeIds: ['prompt-250'],
      primarySelectedNodeId: 'prompt-250',
    })

    expect(selected.controller.flowNodes[0]).toBe(controller.flowNodes[0])
    expect(selected.controller.flowNodes[249]).toBe(controller.flowNodes[249])
    expect(selected.controller.flowNodes[250]).not.toBe(controller.flowNodes[250])
    expect(selected.controller.flowNodes[499]).toBe(controller.flowNodes[499])

    const repeated = transitionCanvasNodes(selected.controller, history, {
      type: 'select',
      nodeIds: ['prompt-250'],
      primarySelectedNodeId: 'prompt-250',
    })

    expect(repeated.controller).toBe(selected.controller)
    expect(repeated.controller.flowNodes).toBe(selected.controller.flowNodes)
  })

  test('keeps twenty active pointer ticks local with history untouched', () => {
    const document = createDocument()
    const originalHistory = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    let transition = transitionCanvasNodes(controller, originalHistory, { type: 'pointer-start' })

    expect(transition.controller.pointer).toEqual({ phase: 'active' })
    controller = transition.controller
    for (let index = 1; index <= 20; index += 1) {
      transition = transitionCanvasNodes(controller, originalHistory, {
        type: 'changes',
        mutationsDisabled: false,
        changes: [
          {
            type: 'position',
            id: 'prompt-1',
            position: { x: 80 + index * 10, y: 120 + index * 5 },
            dragging: true,
          },
        ],
      })
      expect(transition.history).toBe(originalHistory)
      expect(transition.commit).toBe('none')
      controller = transition.controller
    }

    expect(controller.flowNodes[0]!.position).toEqual({ x: 280, y: 220 })
    expect(originalHistory.present.nodes[0]!.position).toEqual({ x: 80, y: 120 })
  })

  test('consumes final dragging false with one multi-node stop commit and one undo boundary', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        { type: 'select', id: 'prompt-1', selected: true },
        { type: 'select', id: 'video-1', selected: true },
      ],
    }).controller
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 310, y: 260 },
          dragging: true,
        },
        {
          type: 'position',
          id: 'video-1',
          position: { x: 760, y: 390 },
          dragging: true,
        },
      ],
    }).controller
    const finalized = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 310, y: 260 },
          dragging: false,
        },
        {
          type: 'position',
          id: 'video-1',
          position: { x: 760, y: 390 },
          dragging: false,
        },
      ],
    })

    expect(finalized.history).toBe(history)
    expect(finalized.controller.pointer).toEqual({ phase: 'finalizing', token: 1 })
    expect(finalized.abortFinalizerToken).toBe(1)
    const stopped = transitionCanvasNodes(finalized.controller, history, {
      type: 'pointer-stop',
      mutationsDisabled: false,
      draggedNodes: finalized.controller.flowNodes.filter((node) => node.selected),
    })

    expect(stopped.commit).toBe('pointer')
    expect(stopped.controller.pointer).toEqual({ phase: 'idle' })
    expect(stopped.history.past).toHaveLength(1)
    expect(stopped.history.present.nodes.map((node) => node.position)).toEqual([
      { x: 310, y: 260 },
      { x: 760, y: 390 },
    ])
    const lateAbort = transitionCanvasNodes(stopped.controller, stopped.history, {
      type: 'pointer-abort',
      token: 1,
    })
    expect(lateAbort.controller).toBe(stopped.controller)
    expect(lateAbort.history).toBe(stopped.history)
    expect(undoHistory(stopped.history).present.nodes.map((node) => node.position)).toEqual(
      history.present.nodes.map((node) => node.position),
    )
    expect(redoHistory(undoHistory(stopped.history)).present.nodes.map((node) => node.position)).toEqual([
      { x: 310, y: 260 },
      { x: 760, y: 390 },
    ])
  })

  test('finalizes an aborted pointer drag without a stop callback or history commit', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'dimensions',
          id: 'prompt-1',
          dimensions: { width: 333, height: 222 },
          setAttributes: true,
        },
      ],
    }).controller
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 540, y: 410 },
          dragging: true,
        },
      ],
    }).controller
    const finalized = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 550, y: 420 },
          dragging: false,
        },
      ],
    })
    const aborted = transitionCanvasNodes(finalized.controller, history, {
      type: 'pointer-abort',
      token: finalized.abortFinalizerToken!,
    })

    expect(aborted.commit).toBe('none')
    expect(aborted.history).toBe(history)
    expect(aborted.controller.pointer).toEqual({ phase: 'idle' })
    expect(aborted.controller.flowNodes[0]).toMatchObject({
      position: { x: 80, y: 120 },
      dragging: false,
      measured: { width: 333, height: 222 },
      width: 333,
      height: 222,
    })
  })

  test('commits the next keyboard move once after abort cleanup', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 440, y: 330 },
          dragging: true,
        },
      ],
    }).controller
    const finalized = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 450, y: 340 },
          dragging: false,
        },
      ],
    })
    const aborted = transitionCanvasNodes(finalized.controller, history, {
      type: 'pointer-abort',
      token: finalized.abortFinalizerToken!,
    })
    const keyboard = transitionCanvasNodes(aborted.controller, aborted.history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 96, y: 120 },
          dragging: false,
        },
      ],
    })

    expect(keyboard.commit).toBe('keyboard')
    expect(keyboard.controller.pointer).toEqual({ phase: 'idle' })
    expect(keyboard.history.past).toHaveLength(1)
    expect(keyboard.history.present.nodes[0]!.position).toEqual({ x: 96, y: 120 })
    expect(undoHistory(keyboard.history).present.nodes[0]!.position).toEqual({ x: 80, y: 120 })
  })

  test('uses latest history when an unrelated document edit lands during pointer drag', () => {
    const document = createDocument()
    const initial = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, initial, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, initial, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 510, y: 360 },
          dragging: true,
        },
      ],
    }).controller
    const latest = commitHistory(initial, { ...initial.present, name: 'Edited during drag' })
    const reconciled = transitionCanvasNodes(controller, latest, { type: 'reconcile' })
    const finalized = transitionCanvasNodes(reconciled.controller, latest, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 520, y: 370 },
          dragging: false,
        },
      ],
    })
    const stopped = transitionCanvasNodes(finalized.controller, latest, {
      type: 'pointer-stop',
      mutationsDisabled: false,
      draggedNodes: finalized.controller.flowNodes.filter((node) => node.id === 'prompt-1'),
    })

    expect(stopped.history.present.name).toBe('Edited during drag')
    expect(stopped.history.present.nodes[0]!.position).toEqual({ x: 520, y: 370 })
    expect(stopped.history.past).toHaveLength(2)
    expect(undoHistory(stopped.history).present.name).toBe('Edited during drag')
  })

  test('rolls back and holds an active pointer until disabled final false arrives', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'dimensions',
          id: 'prompt-1',
          dimensions: { width: 300, height: 210 },
        },
      ],
    }).controller
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 620, y: 460 },
          dragging: true,
        },
      ],
    }).controller
    const conflicted = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: true,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 630, y: 470 },
          dragging: true,
        },
      ],
    })

    expect(conflicted.commit).toBe('none')
    expect(conflicted.history).toBe(history)
    expect(conflicted.controller.pointer).toEqual({ phase: 'cancelled' })
    expect(conflicted.controller.flowNodes[0]).toMatchObject({
      position: { x: 80, y: 120 },
      measured: { width: 300, height: 210 },
    })

    const settled = transitionCanvasNodes(conflicted.controller, history, {
      type: 'changes',
      mutationsDisabled: true,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 640, y: 480 },
          dragging: false,
        },
      ],
    })

    expect(settled.commit).toBe('none')
    expect(settled.history).toBe(history)
    expect(settled.controller.pointer).toEqual({ phase: 'idle' })
    expect(settled.controller.flowNodes[0]!.position).toEqual({ x: 80, y: 120 })
  })

  test('rejects a pointer stop that arrives after mutations become disabled', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 620, y: 460 },
          dragging: true,
        },
      ],
    }).controller

    const stopped = transitionCanvasNodes(controller, history, {
      type: 'pointer-stop',
      mutationsDisabled: true,
      draggedNodes: controller.flowNodes.filter((node) => node.id === 'prompt-1'),
    })

    expect(stopped.commit).toBe('none')
    expect(stopped.history).toBe(history)
    expect(stopped.controller.pointer).toEqual({ phase: 'idle' })
    expect(stopped.controller.flowNodes[0]!.position).toEqual({ x: 80, y: 120 })
  })

  test('cancels active drag state when a dragged node is removed', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 650, y: 480 },
          dragging: true,
        },
      ],
    }).controller
    const removed = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [{ type: 'remove', id: 'prompt-1' }],
    })

    expect(removed.commit).toBe('none')
    expect(removed.history).toBe(history)
    expect(removed.controller.pointer).toEqual({ phase: 'cancelled' })
    expect(removed.controller.flowNodes.map((node) => node.id)).toEqual(['video-1'])
    expect(removed.controller.flowNodes[0]!.position).toEqual(history.present.nodes[1]!.position)
  })

  test('cancels active drag state when domain reconciliation removes a node', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'video-1',
          position: { x: 900, y: 520 },
          dragging: true,
        },
      ],
    }).controller
    const withoutPrompt: WorkflowHistory = {
      ...history,
      present: {
        ...history.present,
        nodes: history.present.nodes.filter((node) => node.id !== 'prompt-1'),
      },
    }

    const reconciled = transitionCanvasNodes(controller, withoutPrompt, { type: 'reconcile' })

    expect(reconciled.commit).toBe('none')
    expect(reconciled.history).toBe(withoutPrompt)
    expect(reconciled.controller.pointer).toEqual({ phase: 'cancelled' })
    expect(reconciled.controller.flowNodes.map((node) => node.id)).toEqual(['video-1'])
    expect(reconciled.controller.flowNodes[0]!.position).toEqual(withoutPrompt.present.nodes[0]!.position)
  })

  test('swallows a late final pointer batch after domain removal before one keyboard commit', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        { type: 'select', id: 'prompt-1', selected: true },
        { type: 'select', id: 'video-1', selected: true },
      ],
    }).controller
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'prompt-1',
          position: { x: 640, y: 470 },
          dragging: true,
        },
        {
          type: 'position',
          id: 'video-1',
          position: { x: 910, y: 530 },
          dragging: true,
        },
      ],
    }).controller
    const removedHistory: WorkflowHistory = {
      ...history,
      present: {
        ...history.present,
        nodes: history.present.nodes.filter((node) => node.id !== 'prompt-1'),
      },
    }
    const cancelled = transitionCanvasNodes(controller, removedHistory, { type: 'reconcile' })
    const lateFinal = transitionCanvasNodes(cancelled.controller, removedHistory, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'video-1',
          position: { x: 920, y: 540 },
          dragging: false,
        },
      ],
    })

    expect(lateFinal.commit).toBe('none')
    expect(cancelled.controller.pointer).toEqual({ phase: 'cancelled' })
    expect(lateFinal.history).toBe(removedHistory)
    expect(lateFinal.controller.pointer).toEqual({ phase: 'idle' })
    expect(lateFinal.controller.flowNodes[0]!.position).toEqual(removedHistory.present.nodes[0]!.position)

    const authoritative = removedHistory.present.nodes[0]!.position
    const keyboard = transitionCanvasNodes(lateFinal.controller, lateFinal.history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'video-1',
          position: { x: authoritative.x + 16, y: authoritative.y },
          dragging: false,
        },
      ],
    })

    expect(keyboard.commit).toBe('keyboard')
    expect(keyboard.history.past).toHaveLength(removedHistory.past.length + 1)
    expect(keyboard.history.present.nodes[0]!.position).toEqual({
      x: authoritative.x + 16,
      y: authoritative.y,
    })
    expect(undoHistory(keyboard.history).present.nodes[0]!.position).toEqual(authoritative)
  })

  test('holds explicit active cancellation until final false or a new pointer start', () => {
    const document = createDocument()
    const history = createHistory(document)
    let controller = createCanvasNodeController(document.nodes)
    controller = transitionCanvasNodes(controller, history, { type: 'pointer-start' }).controller
    controller = transitionCanvasNodes(controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'video-1',
          position: { x: 900, y: 520 },
          dragging: true,
        },
      ],
    }).controller
    const cancelled = transitionCanvasNodes(controller, history, { type: 'cancel-pointer' })

    expect(cancelled.commit).toBe('none')
    expect(cancelled.history).toBe(history)
    expect(cancelled.controller.pointer).toEqual({ phase: 'cancelled' })
    expect(cancelled.controller.flowNodes[1]!.position).toEqual(history.present.nodes[1]!.position)

    const restarted = transitionCanvasNodes(cancelled.controller, history, {
      type: 'pointer-start',
    })
    expect(restarted.controller.pointer).toEqual({ phase: 'active' })

    const stopped = transitionCanvasNodes(cancelled.controller, history, {
      type: 'pointer-stop',
      mutationsDisabled: false,
      draggedNodes: cancelled.controller.flowNodes.filter((node) => node.id === 'video-1'),
    })
    expect(stopped.commit).toBe('none')
    expect(stopped.history).toBe(history)
    expect(stopped.controller.pointer).toEqual({ phase: 'idle' })
    expect(stopped.controller.flowNodes[1]!.position).toEqual(history.present.nodes[1]!.position)

    const settled = transitionCanvasNodes(cancelled.controller, history, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        {
          type: 'position',
          id: 'video-1',
          position: { x: 920, y: 540 },
          dragging: false,
        },
      ],
    })
    expect(settled.commit).toBe('none')
    expect(settled.history).toBe(history)
    expect(settled.controller.pointer).toEqual({ phase: 'idle' })
    expect(settled.controller.flowNodes[1]!.position).toEqual(history.present.nodes[1]!.position)
  })

  void transitionCanvasNodes
})
