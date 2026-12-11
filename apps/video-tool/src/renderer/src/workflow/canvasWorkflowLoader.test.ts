import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../shared/video'
import type { CanvasQueryOutcome } from '../features/canvas/application/CanvasQueryClient'
import { loadCanvasWorkflow } from './canvasWorkflowLoader'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const catalog = (modelId = 'video-default'): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: modelId,
      mediaKind: 'video',
      display: { groupLabel: 'Default provider', modelLabel: 'Default video' },
      capabilities: {
        supportedResolutions: ['720p'],
        supportedRatios: ['16:9'],
        durationMin: 4,
        durationMax: 8,
        allowSmartDuration: false,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: false,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { video: modelId },
})

type LoaderApi = Pick<VideoToolApi, 'getWorkflowForCanvasItem' | 'saveWorkflow'>

const workflowQuery = (read: (itemId: string) => Promise<WorkflowDocument>) => ({
  getWorkflow: async (itemId: string): Promise<CanvasQueryOutcome<WorkflowDocument>> => ({
    status: 'ready',
    value: await read(itemId),
  }),
})

describe('canvas workflow loader', () => {
  it.each(['item', 'catalog'])(
    'does not save an obsolete capability resolution after a deferred %s switch',
    async () => {
      const loaded = deferred<WorkflowDocument>()
      let generation = 1
      const api: LoaderApi = {
        getWorkflowForCanvasItem: vi.fn(() => loaded.promise),
        saveWorkflow: vi.fn(),
      }
      const loading = loadCanvasWorkflow({
        api: { saveWorkflow: api.saveWorkflow },
        itemId: 'canvas-old',
        providerRuntimeCatalog: catalog('video-old'),
        isCurrent: () => generation === 1,
        queryClient: workflowQuery(api.getWorkflowForCanvasItem),
      })

      generation = 2
      loaded.resolve(createPrimaryWorkflow('canvas-old', '2026-07-28T00:00:00.000Z'))

      await expect(loading).resolves.toBeUndefined()
      expect(api.saveWorkflow).not.toHaveBeenCalled()
    },
  )

  it('returns the Main-provided workflow without guessing a default model or saving from Renderer', async () => {
    const initial = createPrimaryWorkflow('canvas-main-migration', '2026-07-28T00:00:00.000Z')
    const legacy: WorkflowDocument = {
      ...initial,
      nodes: initial.nodes.map((node) =>
        node.type === 'video_generation'
          ? ({
              ...node,
              data: {
                ...node.data,
                provider: 'volcengine',
                model: 'legacy-video-model',
              },
            } satisfies WorkflowVideoGenerationNode)
          : node,
      ),
    }
    const getWorkflowForCanvasItem = vi.fn().mockResolvedValue(legacy)
    const saveWorkflow = vi.fn()
    const api = { getWorkflowForCanvasItem, saveWorkflow } as unknown as LoaderApi

    const loaded = await loadCanvasWorkflow({
      api: { saveWorkflow: api.saveWorkflow },
      itemId: 'canvas-cas',
      providerRuntimeCatalog: catalog(),
      isCurrent: () => true,
      queryClient: workflowQuery(api.getWorkflowForCanvasItem),
    })

    expect(getWorkflowForCanvasItem).toHaveBeenCalledOnce()
    expect(saveWorkflow).not.toHaveBeenCalled()
    expect(loaded).toBe(legacy)
    expect(loaded?.nodes.find((node) => node.type === 'video_generation')?.data).not.toHaveProperty('modelConfigId')
  })
})
