import {
  type CanvasOperation,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasOverlays'
import { type CanvasNodeController, createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { createHistory } from '../../../workflow/history'
import { useCanvasSelectionActions } from './useCanvasSelectionActions'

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

const selectedController = (workflow: WorkflowDocument, selectedIds: readonly string[]): CanvasNodeController => {
  const selected = new Set(selectedIds)
  const controller = createCanvasNodeController(workflow.nodes, selectedIds[0])
  return {
    ...controller,
    flowNodes: controller.flowNodes.map((node) => ({ ...node, selected: selected.has(node.id) })),
  }
}

type HookOptions = Parameters<typeof useCanvasSelectionActions>[0]

const createHarness = (
  workflow: WorkflowDocument = createPrimaryWorkflow('selection-actions', '2026-07-29T00:00:00.000Z'),
  selectedIds: readonly string[] = ['prompt-1', 'video-1'],
  overrides: Partial<HookOptions> = {},
) => {
  const committedDocuments: WorkflowDocument[] = []
  const commitDocument = vi.fn((document: WorkflowDocument, _operations?: readonly CanvasOperation[]): boolean => {
    committedDocuments.push(document)
    return true
  })
  const executeCanvasCommand = vi.fn()
  const setMultiSelectionToolbar = vi.fn()
  const actions = mountHook(() =>
    useCanvasSelectionActions({
      commitDocument,
      executeCanvasCommand,
      historyRef: { current: createHistory(workflow) },
      mutationsDisabled: false,
      nodeControllerRef: { current: selectedController(workflow, selectedIds) },
      setMultiSelectionToolbar,
      ...overrides,
    }),
  )
  return { actions, commitDocument, committedDocuments, executeCanvasCommand, setMultiSelectionToolbar }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useCanvasSelectionActions', () => {
  it('aligns the expanded multi-selection using measured canvas geometry', () => {
    const workflow = createPrimaryWorkflow('selection-align', '2026-07-29T00:00:00.000Z')
    const baseController = selectedController(workflow, ['prompt-1', 'video-1'])
    const controller: CanvasNodeController = {
      ...baseController,
      flowNodes: baseController.flowNodes.map((node) => ({
        ...node,
        measured: node.id === 'prompt-1' ? { width: 200, height: 100 } : { width: 100, height: 80 },
      })) as CanvasNodeController['flowNodes'],
    }
    const { actions, commitDocument, committedDocuments } = createHarness(workflow, [], {
      nodeControllerRef: { current: controller },
    })

    actions.arrangeCanvasNodes('right')

    expect(commitDocument).toHaveBeenCalledOnce()
    const committed = committedDocuments[0]
    const operations = commitDocument.mock.calls[0]?.[1]
    if (!operations) throw new Error('Expected semantic selection operations.')
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(committed)
    expect(committed?.nodes.map((node) => ({ id: node.id, position: node.position }))).toEqual([
      { id: 'prompt-1', position: { x: 340, y: 120 } },
      { id: 'video-1', position: { x: 440, y: 120 } },
    ])
  })

  it('does not add a graph revision or undo entry for an already aligned selection', () => {
    const workflow = createPrimaryWorkflow('selection-aligned', '2026-07-29T00:00:00.000Z')
    const { actions, commitDocument } = createHarness(workflow)

    actions.arrangeCanvasNodes('top')

    expect(commitDocument).not.toHaveBeenCalled()
  })

  it('lays out the whole graph by dependency level in auto mode', () => {
    const workflow = createPrimaryWorkflow('selection-auto', '2026-07-29T00:00:00.000Z')
    const { actions, committedDocuments } = createHarness(workflow, [])

    actions.arrangeCanvasNodes('auto')

    const committed = committedDocuments[0]
    expect(committed?.nodes.map((node) => ({ id: node.id, position: node.position }))).toEqual([
      { id: 'prompt-1', position: { x: 80, y: 80 } },
      { id: 'video-1', position: { x: 460, y: 80 } },
    ])
  })

  it('keeps compact generator cards separate before React Flow has measured them', () => {
    const primary = createPrimaryWorkflow('selection-compact-cards', '2026-07-29T00:00:00.000Z')
    const video = primary.nodes.find((node) => node.type === 'video_generation')
    const edge = primary.edges.find((candidate) => candidate.targetNodeId === video?.id)
    if (!video || !edge) throw new Error('Expected a primary workflow video node and edge.')
    const sibling = { ...structuredClone(video), id: 'video-2', position: { x: 640, y: 180 } }
    const workflow = {
      ...primary,
      nodes: [...primary.nodes, sibling],
      edges: [...primary.edges, { ...structuredClone(edge), id: 'edge-prompt-1-video-2', targetNodeId: sibling.id }],
    }
    const { actions, committedDocuments } = createHarness(workflow, [])

    actions.arrangeCanvasNodes('auto')

    const positioned = new Map(committedDocuments[0]?.nodes.map((node) => [node.id, node.position]))
    expect(positioned.get('video-1')).toEqual({ x: 460, y: 80 })
    expect(positioned.get('video-2')).toEqual({ x: 460, y: 264 })
  })

  it('groups selected nodes and only updates the toolbar after a successful commit', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-29T08:00:00.000Z'))
    const { actions, commitDocument, committedDocuments, setMultiSelectionToolbar } = createHarness()

    actions.setSelectedNodesGrouped(true)

    const committed = committedDocuments[0]
    const groupIds = new Set(committed?.nodes.map((node) => node.groupId))
    expect(groupIds.size).toBe(1)
    expect([...groupIds][0]).toMatch(/^group-/)
    expect(committed?.groups).toEqual([{ id: expect.stringMatching(/^group-/u), name: '编组 1' }])
    expect(commitDocument.mock.calls[0]?.[1]).toEqual([
      expect.objectContaining({ type: 'replace_nodes' }),
      expect.objectContaining({ type: 'replace_groups', groups: committed?.groups }),
    ])
    expect(setMultiSelectionToolbar).toHaveBeenCalledOnce()
    const update = setMultiSelectionToolbar.mock.calls[0]?.[0] as (
      current: CanvasMultiSelectionToolbarState | undefined,
    ) => CanvasMultiSelectionToolbarState | undefined
    expect(update({ clientPoint: { x: 1, y: 2 }, nodeCount: 2, canGroup: true, canUngroup: false })).toEqual({
      clientPoint: { x: 1, y: 2 },
      nodeCount: 2,
      canGroup: false,
      canUngroup: true,
      selectionGroupId: expect.stringMatching(/^group-/u),
    })

    const failed = createHarness(undefined, undefined, { commitDocument: vi.fn(() => false) })
    failed.actions.setSelectedNodesGrouped(true)
    expect(failed.setMultiSelectionToolbar).not.toHaveBeenCalled()
  })

  it('ungroups an explicitly selected complete group', () => {
    const base = createPrimaryWorkflow('selection-ungroup', '2026-07-29T00:00:00.000Z')
    const grouped: WorkflowDocument = {
      ...base,
      nodes: base.nodes.map((node) => ({ ...node, groupId: 'group-existing' })),
    }
    const { actions, commitDocument, committedDocuments } = createHarness(grouped, ['prompt-1', 'video-1'])

    expect([...actions.selectedCanvasNodeIds()]).toEqual(['prompt-1', 'video-1'])
    actions.setSelectedNodesGrouped(false)

    expect(committedDocuments[0]?.nodes.every((node) => node.groupId === undefined)).toBe(true)
    expect(committedDocuments[0]?.groups).toEqual([])
    expect(commitDocument.mock.calls[0]?.[1]).toEqual([
      expect.objectContaining({ type: 'replace_nodes' }),
      { type: 'replace_groups', groups: [] },
    ])
  })

  it('rejects mutation actions while disabled and delegates deletion to the command dispatcher', () => {
    const disabled = createHarness(undefined, undefined, { mutationsDisabled: true })

    disabled.actions.arrangeCanvasNodes('left')
    disabled.actions.setSelectedNodesGrouped(true)
    expect(disabled.commitDocument).not.toHaveBeenCalled()
    expect(disabled.setMultiSelectionToolbar).not.toHaveBeenCalled()

    disabled.actions.deleteSelectedCanvasNodes()
    expect(disabled.executeCanvasCommand).toHaveBeenCalledExactlyOnceWith({ type: 'delete-selection' })
  })

  it('does not commit selection-only arrangements without enough selected nodes', () => {
    const { actions, commitDocument } = createHarness(undefined, ['prompt-1'])

    actions.arrangeCanvasNodes('left')

    expect(commitDocument).not.toHaveBeenCalled()
  })
})
