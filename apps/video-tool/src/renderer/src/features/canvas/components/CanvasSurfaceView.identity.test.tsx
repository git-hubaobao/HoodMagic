import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createHistory } from '../../../workflow/history'
import { CanvasSurfaceView } from './CanvasSurfaceView'

const observed = vi.hoisted(() => ({ template: [] as Record<string, unknown>[], transfer: [] as Record<string, unknown>[], export: [] as Record<string, unknown>[], assistantSlot: [] as ReactNode[] }))
vi.mock('../../templates/CanvasTemplateSaveButton', () => ({ CanvasTemplateSaveButton: (props: Record<string, unknown>) => { observed.template.push(props); return null } }))
vi.mock('../../projects/ProjectTransferManager', () => ({ ProjectTransferManager: (props: Record<string, unknown>) => { observed.transfer.push(props); return props.exportAction } }))
vi.mock('../../projects/CanvasProjectExportButton', () => ({ CanvasProjectExportButton: (props: Record<string, unknown>) => { observed.export.push(props); return null } }))
vi.mock('../../../components/workflow/CanvasOverlays', () => ({
  CanvasToolbar: ({ projectActions, assistantAction }: { projectActions: ReactNode; assistantAction: ReactNode }) => { observed.assistantSlot.push(assistantAction); return projectActions },
  CanvasFlowStage: ({ children }: { children: ReactNode }) => children,
  CanvasStageOverlays: () => null,
}))
vi.mock('../../../components/workflow/WorkflowNodeComponents', () => ({ CanvasWorkflowNodeActionsProvider: ({ children }: { children: ReactNode }) => children, createAudioWorkflowNodeActions: () => ({}) }))
vi.mock('../../../components/PopoverBoundaryContext', () => ({ PopoverBoundaryProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../canvasMediaWindow/CanvasMediaWindowEntryContext', () => ({ CanvasMediaWindowEntryProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../templates/CanvasTemplateTextContext', () => ({ CanvasTemplateTextProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../projects/ImportedCanvasResultsContext', () => ({ ImportedCanvasResultsProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('./CanvasVideoEditorHost', () => ({ CanvasVideoEditorHost: ({ children }: { children: ReactNode }) => children }))
vi.mock('./CanvasNodePickingLayer', () => ({ CanvasNodePickingLayer: () => null }))
vi.mock('./CanvasSurfaceInspector', () => ({ CanvasSurfaceInspector: () => null }))
vi.mock('./CanvasImageProfileErrorBanner', () => ({ CanvasImageProfileErrorBanner: () => null }))
vi.mock('./CanvasArchiveNotice', () => ({ CanvasArchiveNotice: () => null }))
vi.mock('./CanvasSurfaceConflictBanner', () => ({ CanvasSurfaceConflictBanner: () => null }))
vi.mock('../hooks/useCanvasGroupNameActions', () => ({ useCanvasGroupNameActions: () => ({}) }))
vi.mock('../hooks/canvasSurfaceViewActions', () => ({ useCanvasTextDocumentAction: () => undefined, useCanvasVideoNodeCardActions: () => ({}) }))
vi.mock('../hooks/useCanvasVideoPromptMaterialLibrary', () => ({ useCanvasAudioPromptMaterialLibrary: () => undefined, useCanvasAuthoritativeWorkflowAdoption: () => undefined, useCanvasVideoPromptMaterialLibrary: () => undefined }))

describe('Canvas surface project action ownership', () => {
  it.each(['original-owner', 'distinct-native-task'])('routes template, transfer and export through task %s while preserving the graph owner', taskId => {
    observed.template.length = 0; observed.transfer.length = 0; observed.export.length = 0; observed.assistantSlot.length = 0
    const workflow = createPrimaryWorkflow('original-owner'), original = structuredClone(workflow)
    const history = createHistory(workflow), flushWorkflow = vi.fn(async () => workflow)
    const controller = {
      assetActions: {}, documentView: {}, graphActions: {},
      foundation: { history, historyRef: { current: history }, language: 'en', canvasElementRef: { current: null },
        overlay: {}, panels: {}, panelWidthsState: {}, persistence: { status: 'idle' }, runtime: {}, selection: {}, persistenceActions: {},
        uploadingAssetNodeIds: new Set(), detachingAssetNodeIds: new Set() },
      presentation: { flowStageProps: {} }, runActions: { audioGenerationActions: {}, nodeActions: {} },
      runtimeModel: { derived: {}, workflow, flushCanvasWorkflow: flushWorkflow },
    } as unknown as Parameters<typeof CanvasSurfaceView>[0]['controller']
    const assistantSlot = createElement('button', { type: 'button' }, 'Creative assistant')
    const props = { api: {}, assets: [], itemId: taskId, onError: vi.fn(), assistantAction: assistantSlot } as unknown as Parameters<typeof CanvasSurfaceView>[0]['props']
    renderToStaticMarkup(createElement(ReactFlowProvider, { children: createElement(CanvasSurfaceView, { controller, props }) }))
    expect(observed.template).toHaveLength(1)
    expect(observed.template[0]).toMatchObject({ workspaceItemId: taskId, graphRevision: workflow.revision, flushWorkflow })
    expect(observed.transfer).toHaveLength(1)
    expect(observed.transfer[0]?.currentCanvas).toMatchObject({ workspaceItemId: taskId, workflowId: workflow.id, flushWorkflow })
    expect(observed.export).toHaveLength(1)
    expect(observed.export[0]).toMatchObject({ workspaceItemId: taskId, flushWorkflow })
    expect(workflow).toEqual(original)
    expect(observed.assistantSlot).toEqual([assistantSlot])
  })
})
