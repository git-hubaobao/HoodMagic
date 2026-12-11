import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import type { CanvasSurfaceProps } from '../features/canvas/canvasSurfaceTypes'
import type { VideoToolApi } from '../../../shared/video'

const harness = vi.hoisted(() => ({
  workflow: undefined as WorkflowDocument | undefined,
  surface: vi.fn(),
}))

vi.mock('@xyflow/react', () => ({ ReactFlowProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../features/canvas/hooks/useCanvasWorkflowQuery', () => ({
  useCanvasWorkflowQuery: () => ({ workflow: harness.workflow, queryClient: {}, retry: vi.fn() }),
}))
vi.mock('../features/canvas/components/CanvasSurface', () => ({
  CanvasSurface: (props: CanvasSurfaceProps) => {
    harness.surface(props)
    return createElement('section', { 'data-workflow': props.initialWorkflow.id }, props.initialWorkflow.name)
  },
}))

import { CanvasWorkbench } from './CanvasWorkbench'

describe('CanvasWorkbench current document', () => {
  it.each(['zh', 'en'] as const)('opens the saved document directly without recovery selection in %s', (language) => {
    harness.surface.mockClear()
    const saved = { ...createPrimaryWorkflow(`saved-${language}`), name: 'Current saved Canvas' }
    harness.workflow = saved
    const listCanvasRecovery = vi.fn(async () => { throw new Error('Recovery storage unavailable') })
    const prepareCanvasRecoveryRestore = vi.fn()
    const discardCanvasRecovery = vi.fn()
    const api = { listCanvasRecovery, prepareCanvasRecoveryRestore, discardCanvasRecovery } as unknown as VideoToolApi
    const markup = renderToStaticMarkup(createElement(CanvasWorkbench, {
      api, itemId: saved.projectId, assets: [],
      settings: { ...createDefaultLegacyVideoToolSettings(), interfaceLanguage: language },
      providerRuntimeCatalog: { schemaVersion: 1, models: [], retiredModels: [], defaults: {} },
      onRefreshAssets: async () => {}, onDownloadTask: async () => {}, onToast: vi.fn(), onError: vi.fn(),
    }))

    expect(markup).toContain('Current saved Canvas')
    expect(harness.surface.mock.calls.at(-1)?.[0].initialWorkflow).toBe(saved)
    expect(harness.surface.mock.calls.at(-1)?.[0]).not.toHaveProperty('restoredRecovery')
    expect(harness.surface.mock.calls.at(-1)?.[0]).not.toHaveProperty('recoveryToolbar')
    expect(markup).not.toContain('canvas-recovery')
    expect(listCanvasRecovery).not.toHaveBeenCalled()
    expect(prepareCanvasRecoveryRestore).not.toHaveBeenCalled()
    expect(discardCanvasRecovery).not.toHaveBeenCalled()
  })
})
