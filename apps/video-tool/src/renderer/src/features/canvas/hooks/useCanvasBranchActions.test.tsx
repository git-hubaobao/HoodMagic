import type { CanvasOperation, WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/video'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createHistory } from '../../../workflow/history'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'
import { useCanvasBranchActions } from './useCanvasBranchActions'

describe('useCanvasBranchActions', () => {
  it('pins a standalone imported image editor to its exact historical output', () => {
    const initial = createCanvasPrimaryWorkflow('imported-image-editor', '2026-10-23T00:00:00.000Z')
    const source = { id: 'imported-image', type: 'imported_result' as const, position: { x: 0, y: 0 }, data: { name: 'Imported V1', mediaKind: 'image' as const, reference: { snapshotId: 'snapshot-A', outputId: 'output-A' } } }
    const workflow: WorkflowDocument = { ...initial, nodes: [source] }
    const commitDocument = vi.fn(() => true), onError = vi.fn()
    let actions!: ReturnType<typeof useCanvasBranchActions>
    const Harness = () => {
      actions = useCanvasBranchActions({ commitDocument, historicalRunNodeIds: new Set(), historyRef: { current: createHistory(workflow) }, languageRef: { current: 'en' }, onError, persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } }, selectCanvasNodes: vi.fn(), selectedEdgeIdsRef: { current: new Set() }, setSelectedEdgeIds: vi.fn() })
      return null
    }
    renderToStaticMarkup(createElement(Harness)); actions.createEditBranch(source.id)
    expect(onError).not.toHaveBeenCalled()
    expect(commitDocument).toHaveBeenCalledOnce()
    const next = (commitDocument.mock.calls[0] as unknown as [WorkflowDocument])[0]
    expect(next.nodes.find(node => node.id !== source.id)).toMatchObject({ type: 'image_generation', data: { functionMode: 'image_editor' } })
    expect(next.edges[0]).toMatchObject({ sourceHandle: 'image', targetHandle: 'referenceImages', binding: { mode: 'imported', sourceNodeId: source.id, snapshotId: 'snapshot-A', outputId: 'output-A' } })
  })
  it('creates an image editor from a library asset with fixed asset identity and no provider', () => {
    const initial = createCanvasPrimaryWorkflow('library-image-editor', '2026-10-09T00:00:00.000Z')
    const source = { id: 'library-image', type: 'image_asset' as const, position: { x: 0, y: 0 }, data: { label: 'Library image', namespace: 'hoodmagic' as const, name: 'Original', assetId: 'original-A', status: 'Active' as const, assetUrl: 'hoodmagic-asset://local/original-A' } }
    const workflow: WorkflowDocument = { ...initial, nodes: [source] }
    const commitDocument = vi.fn(() => true)
    const onError = vi.fn()
    let actions!: ReturnType<typeof useCanvasBranchActions>
    const Harness = () => {
      actions = useCanvasBranchActions({ commitDocument, historicalRunNodeIds: new Set(), historyRef: { current: createHistory(workflow) }, languageRef: { current: 'en' }, onError, persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } }, selectCanvasNodes: vi.fn(), selectedEdgeIdsRef: { current: new Set() }, setSelectedEdgeIds: vi.fn() })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.createEditBranch(source.id)
    expect(onError).not.toHaveBeenCalled()
    expect(commitDocument).toHaveBeenCalledOnce()
    const next = (commitDocument.mock.calls[0] as unknown as [WorkflowDocument])[0]
    expect(next.nodes.find(node => node.id !== source.id)).toMatchObject({ type: 'image_generation', data: { functionMode: 'image_editor' } })
    expect(next.edges[0]).toMatchObject({ sourceHandle: 'image', targetHandle: 'referenceImages', binding: { mode: 'asset', sourceNodeId: source.id, assetId: 'original-A' } })
  })
  it.each(['edit', 'extend'] as const)('keeps a fixed video library mirror for %s after upstream replacement', (operation) => {
    const initial = createCanvasPrimaryWorkflow('library-image-editor', '2026-10-09T00:00:00.000Z')
    const source = { id: 'library-image', type: 'video_asset' as const, position: { x: 0, y: 0 }, data: { label: 'Library image', namespace: 'hoodmagic' as const, name: 'Original', assetId: 'original-A', status: 'Active' as const, assetUrl: 'hoodmagic-asset://local/original-A' } }
    const workflow: WorkflowDocument = { ...initial, nodes: [source] }
    const commitDocument = vi.fn(() => true)
    const onError = vi.fn()
    let actions!: ReturnType<typeof useCanvasBranchActions>
    const Harness = () => {
      actions = useCanvasBranchActions({ commitDocument, historicalRunNodeIds: new Set(), historyRef: { current: createHistory(workflow) }, languageRef: { current: 'en' }, onError, persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } }, selectCanvasNodes: vi.fn(), selectedEdgeIdsRef: { current: new Set() }, setSelectedEdgeIds: vi.fn() })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.createEditBranch(source.id, undefined, operation)
    expect(onError).not.toHaveBeenCalled()
    expect(commitDocument).toHaveBeenCalledOnce()
    const next = (commitDocument.mock.calls[0] as unknown as [WorkflowDocument])[0]
    expect(next.nodes.find(node => node.id !== source.id)).toMatchObject({ type: 'video_generation', data: { functionMode: operation === 'edit' ? 'video_editor' : 'video_extender', primarySource: { kind: 'asset', assetId: source.data.assetId }, sourceAsset: source.data } })
  })
  it.each(['native', 'imported'] as const)('pins the selected %s image version when creating an editor branch', (origin) => {
    const initial = createCanvasPrimaryWorkflow('fixed-image-editor', '2026-10-09T00:00:00.000Z')
    const source = { id: 'image-source', type: 'image_generation' as const, position: { x: 0, y: 0 }, data: { label: 'Image', providerProfileId: 'fixture', modelConfigId: 'fixture-image', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 } }
    const workflow = { ...initial, nodes: [{ ...source, ...(origin === 'imported' ? { importedSelection: { mode: 'pinned', snapshotId: 'snapshot-A', outputId: 'output-A' } } : {}) }] } as WorkflowDocument
    const historyRef = { current: createHistory(workflow) }
    const commitDocument = vi.fn(() => true)
    const onError = vi.fn()
    let actions!: ReturnType<typeof useCanvasBranchActions>
    const Harness = () => {
      actions = useCanvasBranchActions({
        imageGenerationViews: new Map([[source.id, { selection: { availability: 'available', nodeId: source.id, runId: 'run-A', artifactId: 'image-A' }, artifacts: [{ id: 'image-A', runId: 'run-A', nodeId: source.id, workflowId: workflow.id, mediaKind: 'image', availability: 'available' }] } as unknown as import('../../../../../shared/video').ImageGenerationNodeViewDto]]),
        commitDocument, historicalRunNodeIds: new Set(), historyRef, languageRef: { current: 'en' }, onError,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } },
        selectCanvasNodes: vi.fn(), selectedEdgeIdsRef: { current: new Set() }, setSelectedEdgeIds: vi.fn(),
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    actions.createEditBranch(source.id)
    expect(onError).not.toHaveBeenCalled()
    expect(commitDocument).toHaveBeenCalledOnce()
    expect((commitDocument.mock.calls[0] as unknown as [WorkflowDocument])[0].edges[0]?.binding).toEqual(origin === 'native' ? { mode: 'pinned', sourceNodeId: source.id, runId: 'run-A', artifactId: 'image-A' } : { mode: 'imported', sourceNodeId: source.id, snapshotId: 'snapshot-A', outputId: 'output-A' })
  })
  it.each(([undefined, 'provider_generation', 'uploaded_asset'] as const).flatMap(origin => (['edit', 'extend'] as const).map(operation => ({origin, operation}))))('creates a fixed $operation branch with stable identity for $origin origin', ({origin, operation}) => {
    const initial = createCanvasPrimaryWorkflow('legacy-video-editor-branch', '2026-09-05T00:00:00.000Z')
    const source: WorkflowVideoGenerationNode = {
      id: 'legacy-video-1',
      type: 'video_generation',
      position: { x: 120, y: 180 },
      data: {
        label: 'Video',
        model: 'legacy-video-model',
        provider: 'volcengine',
        resolution: canvasVideoDefaults.resolution,
        ratio: canvasVideoDefaults.ratio,
        duration: canvasVideoDefaults.duration,
        generateAudio: canvasVideoDefaults.generateAudio,
        enableWebSearch: canvasVideoDefaults.enableWebSearch,
        watermark: false,
        returnLastFrame: false,
      },
    }
    const workflow: WorkflowDocument = { ...initial, nodes: [source] }
    const historyRef = { current: createHistory(workflow) }
    const commits: WorkflowDocument[] = []
    const commitDocument = vi.fn((next: WorkflowDocument, _operations: readonly CanvasOperation[]): boolean => {
      commits.push(next)
      historyRef.current = createHistory(next)
      return true
    })
    const onError = vi.fn()
    let createEditBranch: ((nodeId: string, requestedPosition?: CanvasPoint, operation?: 'edit' | 'extend') => void) | undefined
    const Harness = () => {
      ;({ createEditBranch } = useCanvasBranchActions({
        commitDocument,
        ...(origin ? {videoGenerationViews:new Map([[source.id,{selection:{availability:'available',artifactId:'artifact-1',runId:'run-1'}, artifacts:[{id:'artifact-1',runId:'run-1',nodeId:source.id,origin,metadata:{assetId:'uploaded-asset-1'}}]} as unknown as VideoGenerationNodeViewDto]])} : {}),
        historicalRunNodeIds: new Set(),
        historyRef,
        languageRef: { current: 'en' },
        onError,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } },
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
      }))
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!createEditBranch) throw new Error('Canvas branch actions were not initialized.')

    createEditBranch(source.id, { x: 520, y: 180 }, operation)

    expect(onError).not.toHaveBeenCalled()
    expect(commits).toHaveLength(1)
    const committed = commits[0]
    const editor = committed?.nodes.find((node) => node.type === 'video_generation' && node.id !== source.id)
    expect(editor).toMatchObject({
      type: 'video_generation',
      data: {
        functionMode: operation === 'extend' ? 'video_extender' : 'video_editor',
        generationMode: operation,
        modelConfigId: '',
      },
    })
    expect(editor?.data).not.toHaveProperty('model')
    if(origin) {
      expect(editor?.data).toHaveProperty('primarySourceNodeId',source.id)
      expect(editor?.data).toMatchObject({primarySource:origin==='uploaded_asset'?{kind:'asset',assetId:'uploaded-asset-1'}:{kind:'generation_artifact',artifactId:'artifact-1',runId:'run-1'}})
      expect(committed?.edges[0]?.binding).toMatchObject({mode:'pinned',artifactId:'artifact-1',runId:'run-1'})
    }
    expect(committed?.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeId: source.id,
        sourceHandle: 'video',
        targetNodeId: editor?.id,
        targetHandle: 'referenceVideos',
      }),
    )
  })
})
