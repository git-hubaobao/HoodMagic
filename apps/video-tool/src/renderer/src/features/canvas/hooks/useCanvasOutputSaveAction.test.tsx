import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { VideoToolApi } from '../../../../../shared/video'
import { useCanvasOutputSaveAction } from './useCanvasOutputSaveAction'

describe('useCanvasOutputSaveAction', () => {
  it.each(['local', 'portrait'] as const)('saves a restored image to %s when Canvas history has not loaded the node', async target => {
    const artifact = {
      availability: 'available',
      contentIdentity: 'image-content-1',
      id: 'artifact-1',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' },
      mediaKind: 'image',
      metadata: { mimeType: 'image/png' },
      nodeId: 'image-1',
      runId: 'run-1',
      workflowId: 'workflow-1',
    } as const
    const api = {
      getImageGenerationNodeView: vi.fn(async () => ({ activeArtifact: artifact })),
      promoteGenerationArtifact: vi.fn(async () => ({ asset: { id: 'asset-1' } })),
      classifyWorkbenchAsset: vi.fn(async () => ({})),
    } as unknown as VideoToolApi
    const onRefreshAssets = vi.fn(async () => undefined)
    const onToast = vi.fn()
    let saveOutput: ((nodeId: string, targetLibrary: 'local' | 'portrait') => Promise<void>) | undefined
    const Harness = () => {
      saveOutput = useCanvasOutputSaveAction({
        api,
        audioGenerationViews: new Map(),
        groupsRef: { current: [] },
        historyRef: {
          current: {
            present: {
              nodes: [],
            },
          },
        } as never,
        imageGenerationViews: new Map(),
        initialWorkflowId: 'workflow-1',
        languageRef: { current: 'en' },
        onError: vi.fn(),
        onRefreshAssets,
        onToast,
        runsByNodeId: new Map(),
        setSavingOutputNodeIds: vi.fn(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    if (!saveOutput) throw new Error('Canvas output save action was not initialized.')
    await saveOutput('image-1', target)

    expect(api.getImageGenerationNodeView).toHaveBeenCalledWith({ workflowId: 'workflow-1', nodeId: 'image-1' })
    expect(api.promoteGenerationArtifact).toHaveBeenCalledWith({
      artifactId: 'artifact-1',
      contentIdentity: 'image-content-1',
      mediaKind: 'image',
      name: 'Image.png',
      nodeId: 'image-1',
      runId: 'run-1',
      targetLibrary: 'local',
      workflowId: 'workflow-1',
    })
    if (target === 'portrait') expect(api.classifyWorkbenchAsset).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'asset-1', category: 'portrait' }))
    else expect(api.classifyWorkbenchAsset).not.toHaveBeenCalled()
    expect(onRefreshAssets).toHaveBeenCalledOnce()
    expect(onToast).toHaveBeenCalledOnce()
  })

  it('uses a custom Canvas node name unchanged when its runtime image view has not arrived', async () => {
    const artifact = {
      availability: 'available',
      contentIdentity: 'image-content-2',
      id: 'artifact-2',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-2' },
      mediaKind: 'image',
      metadata: { mimeType: 'image/png' },
      nodeId: 'image-2',
      runId: 'run-2',
      workflowId: 'workflow-2',
    } as const
    const api = {
      getImageGenerationNodeView: vi.fn(async () => ({ activeArtifact: artifact })),
      promoteGenerationArtifact: vi.fn(async () => ({ asset: { id: 'asset-2' } })),
    } as unknown as VideoToolApi
    const onRefreshAssets = vi.fn(async () => undefined)
    let saveOutput: ((nodeId: string, targetLibrary: 'local') => Promise<void>) | undefined
    const Harness = () => {
      saveOutput = useCanvasOutputSaveAction({
        api,
        audioGenerationViews: new Map(),
        groupsRef: { current: [] },
        historyRef: {
          current: {
            present: { nodes: [{ id: 'image-2', type: 'image_generation', data: { label: 'Poster exploration' } }] },
          },
        } as never,
        imageGenerationViews: new Map(),
        initialWorkflowId: 'workflow-2',
        languageRef: { current: 'zh' },
        onError: vi.fn(),
        onRefreshAssets,
        onToast: vi.fn(),
        runsByNodeId: new Map(),
        setSavingOutputNodeIds: vi.fn(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    if (!saveOutput) throw new Error('Canvas output save action was not initialized.')
    await saveOutput('image-2', 'local')

    expect(api.getImageGenerationNodeView).toHaveBeenCalledWith({ workflowId: 'workflow-2', nodeId: 'image-2' })
    expect(api.promoteGenerationArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: 'artifact-2',
        contentIdentity: 'image-content-2',
        nodeId: 'image-2',
        name: 'Poster exploration.png',
        runId: 'run-2',
        workflowId: 'workflow-2',
      }),
    )
    expect(onRefreshAssets).toHaveBeenCalledOnce()
  })

  it('uses the active language projection for a default Canvas node output', async () => {
    const artifact = {
      availability: 'available',
      contentIdentity: 'image-content-3',
      id: 'artifact-3',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-3' },
      mediaKind: 'image',
      metadata: { mimeType: 'image/png' },
      nodeId: 'image-3',
      runId: 'run-3',
      workflowId: 'workflow-3',
    } as const
    const api = {
      getImageGenerationNodeView: vi.fn(async () => ({ activeArtifact: artifact })),
      promoteGenerationArtifact: vi.fn(async () => ({ asset: { id: 'asset-3' } })),
    } as unknown as VideoToolApi
    let saveOutput: ((nodeId: string, targetLibrary: 'local') => Promise<void>) | undefined
    const Harness = () => {
      saveOutput = useCanvasOutputSaveAction({
        api,
        audioGenerationViews: new Map(),
        groupsRef: { current: [] },
        historyRef: {
          current: {
            present: {
              nodes: [
                {
                  id: 'image-3',
                  type: 'image_generation',
                  data: { label: 'Image', labelMode: 'default' },
                },
              ],
            },
          },
        } as never,
        imageGenerationViews: new Map(),
        initialWorkflowId: 'workflow-3',
        languageRef: { current: 'zh' },
        onError: vi.fn(),
        onRefreshAssets: vi.fn(async () => undefined),
        onToast: vi.fn(),
        runsByNodeId: new Map(),
        setSavingOutputNodeIds: vi.fn(),
      })
      return createElement('output')
    }
    renderToStaticMarkup(createElement(Harness))

    if (!saveOutput) throw new Error('Canvas output save action was not initialized.')
    await saveOutput('image-3', 'local')

    expect(api.promoteGenerationArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '\u56fe\u7247\u8282\u70b9.png',
        nodeId: 'image-3',
      }),
    )
  })
})
