import {
  type CanvasOperation,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasClipboardError } from '../../../workflow/canvasClipboardModel'
import { type CanvasNodeController, createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { createHistory, type WorkflowHistory } from '../../../workflow/history'
import { useCanvasClipboardActions } from './useCanvasClipboardActions'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

const groupedWorkflow = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('clipboard-hook', '2026-07-29T00:00:00.000Z')
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, groupId: 'group-source' })),
  }
}

const selectedController = (workflow: WorkflowDocument): CanvasNodeController => {
  const controller = createCanvasNodeController(workflow.nodes, 'prompt-1')
  return {
    ...controller,
    flowNodes: controller.flowNodes.map((node) => ({ ...node, selected: node.id === 'prompt-1' })),
  }
}

const createHarness = (commit = true, wholeGroup = true) => {
  const workflow = groupedWorkflow()
  const historyRef: { current: WorkflowHistory } = { current: createHistory(workflow) }
  const nodeControllerRef = { current: selectedController(workflow) }
  if (wholeGroup) {
    nodeControllerRef.current = {
      ...nodeControllerRef.current,
      flowNodes: nodeControllerRef.current.flowNodes.map((node) => ({ ...node, selected: true })),
    }
  }
  const committed: WorkflowDocument[] = []
  const commitDocument = vi.fn((document: WorkflowDocument, _operations?: readonly CanvasOperation[]): boolean => {
    if (!commit) return false
    committed.push(document)
    historyRef.current = createHistory(document)
    return true
  })
  const selectCanvasNodes = vi.fn()
  let identitySequence = 0
  const actions = mountHook(() =>
    useCanvasClipboardActions({
      commitDocument,
      createStableId: () => `hook-${++identitySequence}`,
      historyRef,
      nodeControllerRef,
      selectCanvasNodes,
    }),
  )
  return { actions, committed, commitDocument, selectCanvasNodes, workflow }
}

describe('useCanvasClipboardActions', () => {
  it('copies and pastes only the selected member without changing its source group', () => {
    const { actions, committed, workflow } = createHarness(true, false)
    const clipboard = actions.copySelection()
    expect(clipboard.nodes.map((node) => node.id)).toEqual(['prompt-1'])
    expect(clipboard.edges).toEqual([])
    expect(actions.pasteSelection()).toEqual(['node-hook-1'])
    expect(committed[0]?.nodes.slice(0, workflow.nodes.length)).toEqual(workflow.nodes)
    expect(committed[0]?.nodes.at(-1)).not.toHaveProperty('groupId')
  })

  it('copies explicit whole-group selection, commits one semantic paste, and selects the pasted graph', () => {
    const { actions, committed, commitDocument, selectCanvasNodes, workflow } = createHarness()

    const clipboard = actions.executeCanvasClipboardCommand({ type: 'copy-selection' })
    expect('nodes' in clipboard ? clipboard.nodes.map((node) => node.id) : []).toEqual(['prompt-1', 'video-1'])
    expect(actions.hasClipboard()).toBe(true)

    const pastedNodeIds = actions.executeCanvasClipboardCommand({ type: 'paste-selection' })

    expect(pastedNodeIds).toEqual(['node-hook-1', 'node-hook-2'])
    expect(commitDocument).toHaveBeenCalledOnce()
    const operations = commitDocument.mock.calls[0]?.[1]
    if (!operations) throw new Error('Expected semantic paste operations.')
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(committed[0])
    expect(committed[0]?.nodes.slice(-2).map((node) => node.position)).toEqual([
      { x: 128, y: 168 },
      { x: 488, y: 168 },
    ])
    expect(committed[0]?.edges.at(-1)).toMatchObject({
      id: 'edge-hook-3',
      sourceNodeId: 'node-hook-1',
      targetNodeId: 'node-hook-2',
    })
    expect(operations).toEqual([
      expect.objectContaining({ type: 'add_nodes' }),
      expect.objectContaining({ type: 'connect_edges' }),
      expect.objectContaining({ type: 'replace_groups' }),
    ])
    expect(committed[0]?.groups).toEqual([
      { id: 'group-source', name: '编组 1' },
      { id: 'group-hook-4', name: '编组 1 副本' },
    ])
    expect(selectCanvasNodes).toHaveBeenCalledExactlyOnceWith(['node-hook-1', 'node-hook-2'], 'node-hook-1')
  })

  it('uses fresh stable identities and a visible cascade offset for repeated paste commands', () => {
    const { actions, committed } = createHarness()
    actions.copySelection()

    expect(actions.pasteSelection()).toEqual(['node-hook-1', 'node-hook-2'])
    expect(actions.pasteSelection()).toEqual(['node-hook-5', 'node-hook-6'])

    expect(committed[1]?.nodes.slice(-2).map((node) => node.position)).toEqual([
      { x: 176, y: 216 },
      { x: 536, y: 216 },
    ])
  })

  it('reports empty clipboard and rejected commits without swallowing the error', () => {
    const empty = createHarness()
    expect(() => empty.actions.pasteSelection()).toThrowError(
      expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'empty_clipboard' }),
    )

    const rejected = createHarness(false)
    rejected.actions.copySelection()
    expect(() => rejected.actions.pasteSelection()).toThrowError(
      expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'commit_rejected' }),
    )
    expect(rejected.selectCanvasNodes).not.toHaveBeenCalled()
  })
})
