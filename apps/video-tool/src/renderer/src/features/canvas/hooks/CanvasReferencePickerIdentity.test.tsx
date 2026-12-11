import { type AssetItem, createPrimaryWorkflow, reduceCanvasOperations } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { createHistory } from '../../../workflow/history'
import { useCanvasReferencePickerActions } from './useCanvasReferencePickerActions'

const asset: AssetItem = {
  id: 'a',
  name: 'Still',
  assetType: 'Image',
  status: 'Active',
  assetUrl: 'asset://a',
  url: 'https://cdn.example/still.png',
  libraryKind: 'public_url',
}
const harness = (configure?: (options: Parameters<typeof useCanvasReferencePickerActions>[0]) => void) => {
  const seed = createPrimaryWorkflow('picker')
  const workflow = {
    ...seed,
    nodes: [
      ...seed.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, generationMode: 'reference' as const } }
          : node,
      ),
      {
        id: 'source',
        type: 'image_asset' as const,
        position: { x: 0, y: 0 },
        data: {
          assetId: 'a',
          name: 'Still',
          namespace: 'hoodmagic' as const,
          status: 'Active' as const,
          assetUrl: 'asset://a',
        },
      },
    ],
    edges: [],
  }
  const historyRef = { current: createHistory(workflow) }
  const commit = vi.fn(
    (
      _workflow: import('@hoodmagic/video-core').WorkflowDocument,
      _operations: readonly import('@hoodmagic/video-core').CanvasOperation[],
    ) => true,
  )
  const onError = vi.fn()
  let actions!: ReturnType<typeof useCanvasReferencePickerActions>
  function Host() {
    const options: Parameters<typeof useCanvasReferencePickerActions>[0] = {
      api: {
        applyCanvasCommand: vi.fn(async (envelope) => ({
          ok: true as const,
          result: {
            commandId: envelope.commandId,
            workflowId: workflow.id,
            graphRevision: workflow.revision + 1,
            workflow: {
              ...reduceCanvasOperations(historyRef.current.present, envelope.operations).workflow,
              revision: workflow.revision + 1,
            },
            changedNodeIds: [],
            changedEdgeIds: [],
            nodeIdentityAssignments: [],
            duplicate: false,
          },
        })),
      },
      publishHistory: (next) => {
        commit(next.present, [])
        historyRef.current = next
      },
      synchronizeAuthoritativeWorkflow: () => true,
      assetsRef: { current: [asset] },
      canvasElementRef: { current: null },
      closeCanvasMenu: () => {},
      commitDocument: commit,
      historyRef,
      languageRef: { current: 'en' },
      mutationsDisabled: false,
      onError,
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      workflow,
    }
    configure?.(options)
    actions = useCanvasReferencePickerActions(options)
    return null
  }
  renderToStaticMarkup(createElement(Host))
  const opener = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 32, height: 32 }) } as HTMLElement
  const open = () => actions.openContextPickerForNode('video-1', 'referenceImages', 'Image', opener)
  return { actions, historyRef, commit, onError, open }
}

it.each(['project', 'mode', 'node', 'cancel'] as const)('rejects picker selection after %s changes', async (change) => {
  const h = harness()
  expect(h.open()).toBe(true)
  const current = h.historyRef.current.present
  if (change === 'project') h.historyRef.current = createHistory({ ...current, projectId: 'other' })
  if (change === 'mode')
    h.historyRef.current = createHistory({
      ...current,
      nodes: current.nodes.map((node) =>
        node.type === 'video_generation' ? { ...node, data: { ...node.data, generationMode: 'edit' } } : node,
      ),
    })
  if (change === 'node') h.historyRef.current = createHistory({ ...current, nodes: [] })
  if (change === 'cancel') h.actions.closeReferencePicker({ restoreFocus: false })
  await h.actions.handleCanvasNodePick('source')
  expect(h.commit).not.toHaveBeenCalled()
  expect(h.onError).not.toHaveBeenCalled()
})

it('does not route an old Canvas click into a new picking session', async () => {
  const h = harness()
  h.open()
  const oldToken = 1
  h.open()
  await h.actions.handleCanvasNodePick('source', oldToken)
  expect(h.commit).not.toHaveBeenCalled()
  await h.actions.handleCanvasNodePick('source', 2)
  expect(h.commit).toHaveBeenCalledOnce()
  expect(h.commit.mock.calls[0]?.[0].nodes).toHaveLength(h.historyRef.current.present.nodes.length)
})

it('does not publish a rejected Main command', async () => {
  const h = harness((o) => {
    o.api.applyCanvasCommand = vi.fn(
      async () =>
        ({
          ok: false,
          rejected: { code: 'canvas_graph_invalid', stage: 'graph_validation', retryable: false },
        }) as const,
    )
  })
  h.open()
  await h.actions.handleCanvasNodePick('source')
  expect(h.commit).not.toHaveBeenCalled()
  expect(h.historyRef.current.present.edges).toEqual([])
})
it('retries an unknown outcome under the same command identity before accepting another click', async () => {
  const ids: string[] = []
  const h = harness((o) => {
    const apply = o.api.applyCanvasCommand
    o.api.applyCanvasCommand = vi.fn(async (command) => {
      ids.push(command.commandId)
      if (ids.length === 1) throw Error('lost reply')
      return apply(command)
    })
  })
  h.open()
  await h.actions.handleCanvasNodePick('source')
  expect(h.commit).not.toHaveBeenCalled()
  await h.actions.handleCanvasNodePick('different-source')
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBe(ids[1])
  expect(h.commit).toHaveBeenCalledOnce()
})
it('does not publish a reply into a different project', async () => {
  let resolve!: () => void
  const wait = new Promise<void>((r) => {
    resolve = r
  })
  const h = harness((o) => {
    const apply = o.api.applyCanvasCommand
    o.api.applyCanvasCommand = vi.fn(async (command) => {
      const result = await apply(command)
      await wait
      return result
    })
  })
  h.open()
  const pick = h.actions.handleCanvasNodePick('source')
  await Promise.resolve()
  h.historyRef.current = createHistory({ ...h.historyRef.current.present, projectId: 'other' })
  resolve()
  await pick
  expect(h.commit).not.toHaveBeenCalled()
})

it('captures the output version before waiting for autosave', async () => {
  let resolve!: () => void
  const wait = new Promise<void>((r) => {
    resolve = r
  })
  let selection = {
    policy: 'pinned' as const,
    hasNewerVersion: false,
    runId: 'run-a',
    artifactId: 'artifact-a',
    availability: 'available' as const,
  }
  const h = harness((o) => {
    o.getSelection = () => selection
    o.flushWorkflow = async () => {
      await wait
      return o.historyRef.current.present
    }
  })
  h.historyRef.current.present.nodes = h.historyRef.current.present.nodes.map((n) =>
    n.id === 'source'
      ? { ...h.historyRef.current.present.nodes.find((n) => n.type === 'video_generation')!, id: 'source' }
      : n,
  )
  h.open()
  const pick = h.actions.handleCanvasNodePick('source')
  selection = { ...selection, runId: 'run-b', artifactId: 'artifact-b' }
  resolve()
  await pick
  expect(h.historyRef.current.present.edges[0]?.binding).toMatchObject({
    mode: 'pinned',
    runId: 'run-a',
    artifactId: 'artifact-a',
  })
})
it('removes the primary source mirrors while preserving the source node', async () => {
  const h = harness()
  const current = h.historyRef.current.present
  h.historyRef.current = {
    ...h.historyRef.current,
    present: {
      ...current,
      nodes: current.nodes.map((n) =>
        n.type === 'video_generation'
          ? {
              ...n,
              data: {
                ...n.data,
                primarySource: { kind: 'asset' as const, assetId: 'a' },
                sourceAsset: {
                  assetId: 'a',
                  name: 'Video',
                  namespace: 'hoodmagic' as const,
                  status: 'Active' as const,
                  assetUrl: 'asset://a',
                },
              },
            }
          : n,
      ),
      edges: [
        {
          id: 'ref',
          order: 0,
          sourceNodeId: 'source',
          sourceHandle: 'video',
          targetNodeId: 'video-1',
          targetHandle: 'referenceVideos',
          binding: { mode: 'asset', sourceNodeId: 'source', assetId: 'a' },
        },
      ],
    },
  }
  await h.actions.removeCanvasReference('ref')
  expect(h.historyRef.current.present.nodes.some((n) => n.id === 'source')).toBe(true)
  expect(h.historyRef.current.present.edges).toHaveLength(0)
  const target = h.historyRef.current.present.nodes.find((n) => n.id === 'video-1')
  expect(target?.data).not.toHaveProperty('primarySource')
  expect(target?.data).not.toHaveProperty('sourceAsset')
})

it.each(['audio capability', 'running target'] as const)(
  'invalidates an open picker when %s changes',
  async (change) => {
    let options!: Parameters<typeof useCanvasReferencePickerActions>[0]
    const h = harness((o) => {
      options = o
      o.audioModelOptions = []
      o.runningNodeIds = new Set()
    })
    h.open()
    if (change === 'audio capability') options.audioModelOptions = [{ id: 'new' }]
    else options.runningNodeIds = new Set(['video-1'])
    await h.actions.handleCanvasNodePick('source')
    expect(h.commit).not.toHaveBeenCalled()
  },
)
