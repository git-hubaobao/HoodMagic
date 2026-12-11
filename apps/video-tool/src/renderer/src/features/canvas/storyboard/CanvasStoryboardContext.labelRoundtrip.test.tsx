import { join } from 'node:path'

import {
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowStoryboardSourceNode,
} from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { assignMainCanvasNodeIdentities } from '../../../../../main/workflows/CanvasNodeIdentityPersistence'
import { reconcileWorkflowDocumentEvent } from '../../../workflow/canvasModel'
import {
  acknowledgeCanvasHistory,
  commitHistory,
  createHistory,
  redoHistory,
  undoHistory,
} from '../../../workflow/history'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasSurfaceFoundation } from '../hooks/useCanvasSurfaceFoundation'
import { CanvasStoryboardProvider, useCanvasStoryboard } from './CanvasStoryboardContext'

const batchFromProvider = (count: number) => {
  const source: WorkflowStoryboardSourceNode = {
    id: 'storyboard-source',
    type: 'storyboard_source',
    position: { x: 40, y: 80 },
    data: { bookId: 'label-roundtrip-book', rowScope: { kind: 'all' } },
  }
  const current: WorkflowDocument = {
    ...createPrimaryWorkflow('storyboard-label-roundtrip', '2026-10-17T00:00:00.000Z'),
    nodes: [source],
    edges: [],
  }
  const history = createHistory(current)
  const commit = vi.fn<CommitCanvasDocument>(() => true)
  const onError = vi.fn()
  const captured: { current: ReturnType<typeof useCanvasStoryboard> } = { current: undefined }
  const Capture = () => {
    captured.current = useCanvasStoryboard()
    return null
  }
  renderToStaticMarkup(
    <CanvasStoryboardProvider
      props={{ api: {}, onError } as unknown as CanvasSurfaceProps}
      foundation={
        {
          history,
          historyRef: { current: history },
          language: 'en',
          providerRuntimeCatalog: {schemaVersion:1,models:[],defaults:{video:'default-video'},retiredModels:[]},
        } as unknown as CanvasSurfaceFoundation
      }
      commit={commit}
      disabled={false}
    >
      <Capture />
    </CanvasStoryboardProvider>,
  )
  if (!captured.current) throw new Error('Storyboard context was not provided.')
  const rowIds = Array.from({ length: count }, (_, index) => `shot-${index}`)
  captured.current.batch(source.id, rowIds)
  expect(onError).not.toHaveBeenCalled()
  expect(commit).toHaveBeenCalledTimes(1)
  const committed = commit.mock.calls[0]
  if (!committed) throw new Error('Storyboard batch was not committed.')
  const [draft, operations] = committed
  return { current, history, draft, operations, rowIds }
}

describe('Storyboard batch label persistence roundtrip', () => {
  it.each([1, 100])('acknowledges %i custom-labelled targets without phantom dirty operations', async (count) => {
    const { current, history, draft, operations, rowIds } = batchFromProvider(count)
    const targets = draft.nodes.filter((node) => node.type === 'video_generation')
    expect(targets).toHaveLength(count)

    // Exercise Main's actual label normalization and identity remapping without
    // persisting a sidecar or creating any production workflow data.
    const assigned = await assignMainCanvasNodeIdentities(
      {
        commandId: `storyboard-label-roundtrip-${count}`,
        workflowId: current.id,
        expectedGraphRevision: current.revision,
        operations,
      },
      current,
      {
        workflowsDirectory: join(process.cwd(), 'tmp', 'storyboard-label-roundtrip-no-write'),
        listHistoricalNodeIds: async () => [],
      },
    )
    const authoritative = {
      ...reduceCanvasOperations(current, assigned.command.operations).workflow,
      revision: current.revision + 1,
    }
    const acknowledged = acknowledgeCanvasHistory(
      commitHistory(history, draft, operations),
      authoritative,
      assigned.nodeIdentityAssignments,
    )

    expect(deriveCanvasOperations(authoritative, acknowledged.present)).toEqual([])
    expect(acknowledged.present).toEqual(authoritative)
    expect(targets.every((node,index) => node.data.label === 'Shot '+String(index+1).padStart(2,'0') && node.data.labelMode === 'custom' && node.data.generationMode==='reference' && node.data.modelConfigId==='default-video')).toBe(
      true,
    )
    expect(assigned.nodeIdentityAssignments).toHaveLength(count)
    expect(
      acknowledged.present.edges.map((edge) =>
        edge.binding?.mode === 'storyboard_row' ? edge.binding.rowId : undefined,
      ),
    ).toEqual(rowIds)

    const firstActualTarget = authoritative.nodes.find((node) => node.type === 'video_generation')
    if (!firstActualTarget) throw new Error('Main did not assign the storyboard target.')
    const remoteDeletion = {
      ...reduceCanvasOperations(authoritative, [{ type: 'remove_nodes', nodeIds: [firstActualTarget.id] }]).workflow,
      revision: authoritative.revision + 1,
    }
    const reconciled = reconcileWorkflowDocumentEvent(authoritative, acknowledged.present, remoteDeletion)
    expect(reconciled.kind).toBe('resolved')
    if (reconciled.kind !== 'resolved') throw new Error('Clean remote deletion conflicted.')
    expect(reconciled.shouldSave).toBe(false)
    expect(reconciled.workflow.nodes.some((node) => node.id === firstActualTarget.id)).toBe(false)

    const undone = undoHistory(acknowledged)
    expect(undone.present.nodes).toEqual(current.nodes)
    expect(undone.present.edges).toEqual([])
    const redone = redoHistory(undone)
    expect(deriveCanvasOperations(authoritative, redone.present)).toEqual([])
    expect(redone.present.nodes).toEqual(authoritative.nodes)
    expect(redone.present.edges).toEqual(authoritative.edges)
  })
})
