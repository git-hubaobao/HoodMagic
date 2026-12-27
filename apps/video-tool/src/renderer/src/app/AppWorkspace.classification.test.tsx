import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreativeSnapshot } from '../../../shared/creative/contracts'
import type { WorkspaceSidebarProps } from '../components/workspace/WorkspaceSidebarContracts'
import { AppWorkspace } from './AppWorkspace'
import { canvasAgentOwner } from '../features/canvasAgent/canvasAgentScope'
import { requestCreativeNativeTargetReveal } from '../features/creative/CreativeNativeTargetReveal'

const observed = vi.hoisted(() => ({ canvas: undefined as Record<string, unknown> | undefined, assistant: undefined as Record<string, unknown> | undefined, panel: undefined as Record<string, unknown> | undefined, snapshot: undefined as CreativeSnapshot | undefined, refresh: vi.fn(async () => {}), selectMode: vi.fn() }))
vi.mock('../components/workspace/useWorkbenchProjectSnapshot', () => ({ useWorkbenchProjectSnapshot: () => ({ snapshot: observed.snapshot, state: 'ready', refresh: observed.refresh }) }))
vi.mock('../components/workspace/WorkbenchTaskPanel', () => ({ WorkbenchTaskPanel: (props: Record<string, unknown>) => { observed.panel = props; return null } }))
vi.mock('./AppViewSurfaces', () => ({ CanvasWorkbench: (props: Record<string, unknown>) => { observed.canvas = props; return createElement('div', { className: 'canvas-toolbar-fixture' }, createElement('button', { type: 'button' }, 'Engineering'), props.assistantAction as ReactNode) }, AssetLibraryView: () => null }))
vi.mock('../features/creative/CreativeAssistantWorkspace', () => ({ CreativeAssistantWorkspace: (props: Record<string, unknown>) => { observed.assistant = props; return null } }))
vi.mock('../features/creative/CreativeNativeTargetReveal', () => ({ requestCreativeNativeTargetReveal: vi.fn() }))
vi.mock('../features/creative/ImportedChatHistory', () => ({ ImportedChatHistory: () => null }))
vi.mock('../features/animation/AnimationWorkspace', () => ({ AnimationWorkspace: () => null }))
vi.mock('../features/animation/AnimationAdoptionDialog', () => ({ AnimationAdoptionDialog: () => null }))
vi.mock('../features/director/DirectorSourceActions', () => ({ DirectorNavigationProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../features/director/DirectorWorkspace', () => ({ DirectorWorkspace: () => null }))
vi.mock('../features/storyboard/StoryboardWorkspace', () => ({ StoryboardWorkspace: () => null }))
vi.mock('../features/templates/WorkbenchTemplatesView', () => ({ WorkbenchTemplatesView: () => null }))
vi.mock('./AppRuntimeDomain', () => ({ CanvasCommandDeliveryProvider: ({ children }: { children: ReactNode }) => children }))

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
  it('wires the unfiltered session to the sidebar only without exposing project transfers', async () => {
    const f = fixture('canvas'), markup = renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(markup).not.toContain('workbench-context-toolbar')
    expect(markup).not.toContain('workbench-project-menu')
    expect(markup).toContain('Canvas agent')
    const panel = observed.panel as WorkspaceSidebarProps | undefined
    expect(panel?.session).toBe(f.runtime.session)
    expect(panel?.projectContext?.snapshot).toBe(observed.snapshot)
    expect(f.creative).not.toHaveBeenCalled()
    expect(panel?.projectContext).not.toHaveProperty('onMove')
    expect(observed.refresh).not.toHaveBeenCalled()
    expect(f.runtime.activeItem.workflowOwnerId).toBe('different-graph-owner')
    panel?.projectContext?.onOpenProject('parent')
    expect(f.actions.selectNavigationView).toHaveBeenCalledWith('assistant')
  })
  it('offers the agent on both standalone and project boards without creating a conversation before a click', () => {
    observed.snapshot = undefined
    const f = fixture('canvas')
    expect(renderToStaticMarkup(createElement(AppWorkspace, f.props))).toContain('creative-canvas-dock-toggle')
    Object.assign(f.runtime.api, { projectFileWindow: true })
    const markup = renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(markup).toMatch(/<button[^>]*class="creative-canvas-dock-toggle"[^>]*aria-expanded="false"[^>]*>.*Canvas agent/)
    expect(markup).not.toContain('disabled')
    expect(f.creative).not.toHaveBeenCalled()
  })
  it('only uses the committed board owner, never a sibling or archived session', () => {
    const snapshot = observed.snapshot!
    const task = snapshot.tasks[0]!
    const boardId = task.value.workspaceItemId
    const session = { ...task, kind: 'session' as const, id: 'owner', value: { title: 'One', workspaceId: 'W', role: 'primary' as const, messages: [], draft: '' } }
    const owned = { ...task, value: { ...task.value, sessionId: session.id } }
    const data = { ...snapshot, tasks: [owned], sessions: [{ ...session, id: 'sibling' }, session] }
    expect(canvasAgentOwner(data, boardId)?.session.id).toBe('owner')
    observed.snapshot = data
    expect(renderToStaticMarkup(createElement(AppWorkspace, fixture('canvas').props))).toContain('creative-canvas-dock-toggle')
    expect(canvasAgentOwner({ ...data, tasks: [task] }, boardId)).toBeUndefined()
    expect(canvasAgentOwner({ ...data, tasks: [owned, task] }, boardId)).toBeUndefined()
    expect(canvasAgentOwner({ ...data, sessions: [{ ...session, value: { ...session.value, lifecycle: 'archived' } }] }, boardId)).toBeUndefined()
  })
  it('passes the current catalog by identity alongside the assistant action', () => {
    const f = fixture('canvas')
    renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(observed.canvas?.providerRuntimeCatalog).toBe(f.runtime.providerRuntimeCatalog)
    expect(observed.canvas).not.toHaveProperty('mediaCatalog')
    expect(observed.canvas?.assistantAction).toBeTruthy()
    expect(f.creative).not.toHaveBeenCalled()
  })
  it('does not mount a composer for a historical task', () => {
    const f = fixture('chat'), markup = renderToStaticMarkup(createElement(AppWorkspace, f.props))
    expect(markup).not.toContain('workbench-context-toolbar')
    expect(markup).not.toContain('data-composer-mode')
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
    const f = fixture('canvas'), created = { ...f.runtime.activeItem, id: 'created-after-render' }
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
      { kind: 'task', id: created.id, media: 'text', targetId: 'exact-created-message' }, 'canvas',
    ))
    expect(getSessionState).toHaveBeenCalledOnce()
    expect(f.actions.selectWorkspaceItem).toHaveBeenCalledWith(created.id)
    expect(f.runtime.session.workspaceItems).not.toContainEqual(created)
    expect(f.runtime.showError).not.toHaveBeenCalled()
    expect(observed.selectMode).not.toHaveBeenCalled()
    expect(f.runtime.setView).toHaveBeenCalledWith('workspace')
  })
})
