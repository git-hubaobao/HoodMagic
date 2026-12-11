import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreativeSnapshot } from '../../../shared/creative/contracts'
import type { WorkspaceSidebarProps } from '../components/workspace/WorkspaceSidebarContracts'
import { AppWorkspace } from './AppWorkspace'
import { requestCreativeNativeTargetReveal } from '../features/creative/CreativeNativeTargetReveal'

const observed = vi.hoisted(() => ({ canvas: undefined as Record<string, unknown> | undefined, assistant: undefined as Record<string, unknown> | undefined, panel: undefined as Record<string, unknown> | undefined, snapshot: undefined as CreativeSnapshot | undefined, refresh: vi.fn(async () => {}), selectMode: vi.fn() }))
vi.mock('../components/workspace/useWorkbenchProjectSnapshot', () => ({ useWorkbenchProjectSnapshot: () => ({ snapshot: observed.snapshot, state: 'ready', refresh: observed.refresh }) }))
vi.mock('../components/workspace/WorkbenchTaskPanel', () => ({ WorkbenchTaskPanel: (props: Record<string, unknown>) => { observed.panel = props; return null } }))
vi.mock('./AppViewSurfaces', () => ({ CanvasWorkbench: (props: Record<string, unknown>) => { observed.canvas = props; return createElement('div', { className: 'canvas-toolbar-fixture' }, createElement('button', { type: 'button' }, 'Engineering'), props.assistantAction as ReactNode) }, GenerateView: (props: { initialGenerationMode: string }) => createElement('div', { 'data-composer-mode': props.initialGenerationMode }), AssetLibraryView: () => null }))
vi.mock('../features/creative/CreativeAssistantWorkspace', () => ({ CreativeAssistantWorkspace: (props: Record<string, unknown>) => { observed.assistant = props; return null } }))
vi.mock('../features/creative/CreativeNativeTargetReveal', () => ({ requestCreativeNativeTargetReveal: vi.fn() }))
vi.mock('../features/creative/ImportedChatHistory', () => ({ ImportedChatHistory: () => null }))
vi.mock('../features/animation/AnimationWorkspace', () => ({ AnimationWorkspace: () => null }))
vi.mock('../features/animation/AnimationAdoptionDialog', () => ({ AnimationAdoptionDialog: () => null }))
vi.mock('../features/chatText/ChatTextWorkspace', () => ({ ChatTextWorkspace: () => createElement('div', null, 'Chat text') }))
vi.mock('../features/director/DirectorSourceActions', () => ({ DirectorNavigationProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../features/director/DirectorWorkspace', () => ({ DirectorWorkspace: () => null }))
vi.mock('../features/storyboard/StoryboardWorkspace', () => ({ StoryboardWorkspace: () => null }))
vi.mock('../features/templates/WorkbenchTemplatesView', () => ({ WorkbenchTemplatesView: () => null }))
vi.mock('./AppRuntimeDomain', () => ({ CanvasCommandDeliveryProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('./ChatVideoAnnotationSaveNotice', () => ({ ChatVideoAnnotationSaveNotice: () => null }))
vi.mock('./useChatDraftPersistence', () => ({ useChatDraftPersistence: () => vi.fn() }))

function fixture(kind: 'chat' | 'canvas') {
  const item = { id: 'native-visible-task', kind, title: 'Canvas created from the assistant', workflowOwnerId: 'different-graph-owner', taskIds: [], sortOrder: 0, generationMode: 'text' }
  const creative = vi.fn(async () => ({}))
  const providerRuntimeCatalog = Object.freeze({ providers: [], installations: [], models: [] })
  const runtime = {
    providerRuntimeCatalog,
    api: { creative, setChatGenerationMode: observed.selectMode }, view: 'workspace', renderedView: 'workspace', settings: createDefaultLegacyVideoToolSettings(), activeItem: item,
    workspaceCopy: {},
    chatResultCanvasTransfer: { open: vi.fn() },
    t: {}, language: 'en', loading: false, session: { workspaceItems: [item] }, newTaskDialogTriggerRef: { current: null },
    showError: vi.fn(), workspaceNotifications: { showError: vi.fn() }, loadAssets: vi.fn(), setView: vi.fn(),
  }
  const actions = { selectWorkspaceItem: vi.fn(), selectNavigationView: vi.fn() }
  const taskPanel = { preferences: { width: 260 }, id: 'tasks', narrow: false, visible: true, selectionComplete: vi.fn() }
  return { creative, runtime, actions, props: { runtime, actions, taskPanel } as unknown as Parameters<typeof AppWorkspace>[0] }
}

describe('AppWorkspace sidebar project ownership', () => {
  beforeEach(() => {
    observed.canvas = undefined; observed.assistant = undefined; observed.panel = undefined; observed.refresh.mockClear(); observed.selectMode.mockClear(); vi.mocked(requestCreativeNativeTargetReveal).mockReset()
    observed.snapshot = { projects: [{ id: 'parent', kind: 'project', revision: 2, createdAt: 'now', updatedAt: 'now', value: { title: 'Assistant project', lifecycle: 'active', creationMode: 'canvas', brief: '' } }], tasks: [{ id: 'membership', kind: 'task', projectId: 'parent', revision: 9, createdAt: 'now', updatedAt: 'now', value: { workspaceItemId: 'native-visible-task', taskKind: 'canvas', sortOrder: 0, operationId: 'created-in-session', phase: 'committed' } }], sessions: [], documents: [], work: [], links: [], events: [], lastSequence: 1 }
  })
  it('wires the unfiltered session to the sidebar only and moves the targeted task, not the active one', async () => {
    const f = fixture('canvas'), markup = renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(markup).not.toContain('workbench-context-toolbar')
    expect(markup).not.toContain('workbench-project-menu')
    expect(markup).toContain('Creative assistant')
    const panel = observed.panel as WorkspaceSidebarProps | undefined
    expect(panel?.session).toBe(f.runtime.session)
    expect(panel?.projectContext?.snapshot).toBe(observed.snapshot)
    expect(f.creative).not.toHaveBeenCalled()
    await panel?.projectContext?.onMove('other-row', 9, 'parent')
    expect(f.creative).toHaveBeenCalledExactlyOnceWith({ type: 'moveTask', operationId: expect.any(String), workspaceItemId: 'other-row', expectedRevision: 9, projectId: 'parent' })
    expect(observed.refresh).toHaveBeenCalledOnce()
    expect(f.runtime.activeItem.workflowOwnerId).toBe('different-graph-owner')
    panel?.projectContext?.onOpenProject('parent')
    expect(f.actions.selectNavigationView).toHaveBeenCalledWith('assistant')
  })
  it('passes the current catalog by identity to Canvas alongside the assistant action', () => {
    const f = fixture('canvas')
    renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(observed.canvas?.providerRuntimeCatalog).toBe(f.runtime.providerRuntimeCatalog)
    expect(observed.canvas).not.toHaveProperty('mediaCatalog')
    expect(observed.canvas?.assistantAction).toBeDefined()
    expect(f.creative).not.toHaveBeenCalled()
  })
  it('opens a legacy text-mode task in the media composer without a top mode selector', () => {
    const f = fixture('chat'), markup = renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(markup).not.toContain('workbench-context-toolbar')
    expect(markup).toContain('data-composer-mode="video"')
    expect(markup).not.toContain('Chat text')
    expect(observed.selectMode).not.toHaveBeenCalled()
    expect(markup).not.toContain('workbench-project-menu')
    expect(markup).not.toContain('Assistant project /')
    expect(observed.canvas).toBeUndefined()
    expect(f.creative).not.toHaveBeenCalled()
  })
  it('does not render an editor toolbar when there is no active item', () => {
    const f = fixture('chat')
    const runtime = { ...f.props.runtime, activeItem: undefined } as typeof f.props.runtime
    const markup = renderToStaticMarkup(createElement(AppWorkspace, { ...f.props, runtime }))
    expect(markup).not.toContain('workbench-context-toolbar')
    expect(observed.panel).toBeDefined()
  })
  it('resolves a newly created result task from the acknowledged Main session after navigation', async () => {
    const f = fixture('chat'), created = { ...f.runtime.activeItem, id: 'created-after-render' }
    const getSessionState = vi.fn(async () => ({ workspaceItems: [f.runtime.activeItem, created] }))
    Object.assign(f.runtime.api, { getSessionState })
    f.runtime.renderedView = 'assistant'
    f.creative.mockResolvedValue({ result: { kind: 'task', id: created.id, media: 'text', targetId: 'exact-created-message' } })
    f.actions.selectWorkspaceItem.mockResolvedValue(true)
    vi.mocked(requestCreativeNativeTargetReveal).mockReturnValue('text')
    renderToStaticMarkup(createElement(AppWorkspace, f.props))
    const open = observed.assistant?.onOpenObject as (kind: string, id: string, projectId: string) => void
    open('task', created.id, 'parent')
    await vi.waitFor(() => expect(requestCreativeNativeTargetReveal).toHaveBeenCalledWith(
      { kind: 'task', id: created.id, media: 'text', targetId: 'exact-created-message' }, 'chat',
    ))
    expect(getSessionState).toHaveBeenCalledOnce()
    expect(f.actions.selectWorkspaceItem).toHaveBeenCalledWith(created.id)
    expect(f.runtime.session.workspaceItems).not.toContainEqual(created)
    expect(f.runtime.showError).not.toHaveBeenCalled()
    expect(observed.selectMode).not.toHaveBeenCalled()
    expect(f.runtime.setView).toHaveBeenCalledWith('workspace')
  })
})
