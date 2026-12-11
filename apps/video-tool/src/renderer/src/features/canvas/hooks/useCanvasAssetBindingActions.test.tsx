import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createHistory } from '../../../workflow/history'
import { useCanvasAssetBindingActions } from './useCanvasAssetBindingActions'

describe('useCanvasAssetBindingActions', () => {
  it('submits one identity-only detach request, avoids duplicate pending calls, and leaves the local workflow unchanged', async () => {
    const seed = createPrimaryWorkflow('asset-detach', '2026-09-01T00:00:00.000Z')
    const workflow = {
      ...seed,
      revision: 7,
      nodes: [
        {
          id: 'image-7',
          type: 'image_generation',
          position: { x: 20, y: 30 },
          data: {
            label: 'Image 7',
            prompt: 'one icon',
            providerProfileId: 'provider',
            modelConfigId: 'model',
            sourceAsset: { assetId: 'asset-image-7', assetType: 'Image' },
          },
        },
      ],
      edges: [],
    } as unknown as WorkflowDocument
    const historyRef = { current: createHistory(workflow) }
    const initialPresent = historyRef.current.present
    let resolveDetach: ((value: unknown) => void) | undefined
    const detachCanvasAsset = vi.fn<(request: unknown) => Promise<unknown>>(
      () =>
        new Promise((resolve) => {
          resolveDetach = resolve
        }),
    )
    const onError = vi.fn()
    const onToast = vi.fn()
    const selectCanvasNodes = vi.fn()
    const scheduleCanvasNodeFocus = vi.fn()
    const setDetachingAssetNodeIds = vi.fn()
    let detachAsset: ((nodeId: string) => Promise<boolean>) | undefined
    const Harness = () => {
      const binding = useCanvasAssetBindingActions({
        api: { bindAndAdoptCanvasAsset: vi.fn(), detachCanvasAsset } as never,
        assetBindingTargetRef: { current: undefined },
        assetsRef: { current: [] },
        historyRef,
        labels: {
          assetBound: 'Asset bound',
          assetDetached: 'Current asset removed',
          assetTypeMismatch: 'Wrong type',
        },
        languageRef: { current: 'en' },
        onError,
        onToast,
        selectCanvasNodes,
        setAssetBindingTarget: vi.fn(),
        setAssetDrawerVisibility: vi.fn(),
        setAssetFilter: vi.fn(),
        setAssetSearch: vi.fn(),
        scheduleCanvasNodeFocus,
        setDetachingAssetNodeIds,
      })
      detachAsset = (binding as unknown as { detachAsset: (nodeId: string) => Promise<boolean> }).detachAsset
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!detachAsset) throw new Error('Asset detach action was not initialized.')

    const first = detachAsset('image-7')
    const markDetaching = setDetachingAssetNodeIds.mock.calls[0]?.[0]
    expect(typeof markDetaching).toBe('function')
    expect((markDetaching as (nodeIds: Set<string>) => Set<string>)(new Set())).toEqual(new Set(['image-7']))
    await expect(detachAsset('image-7')).resolves.toBe(false)
    expect(detachCanvasAsset).toHaveBeenCalledTimes(1)
    expect(detachCanvasAsset).toHaveBeenCalledWith({
      commandId: expect.any(String),
      workflowId: workflow.id,
      nodeId: 'image-7',
      expectedWorkflowRevision: 7,
      expectedAssetId: 'asset-image-7',
    })
    expect(
      Object.keys((detachCanvasAsset.mock.calls[0]?.[0] as Record<string, unknown> | undefined) ?? {}).sort(),
    ).toEqual(['commandId', 'expectedAssetId', 'expectedWorkflowRevision', 'nodeId', 'workflowId'])

    resolveDetach?.({
      ok: true,
      workflowId: workflow.id,
      workflowRevision: 8,
      nodeId: 'image-7',
      assetId: 'asset-image-7',
    })
    await expect(first).resolves.toBe(true)
    const clearDetaching = setDetachingAssetNodeIds.mock.calls[1]?.[0]
    expect(typeof clearDetaching).toBe('function')
    expect((clearDetaching as (nodeIds: Set<string>) => Set<string>)(new Set(['image-7']))).toEqual(new Set())

    expect(historyRef.current.present).toBe(initialPresent)
    expect(selectCanvasNodes).toHaveBeenCalledWith(['image-7'], 'image-7')
    expect(scheduleCanvasNodeFocus).toHaveBeenCalledWith('image-7')
    expect(onToast).toHaveBeenCalledWith('Current asset removed')
    expect(onError).not.toHaveBeenCalled()
  })

  it('retains the projected workflow and surfaces stable detach failures', async () => {
    const seed = createPrimaryWorkflow('asset-detach-failure', '2026-09-01T00:00:00.000Z')
    const workflow = {
      ...seed,
      revision: 7,
      nodes: [
        {
          id: 'video-7',
          type: 'video_generation',
          position: { x: 20, y: 30 },
          data: {
            label: 'Video 7',
            prompt: 'one icon',
            sourceAsset: { assetId: 'asset-video-7', assetType: 'Video' },
          },
        },
      ],
      edges: [],
    } as unknown as WorkflowDocument
    const historyRef = { current: createHistory(workflow) }
    const initialPresent = historyRef.current.present
    const detachCanvasAsset = vi.fn(async () => ({ ok: false as const, code: 'asset_binding_conflict' }))
    const onError = vi.fn()
    const onToast = vi.fn()
    let detachAsset: ((nodeId: string) => Promise<boolean>) | undefined
    const Harness = () => {
      const binding = useCanvasAssetBindingActions({
        api: { bindAndAdoptCanvasAsset: vi.fn(), detachCanvasAsset } as never,
        assetBindingTargetRef: { current: undefined },
        assetsRef: { current: [] },
        historyRef,
        labels: {
          assetBound: 'Asset bound',
          assetDetached: 'Current asset removed',
          assetTypeMismatch: 'Wrong type',
        },
        languageRef: { current: 'zh' },
        onError,
        onToast,
        selectCanvasNodes: vi.fn(),
        setAssetBindingTarget: vi.fn(),
        setAssetDrawerVisibility: vi.fn(),
        setAssetFilter: vi.fn(),
        setAssetSearch: vi.fn(),
        scheduleCanvasNodeFocus: vi.fn(),
        setDetachingAssetNodeIds: vi.fn(),
      })
      detachAsset = (binding as unknown as { detachAsset: (nodeId: string) => Promise<boolean> }).detachAsset
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!detachAsset) throw new Error('Asset detach action was not initialized.')

    await expect(detachAsset('video-7')).resolves.toBe(false)

    expect(historyRef.current.present).toBe(initialPresent)
    expect(onError).toHaveBeenCalledWith('节点素材已变更，请重新选择。')
    expect(onToast).not.toHaveBeenCalled()
  })

  it('submits one identity-only Main bind-and-adopt command without mutating the local workflow first', async () => {
    const seed = createPrimaryWorkflow('asset-adoption', '2026-08-11T00:00:00.000Z')
    const workflow = {
      ...seed,
      revision: 3,
      nodes: [
        {
          id: 'image-1',
          type: 'image_generation',
          position: { x: 20, y: 30 },
          data: { label: 'Image', prompt: 'one icon', providerProfileId: 'provider', modelConfigId: 'model' },
        },
      ],
      edges: [],
    } as unknown as WorkflowDocument
    const historyRef = { current: createHistory(workflow) }
    const asset = {
      id: 'asset-image-1',
      assetType: 'Image',
      assetUrl: 'hoodmagic-asset://asset-image-1',
      contentHash: 'a'.repeat(64),
      name: 'source.png',
      status: 'Active',
      sourceType: 'local_file',
    } as AssetItem
    const bindAndAdoptCanvasAsset = vi.fn(async (_request: unknown) => ({
      ok: true as const,
      workflowId: workflow.id,
      workflowRevision: 4,
      nodeId: 'image-1',
      assetId: asset.id,
    }))
    const assetBindingTargetRef = { current: { nodeId: 'image-1', mediaType: 'Image' as const } }
    const commitDocument = vi.fn((next: WorkflowDocument) => {
      historyRef.current = createHistory(next)
      return true
    })
    const onError = vi.fn()
    const onToast = vi.fn()
    const selectCanvasNodes = vi.fn()
    const setAssetBindingTarget = vi.fn()
    const setAssetDrawerVisibility = vi.fn()
    const scheduleCanvasNodeFocus = vi.fn()
    let bindAssetItem: ((nodeId: string, candidate: AssetItem) => Promise<boolean>) | undefined
    const Harness = () => {
      ;({ bindAssetItem } = useCanvasAssetBindingActions({
        api: { bindAndAdoptCanvasAsset },
        assetBindingTargetRef,
        assetsRef: { current: [asset] },
        historyRef,
        labels: { assetBound: 'Asset bound', assetDetached: 'Current asset removed', assetTypeMismatch: 'Wrong type' },
        languageRef: { current: 'en' },
        onError,
        onToast,
        selectCanvasNodes,
        setAssetBindingTarget,
        setAssetDrawerVisibility,
        setAssetFilter: vi.fn(),
        setAssetSearch: vi.fn(),
        scheduleCanvasNodeFocus,
      }))
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!bindAssetItem) throw new Error('Asset binding action was not initialized.')

    await expect(bindAssetItem('image-1', asset)).resolves.toBe(true)

    expect(commitDocument).not.toHaveBeenCalled()
    expect(bindAndAdoptCanvasAsset).toHaveBeenCalledWith({
      commandId: expect.any(String),
      workflowId: workflow.id,
      nodeId: 'image-1',
      expectedWorkflowRevision: 3,
      assetId: 'asset-image-1',
    })
    expect(bindAndAdoptCanvasAsset.mock.calls[0]?.[0]).not.toHaveProperty('assetUrl')
    expect(assetBindingTargetRef.current).toBeUndefined()
    expect(setAssetBindingTarget).toHaveBeenCalledWith(undefined)
    expect(setAssetDrawerVisibility).toHaveBeenCalledWith(false)
    expect(selectCanvasNodes).toHaveBeenCalledWith(['image-1'], 'image-1')
    expect(scheduleCanvasNodeFocus).toHaveBeenCalledWith('image-1')
    expect(onToast).toHaveBeenCalledWith('Asset bound', undefined, 'success')
    expect(onError).not.toHaveBeenCalled()
  })

  it('keeps the picker open and renders the stable Main failure code without parsing an Electron Error', async () => {
    const seed = createPrimaryWorkflow('asset-adoption-failure', '2026-08-11T00:00:00.000Z')
    const workflow = {
      ...seed,
      revision: 3,
      nodes: [
        {
          id: 'image-1',
          type: 'image_generation',
          position: { x: 20, y: 30 },
          data: { label: 'Image', prompt: 'one icon', providerProfileId: 'provider', modelConfigId: 'model' },
        },
      ],
      edges: [],
    } as unknown as WorkflowDocument
    const asset = {
      id: 'asset-image-1',
      assetType: 'Image',
      assetUrl: 'hoodmagic-asset://asset-image-1',
      name: 'source.png',
      status: 'Active',
      sourceType: 'local_file',
    } as AssetItem
    const historyRef = { current: createHistory(workflow) }
    const target = { nodeId: 'image-1', mediaType: 'Image' as const }
    const assetBindingTargetRef = { current: target }
    const bindAndAdoptCanvasAsset = vi.fn()
    const languageRef = { current: 'en' as 'en' | 'zh' }
    const onError = vi.fn()
    const onToast = vi.fn()
    const selectCanvasNodes = vi.fn()
    const setAssetBindingTarget = vi.fn()
    const setAssetDrawerVisibility = vi.fn()
    const scheduleCanvasNodeFocus = vi.fn()
    let bindAssetItem: ((nodeId: string, candidate: AssetItem) => Promise<boolean>) | undefined
    const Harness = () => {
      ;({ bindAssetItem } = useCanvasAssetBindingActions({
        api: { bindAndAdoptCanvasAsset },
        assetBindingTargetRef,
        assetsRef: { current: [asset] },
        historyRef,
        labels: { assetBound: 'Asset bound', assetDetached: 'Current asset removed', assetTypeMismatch: 'Wrong type' },
        languageRef,
        onError,
        onToast,
        selectCanvasNodes,
        setAssetBindingTarget,
        setAssetDrawerVisibility,
        setAssetFilter: vi.fn(),
        setAssetSearch: vi.fn(),
        scheduleCanvasNodeFocus,
      }))
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!bindAssetItem) throw new Error('Asset binding action was not initialized.')

    const messages = {
      asset_not_found: 'This asset is no longer available. Refresh the library and try again.',
      asset_type_mismatch: 'This node cannot use that asset type. Choose a compatible asset.',
      asset_content_unreadable: 'The asset content cannot be read. Import it again.',
      asset_identity_invalid: 'The asset identity could not be verified. Import it again.',
      asset_identity_unavailable: 'This asset cannot be verified. Import it again and retry.',
      asset_metadata_unavailable: 'The image dimensions cannot be read. Import this asset again.',
      workflow_revision_conflict: 'The canvas changed. Refresh it and choose the asset again.',
      node_not_found: 'This node no longer exists. Refresh the canvas and try again.',
      asset_binding_conflict: 'The node asset changed. Choose the asset again.',
    } as const
    for (const [code, message] of Object.entries(messages)) {
      bindAndAdoptCanvasAsset.mockResolvedValueOnce({ ok: false, code })
      await expect(bindAssetItem('image-1', asset)).resolves.toBe(false)
      expect(onError).toHaveBeenLastCalledWith(message)
    }
    languageRef.current = 'zh'
    bindAndAdoptCanvasAsset.mockResolvedValueOnce({ ok: false, code: 'asset_identity_unavailable' })
    await expect(bindAssetItem('image-1', asset)).resolves.toBe(false)
    expect(onError).toHaveBeenLastCalledWith('无法验证该素材，请重新导入素材库后重试。')

    expect(assetBindingTargetRef.current).toEqual(target)
    expect(setAssetBindingTarget).not.toHaveBeenCalled()
    expect(setAssetDrawerVisibility).not.toHaveBeenCalled()
    expect(selectCanvasNodes).not.toHaveBeenCalled()
    expect(scheduleCanvasNodeFocus).not.toHaveBeenCalled()
    expect(onToast).not.toHaveBeenCalled()
  })
})
