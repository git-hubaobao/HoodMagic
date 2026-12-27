import { CanonicalUsagePanel } from '../features/usage/CanonicalUsagePanel'
import { Sparkles } from 'lucide-react'
import { creativeObjectLocateRequest } from '../features/creative/creativeObjectNavigation'
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CanvasAgentPanel, CanvasAgentPreview } from '../features/canvasAgent/CanvasAgentPanel'
import { canvasAgentOwner } from '../features/canvasAgent/canvasAgentScope'
import { prepareCanvasAssistantHandoff } from '../features/canvasAgent/canvasAssistantHandoff'
import { useBoardConversation } from '../features/canvasAgent/useBoardConversation'
import { PluginNavigation } from '../features/toolbox/PluginSourceNode'
import { ToolboxWorkspace } from '../features/toolbox/ToolboxWorkspace'
import { CreativeAssistantWorkspace, type CreativeAssistantLocation } from '../features/creative/CreativeAssistantWorkspace'
import { storyboardCanvasTargets } from '../components/workspace/workbenchProjectClassification'
import { ToolAgentHost } from '../features/creative/ToolAgent'
import { CreativeAssistantDock } from '../features/creative/CreativeAssistantDock'
import { photoAssistantLocation } from '../features/creative/photoAssistantLocation'
import { creativeErrorMessage } from '../features/creative/creativeErrorMessage'
import type { CreativeCanvasSelectionReference, CreativeInputReference } from '../../../shared/creative/contracts'
import { requestCreativeNativeTargetReveal, type CreativeNativeTargetRoute } from '../features/creative/CreativeNativeTargetReveal'
import { PhotoDirectory, type PhotoDirectoryPosition } from '../features/photo-editor/PhotoDirectory'
import { PhotoEditorWorkspace } from '../features/photo-editor/PhotoEditorWorkspace'
import { AnimationWorkspace } from '../features/animation/AnimationWorkspace'
import { AnimationAdoptionDialog } from '../features/animation/AnimationAdoptionDialog'
import type { AnimationBlockerTarget, AnimationRender } from '../../../shared/animation/contracts'
import type { WorkbenchTaskPanelController } from '../components/workspace/useWorkbenchTaskPanel'
import { WorkbenchTaskPanel } from '../components/workspace/WorkbenchTaskPanel'
import { useWorkbenchProjectSnapshot } from '../components/workspace/useWorkbenchProjectSnapshot'
import { DirectorNavigationProvider } from '../features/director/DirectorSourceActions'
import { DirectorWorkspace } from '../features/director/DirectorWorkspace'
import { OpenShotDirector, ShotBriefView, type ShotBrief } from '../features/storyboard/StoryboardDirectorBrief'
import { StoryboardWorkspace } from '../features/storyboard/StoryboardWorkspace'
import { WorkbenchTemplatesView } from '../features/templates/WorkbenchTemplatesView'
import type { AppActions } from './AppActions'
import { CanvasCommandDeliveryProvider } from './AppRuntimeDomain'
import type { AppRuntimeState } from './AppRuntimeState'
import { type JSX, Plus } from './AppViewPrimitives'
import { AssetLibraryView, CanvasWorkbench } from './AppViewSurfaces'
import { navigateWorkspace } from './workspaceNavigation'
import {
  type CanvasEditProjectIntent, type VideoEditingIntent, editProjectBridge, restoreCanvasEditProjectSource, VideoEditingNavigation,
} from '../features/videoEditing/VideoEditingNavigation'
import type { EditProjectCanvasReader } from '../features/videoEditing/ConnectedEditProjectSources'
import { VideoEditingWorkspace } from '../features/videoEditing/VideoEditingWorkspace'

export function AppWorkspace({
  runtime,
  actions,
  taskPanel: panel,
}: Readonly<{ runtime: AppRuntimeState; actions: AppActions; taskPanel: WorkbenchTaskPanelController }>): JSX.Element | null {
  const {
    api,
    view,
    settings,
    providerRuntimeCatalog,
    activeItem,
    workspaceCopy,
    t,
    language,
    loading,
    renderedView,
    canvasDeliveryContext,
    assets,
    groups,
    imageArtifacts,
    imageTasks,
    groupCache,
    showToast,
    showError,
    workspaceNotifications,
    setPromptTemplateRequest,
    setNewTaskDialogOpen,
    loadAssets,
    refreshAssets,
  } = runtime
  const {
    downloadTask,
    cancelTask,
    deleteTask,
    upsertCreatedImageTask,
    cancelImageTask,
    deleteImageTask,
    downloadImageArtifact,
    copyValue,
  } = actions
  const { preferences: taskPanel, id: taskPanelId, narrow, visible: taskPanelVisible, collapse: collapseTaskPanel } = panel
  const selectTask = async (itemId: string) => {
    const selected = await actions.selectWorkspaceItem(itemId)
    // An acknowledged task switch returns a narrow window to its editor.
    // Failed navigation keeps the tree and its pending input available.
    if (selected) panel.selectionComplete()
    return selected
  }
  const reportWorkspaceError = (error: unknown) => showError(error instanceof Error ? error.message : String(error))
  const loadCanvasAssets = useCallback(() => loadAssets(true), [loadAssets])
  const needsMembership = view === 'workspace' || renderedView === 'storyboard' || renderedView === 'animation'
  const { snapshot: creativeSnapshot, state: projectReadState, refresh: refreshCreativeSnapshot } = useWorkbenchProjectSnapshot(needsMembership ? api : undefined, `${renderedView}:${activeItem?.id ?? ''}`)
  // Return to the exact invoking surface even if multiple projects share the window.
  const [origin, setOrigin] = useState<{from:'toolbox'|'directory'|'assistant'|'tasks'|'workspace'; boardId?: string; nodeId?:string}>({from:'toolbox'})
  const [pluginFocus,setPluginFocus] = useState<{boardId:string;nodeId:string}>()
  const [photoId, setPhotoId] = useState<string>()
  const [animationId,setAnimationId]=useState<string>()
  const [editProjectIntent, setEditProjectIntent] = useState<VideoEditingIntent>()
  const [canvasReturn, setCanvasReturn] = useState<CanvasEditProjectIntent>()
  const editProjects = editProjectBridge(api)
  const { setView, setSession } = runtime
  useEffect(() => {
    if (renderedView !== 'videoEditing') setEditProjectIntent(undefined)
    if (renderedView !== 'canvas') setCanvasReturn(undefined)
  }, [renderedView])
  const openVideoEditingProject = useCallback((intent: VideoEditingIntent) => navigateWorkspace(async () => {
    if (intent.source === 'canvas') {
      try {
        if ((await editProjects?.getEditProject(intent.editProjectId))?.id !== intent.editProjectId) throw Error('edit_project_identity_mismatch')
      } catch (cause) {
        throw new Error(language === 'zh'
          ? '无法读取此节点关联的剪辑工程。请重新读取画板或在工程列表中检查该工程；旧时间轴未被改动。'
          : 'Could not read this node’s linked editing project. Reload the Canvas or check the project list; the legacy timeline was not changed.', { cause })
      }
    }
    setEditProjectIntent(intent)
    setView('videoEditing')
  }), [editProjects, language, setView])
  const videoEditingNavigation = useMemo(() => editProjects ? {
    api: editProjects, open: openVideoEditingProject, onError: showError,
    canAdoptLegacy: true,
  } : null, [editProjects, openVideoEditingProject, showError])
  const missingCanvasMessage = language === 'zh' ? '原画板或时间轴节点已不可用，已返回工程列表。'
    : 'The original Canvas or timeline node is unavailable. Returned to the project list.'
  const leavingEditProject = useRef(false)
  const leaveEditProject = async (destination: 'source' | 'directory') => {
    if (leavingEditProject.current) return
    leavingEditProject.current = true
    try {
      await navigateWorkspace(async () => {
        if (destination === 'source' && editProjectIntent?.source === 'canvas' && api) {
          const next = await restoreCanvasEditProjectSource(api, editProjectIntent)
          if (next) {
            setSession(next)
            setCanvasReturn(editProjectIntent)
            setEditProjectIntent(undefined)
            setView('workspace')
            return
          }
          showError(missingCanvasMessage)
        }
        setEditProjectIntent(undefined)
      })
    } catch (error) { reportWorkspaceError(error) }
    finally { leavingEditProject.current = false }
  }
  const handleCanvasReturn = useCallback((found: boolean) => {
    setCanvasReturn(undefined)
    if (!found) void navigateWorkspace(() => {
      setView('videoEditing')
      showError(missingCanvasMessage)
    }).catch(error => showError(error instanceof Error ? error.message : String(error)))
  }, [missingCanvasMessage, setView, showError])
  const canvasItems = runtime.session?.workspaceItems
  const editProjectCanvasReader = useMemo<EditProjectCanvasReader | undefined>(() => api ? {
    subscribe: api.onWorkflowEvent,
    read: async link => {
      const owner = canvasItems?.find(item => item.kind === 'canvas' && item.workflowOwnerId === link.workflowOwnerId)
      if (!owner) return
      const workflow = await api.getWorkflowForCanvasItem(owner.id)
      return workflow.id === link.workflowId && workflow.projectId === link.workflowOwnerId ? workflow : undefined
    },
  } : undefined, [api, canvasItems])
  const [adoptingAnimation,setAdoptingAnimation]=useState<AnimationRender>()
  const [creativeLocation,setCreativeLocation]=useState<CreativeAssistantLocation>()
  const [assistantCanvasId,setAssistantCanvasId]=useState<string>()
  const [workerRefs,setWorkerRefs] = useState<readonly CreativeCanvasSelectionReference[]>([])
  const { assistantScope, setAssistantScope } = runtime
  const handoff = useRef<object | undefined>(undefined)
  const boardDrafts = useMemo(() => new Map<string, string>(), [api, activeItem?.id, assistantCanvasId])
  const assistantStarted=useRef(false)
  const assistantToggle=useRef<HTMLButtonElement>(null)
  const attachedSelectionBarrier=useRef<((refs: readonly CreativeInputReference[])=>Promise<void>)|undefined>(undefined)
  const clearAssistantLocation=useCallback(()=>setCreativeLocation(undefined),[])
  // Leaving before the page finishes loading cancels this click, including a late snapshot.
  useEffect(() => {
    if (view !== 'assistant' && creativeLocation?.canvasAttachment) clearAssistantLocation()
  }, [view, creativeLocation, clearAssistantLocation])
  const setSelectionBarrier=useCallback((validator: typeof attachedSelectionBarrier.current)=>{attachedSelectionBarrier.current=validator},[])
  const refreshAdoptedMedia = async () => { await Promise.all([runtime.loadSession(), loadAssets()]) }
  const owner = projectReadState === 'ready' ? canvasAgentOwner(creativeSnapshot, activeItem?.id) : undefined
  const assistantDockOpen=view==='workspace'&&activeItem?.kind==='canvas'&&activeItem.id===assistantCanvasId&&!(narrow&&taskPanelVisible)
  const conversation = useBoardConversation(api, assistantDockOpen && projectReadState === 'ready' ? activeItem.id : undefined)
  const membership = conversation.task
  const workerSessionId = membership?.value.sessionId
  const assistantMode=renderedView==='assistant'?'page':assistantDockOpen?'dock':'hidden'
  if(assistantMode==='page')assistantStarted.current=true
  const assistantCanvasScope = assistantDockOpen && membership?.projectId && workerSessionId
    ? { projectId:membership.projectId, sessionId:workerSessionId, workItemId:activeItem.id } : undefined
  const scopeMatches = (r:CreativeInputReference): r is CreativeCanvasSelectionReference => !!assistantCanvasScope && r.kind === 'canvas_selection' &&
    r.workItemId === assistantCanvasScope.workItemId && r.projectId === assistantCanvasScope.projectId && r.sessionId === assistantCanvasScope.sessionId
  const workerSelection = workerRefs.filter(scopeMatches)
  const attachToWorker = (refs:readonly CreativeInputReference[]) => {
    if (!refs.length || !refs.every(scopeMatches)) return false
    setWorkerRefs(refs);return true
  }
  useEffect(()=>{setWorkerRefs([])},[activeItem?.id,workerSessionId,assistantDockOpen])
  useLayoutEffect(() => () => { handoff.current = undefined },
    [api, assistantDockOpen, activeItem?.id, membership, owner?.task.id, owner?.session.id, owner?.projectId, workerRefs])
  const attachToAssistant = () => {
    if (handoff.current) return
    const failed = () => showError(language === 'zh'
      ? '未能附加选区。请核对画板保存状态和所属会话后重试。'
      : 'Could not attach the selection. Check the saved board and its conversation, then retry.')
    if (!api || !owner || !membership || !assistantCanvasScope || owner.projectId !== assistantCanvasScope.projectId ||
        owner.task.id !== membership.id || !workerSelection.length || workerSelection.length !== workerRefs.length) return failed()
    const ticket = {}
    handoff.current = ticket
    const isCurrent = () => handoff.current === ticket
    void navigateWorkspace(async () => {
      if (!isCurrent() || !attachedSelectionBarrier.current) throw new Error('Selection unavailable')
      await attachedSelectionBarrier.current(workerSelection)
      const location = await prepareCanvasAssistantHandoff(
        { api, task: membership, ...assistantCanvasScope, references: workerSelection }, owner.session.id, isCurrent)
      if (!isCurrent()) return
      setCreativeLocation(location)
      setPromptTemplateRequest(undefined)
      runtime.setView('assistant')
    }).catch(() => { if (isCurrent()) failed() }).finally(() => { if (isCurrent()) handoff.current = undefined })
  }
  const toggleCanvasAssistant=()=>{
    if(activeItem?.kind!=='canvas')return
    if(assistantDockOpen){closeCanvasAssistant();return}
    setAssistantCanvasId(activeItem.id)
  }
  const closeCanvasAssistant=()=>{
    void navigateWorkspace(()=>{
      setAssistantCanvasId(undefined)
      assistantToggle.current?.focus({preventScroll:true})
    }).catch(reportWorkspaceError)
  }
  const [shotBrief,setShotBrief]=useState<ShotBrief>()
  useEffect(()=>{if(renderedView!=='director') setShotBrief(undefined)},[renderedView])
  const [directorSceneId, setDirectorSceneId] = useState<string>()
  const [storyboardLocation, setStoryboardLocation] = useState<Readonly<{ bookId: string; rowId?: string; sequence: number }>>()
  const [activeStoryboardId, setActiveStoryboardId] = useState<string>()
  const [currentCreativeObject, setCurrentCreativeObject] = useState<Readonly<{ kind: string; id: string }>>()
  useEffect(() => {
    if (renderedView === 'assistant') return
    if (renderedView === 'canvas' && activeItem) setCurrentCreativeObject({ kind: 'task', id: activeItem.id })
    else if (renderedView === 'storyboard' && activeStoryboardId) setCurrentCreativeObject({ kind: 'storyboard', id: activeStoryboardId })
    else if (renderedView === 'director' && directorSceneId) setCurrentCreativeObject({ kind: 'director_scene', id: directorSceneId })
    else if (renderedView === 'photocraft' && photoId) setCurrentCreativeObject({ kind: 'photocraft', id: photoId })
    else if (renderedView === 'animation' && animationId) setCurrentCreativeObject({ kind: 'animation', id: animationId })
    else setCurrentCreativeObject(undefined)
  }, [renderedView, activeItem?.id, activeStoryboardId, directorSceneId, animationId, photoId])
  const openStoryboard = (bookId: string, rowId?: string): void => { void navigateWorkspace(() => { setStoryboardLocation({ bookId, ...(rowId ? { rowId } : {}), sequence: Date.now() }); runtime.setView('storyboard') }).catch(reportWorkspaceError) }
  const openPhoto = (id: string) => navigateWorkspace(() => { setPhotoId(id); runtime.setView('photocraft') })
  const openPhotoAssistant = (id: string) => {
    if (!api?.projectFileWindow) return
    void navigateWorkspace(async () => {
      const location = await photoAssistantLocation(api, id, assistantScope)
      if (!location) {
        showError(language === 'zh' ? '无法确认图片所属工程或修订，请重新打开作品后重试。' : 'Cannot verify the image project or revision. Reopen the image and try again.')
        return
      }
      setCurrentCreativeObject({ kind: 'photocraft', id })
      setCreativeLocation(location)
      runtime.setView('assistant')
      if (!location.photoAttachment) showError(language === 'zh' ? '图片尚未附加。请选择或新建会话，再点「＋ → 附加当前作品」。' : 'Image not attached. Choose or create a conversation, then select Add → Attach current work.')
    }).catch(error => showError(creativeErrorMessage(error, language)))
  }
  const openDirector = (sceneId: string | undefined): Promise<void> =>
    navigateWorkspace(() => {
      setDirectorSceneId(sceneId)
      runtime.setView('director')
    })
  const resolveAnimationBlocker = async (target: AnimationBlockerTarget): Promise<void> => {
    if (!api) throw new Error('The desktop bridge is unavailable.')
    if (target.kind === 'assistant') {
      const snapshot = (await api.creative({ type: 'snapshot' })).snapshot
      if (!snapshot?.projects.some(project => project.id === target.projectId) || target.sessionId && !snapshot.sessions.some(session => session.id === target.sessionId && session.projectId === target.projectId) || target.documentId && !snapshot.documents.some(document => document.id === target.documentId && document.projectId === target.projectId)) throw new Error(language === 'zh' ? '原会话或项目文档已不可用，删除保护仍然有效。' : 'The original conversation or project document is unavailable. Deletion remains protected.')
      await navigateWorkspace(() => { setCreativeLocation(target); runtime.setView('assistant') })
    } else if (target.kind === 'storyboard') await navigateWorkspace(() => { setStoryboardLocation({ bookId: target.id, ...(target.rowId ? { rowId: target.rowId } : {}), sequence: Date.now() }); runtime.setView('storyboard') })
    else if (target.kind === 'director') await openDirector(target.id)
    else await navigateWorkspace(() => { setAnimationId(target.id); runtime.setView('animation') })
  }
  const openDirectorReferenceTarget = (workspaceItemId: string): Promise<void> =>
    navigateWorkspace(async () => {
      if (!api) throw new Error('The desktop bridge is unavailable.')
      const next = await api.setActiveWorkspaceItem(workspaceItemId)
      if (
        next.activeWorkspaceItem?.id !== workspaceItemId ||
        !next.workspaceItems.some((item) => item.id === workspaceItemId)
      )
        throw new Error('The captured destination no longer exists.')
      await loadAssets()
      runtime.setSession(next)
      runtime.setView('workspace')
    })
  const photoPosition = useRef<PhotoDirectoryPosition>({ query: '', top: 0 })
  const directory = (id: 'animation'|'director'|'editing'|'storyboard'|'photocraft', boardId?: string) => {
    void navigateWorkspace(() => {
      setOrigin({from:'directory', ...(boardId !== undefined ? {boardId} : {})})
      photoPosition.current = {query:'', top:0}
      setPhotoId(undefined)
      setAnimationId(undefined); setDirectorSceneId(undefined); setStoryboardLocation(undefined); setActiveStoryboardId(undefined); setEditProjectIntent(undefined)
      setView(id === 'editing' ? 'videoEditing' : id)
    }).catch(reportWorkspaceError)
  }
  const goBack = () => {
    void navigateWorkspace(async () => {
      if (origin.from === 'directory' && renderedView === 'photocraft' && photoId) { setPhotoId(undefined); return }
      if (origin.from === 'workspace' && origin.boardId && api) {
        const session = await api.getSessionState()
        if (session.activeWorkspaceItem?.id === origin.boardId && session.workspaceItems.some(item => item.id === origin.boardId && item.kind === 'canvas')) {
          if (origin.nodeId) setPluginFocus({boardId:origin.boardId,nodeId:origin.nodeId})
          setView('workspace')
          return
        }
        showError(language === 'zh' ? '原画板不可用，已返回作品目录。' : 'The original board is unavailable. Returned to the catalog.')
        if (renderedView === 'photocraft') { setPhotoId(undefined); photoPosition.current = {query:'', top:0} }
        setOrigin({from:'directory'})
        setAnimationId(undefined); setDirectorSceneId(undefined); setStoryboardLocation(undefined); setActiveStoryboardId(undefined)
        setEditorEpoch(v=>v+1)
        return
      }
      setView(origin.from === 'assistant' || origin.from === 'tasks' ? origin.from : 'toolbox')
    }).catch(reportWorkspaceError)
  }
  const [editorEpoch,setEditorEpoch] = useState(0)
  const returnProps = (inEditor: boolean) => inEditor && origin.from === 'directory' ? {} : {onReturn:goBack}
  if (!api) return null
  return (
    <PluginNavigation.Provider value={{api,language,boardVisible:view==='workspace',...(pluginFocus ? {focus:pluginFocus} : {}), clearFocus:()=>setPluginFocus(undefined),open:doc=>{
      const nodeId = document.activeElement?.closest('[data-id]')?.getAttribute('data-id')
      if (activeItem) setOrigin({from:'workspace', boardId:activeItem.id,...(nodeId?{nodeId}:{})})
      if(doc.pluginId==='director') void openDirector(doc.id).catch(reportWorkspaceError)
      else if(doc.pluginId==='photocraft') void openPhoto(doc.id).catch(reportWorkspaceError)
      else if(doc.pluginId==='animation') void navigateWorkspace(()=>{setAnimationId(doc.id);runtime.setView('animation')}).catch(reportWorkspaceError)
    },...(!api.projectFileWindow && owner ? { localSessionId:owner.session.id } : {})}}>
    <ToolAgentHost api={api} language={language} onError={showError} onPublished={runtime.loadSession}
      onRefresh={()=>setEditorEpoch(v=>v+1)} onSettings={()=>actions.openSettings('assistant')}>
    <VideoEditingNavigation.Provider value={videoEditingNavigation}>
    <DirectorNavigationProvider openScene={(sceneId) => openDirector(sceneId)}>
      <section className="workspace app-workspace" data-view={view}>
        <div
          className="workspace-content"
          data-task-panel={taskPanelVisible ? 'open' : 'closed'}
          style={{ '--workbench-task-panel-width': `${taskPanel.width}px` } as CSSProperties}
        >
          <WorkbenchTaskPanel
            id={taskPanelId}
            hidden={!taskPanelVisible}
            width={taskPanel.width}
            newTaskTriggerRef={runtime.newTaskDialogTriggerRef}
            onNewTask={() => setNewTaskDialogOpen(true)}
            onCollapse={collapseTaskPanel}
            onResize={taskPanel.resize}
            onCommitResize={taskPanel.save}
            saveFailed={taskPanel.saveFailed}
            onRetrySave={taskPanel.save}
            session={runtime.session}
            projectContext={{
              snapshot: creativeSnapshot, state: projectReadState, onRefresh: refreshCreativeSnapshot, fileProject: api?.projectFileWindow,
              onOpenProject: projectId => { setCreativeLocation({ projectId }); void actions.selectNavigationView('assistant') },
            }}
            language={language}
            onCreateFolder={actions.createFolder}
            onDeleteFolder={actions.deleteFolder}
            onDeleteItem={actions.deleteWorkspaceItem}
            onMoveError={actions.showMoveError}
            onMoveItem={actions.moveWorkspaceItem}
            onRenameFolder={actions.renameFolder}
            onRenameItem={actions.renameWorkspaceItem}
            onSelectItem={async id=>{
              const target = !api.projectFileWindow && projectReadState === 'ready' ? canvasAgentOwner(creativeSnapshot,id) : undefined
              if (await selectTask(id) && target && target.projectId !== assistantScope?.projectId) {
                const scope = {projectId:target.projectId,sessionId:target.session.id}
                setAssistantScope(scope)
                setCreativeLocation(scope)
              }
            }}
            onSessionChange={actions.commitMovedSession}
          />
          {taskPanelVisible ? (
            <button
              className="workbench-panel-scrim"
              tabIndex={-1}
              aria-label={t.collapseTaskPanel}
              onClick={collapseTaskPanel}
              type="button"
            />
          ) : null}
          <main className="view-stage" data-assistant-dock={assistantMode==='dock'?'open':undefined}>
            {loading ? (
              <output aria-busy="true" className="loading-pane">
                {t.loading}
              </output>
            ) : settings ? (
              <>
                <div className="workbench-editor-pane" hidden={view !== 'workspace'} inert={view !== 'workspace' || (narrow && taskPanelVisible)}>
                  {activeItem?.kind === 'canvas' ? (
                    <CanvasCommandDeliveryProvider value={canvasDeliveryContext}>
                      <CanvasWorkbench
                        key={activeItem.id}
                        api={api}
                        assets={assets}
                        groups={groups}
                        itemId={activeItem.id}
                        {...(canvasReturn?.workspaceItemId === activeItem.id ? { editProjectReturn: canvasReturn, onEditProjectReturn: handleCanvasReturn } : {})}
                        {...(assistantCanvasScope ? {
                          assistantSelectionScope: assistantCanvasScope,
                          onAttachAssistantSelection: (reference: CreativeInputReference) => attachToWorker([reference]),
                          onAttachAssistantSelections: attachToWorker,
                        } : assistantMode === 'page' && assistantScope ? {
                          // The hidden board still checks its saved revision on a later manual send.
                          assistantSelectionScope: { ...assistantScope, workItemId: activeItem.id },
                        } : {})}
                        onAssistantSelectionBarrierChange={setSelectionBarrier}
                        assistantAction={<button type="button" className="creative-canvas-dock-toggle" ref={assistantToggle} aria-expanded={assistantDockOpen} aria-controls={assistantDockOpen?'creative-assistant-surface':undefined} onClick={toggleCanvasAssistant}>
                          <Sparkles size={15} aria-hidden />{language==='zh'?'画布 Agent':'Canvas agent'}
                        </button>}
                        providerRuntimeCatalog={providerRuntimeCatalog}
                        onDownloadTask={downloadTask}
                        onError={workspaceNotifications.showError}
                        captureErrorDismissal={workspaceNotifications.captureErrorDismissal}
                        onOpenTaskHistory={() => actions.selectNavigationView('tasks')}
                        onOpenTextInputSettings={() => actions.openSettings('api')}
                        onOpenPromptTemplates={setPromptTemplateRequest}
                        onRefreshAssets={loadCanvasAssets}
                        onProjectPublished={async () => {
                          await Promise.all([runtime.loadSession(), loadAssets()])
                        }}
                        onOpenCanvas={actions.openImportedCanvas}
                        onOpenStoryboard={(id,rowId)=>{
                          const nodeId = document.activeElement?.closest('[data-id]')?.getAttribute('data-id')
                          setOrigin({from:'workspace',boardId:activeItem.id,...(nodeId?{nodeId}:{})})
                          openStoryboard(id,rowId)
                        }}
                        onToast={workspaceNotifications.showToast}
                        settings={settings}
                      />
                    </CanvasCommandDeliveryProvider>
                  ) : null}
                  {!activeItem ? (
                    <output className="workspace-empty-state">
                      <strong>{workspaceCopy.emptyTitle}</strong>
                      <span>{workspaceCopy.emptyDescription}</span>
                      <button onClick={() => setNewTaskDialogOpen(true)} type="button">
                        <Plus aria-hidden="true" size={14} />
                        {workspaceCopy.newTask}
                      </button>
                    </output>
                  ) : null}
                </div>
                {assistantStarted.current?<CreativeAssistantDock id="creative-assistant-page" mode={assistantMode==='page'?'page':'hidden'} language={language} onClose={closeCanvasAssistant} onOpenPage={()=>{void actions.selectNavigationView('assistant')}}>
                  <CreativeAssistantWorkspace onLocal={()=>actions.selectNavigationView('toolbox')} api={api} language={language} presentation="page" visible={assistantMode==='page'} onScopeChange={setAssistantScope} beforeSubmit={async refs=>{await attachedSelectionBarrier.current?.(refs)}} {...(currentCreativeObject?{currentObject:currentCreativeObject}:{})} {...(creativeLocation?{initialLocation:creativeLocation}: {})} onLocationConsumed={clearAssistantLocation} onError={showError} onPublished={runtime.loadSession} onOpenSettings={()=>actions.openSettings('assistant')} onOpenObject={(kind,id,projectId,target)=>{void api.creative(creativeObjectLocateRequest(kind,id,projectId,target)).then(async response=>{
                  setOrigin({from:'assistant'})
                  const route=response.result as CreativeNativeTargetRoute & {kind:string;rowId?:string}
                  if(route.kind==='animation')await navigateWorkspace(()=>{setAnimationId(route.id);runtime.setView('animation')})
                  else if(route.kind==='photocraft')await openPhoto(route.id)
                  else if(route.kind==='edit_project')await openVideoEditingProject({source:'directory',editProjectId:route.id})
                  else if(route.kind==='storyboard_book'||route.kind==='storyboard')openStoryboard(route.id,route.rowId)
                  else if(route.kind==='director_scene'||route.kind==='director')await openDirector(route.id)
                  else if (route.kind === 'task') {
                    if (!await selectTask(route.id)) return
                    const task = (await api.getSessionState()).workspaceItems.find(item => item.id === route.id)
                    if (!task) throw new Error('The result task is unavailable.')
                    requestCreativeNativeTargetReveal(route, task.kind)
                    runtime.setView('workspace')
                  }
                  else await navigateWorkspace(()=>runtime.setView(route.kind==='template'?'templates':'assets'))
                }).catch(reportWorkspaceError)}}/>
                </CreativeAssistantDock>:null}
                {assistantDockOpen && <CreativeAssistantDock id="creative-assistant-surface" mode="dock" language={language} onClose={closeCanvasAssistant}>
                  {membership && assistantCanvasScope ? <CanvasAgentPanel key={JSON.stringify([assistantCanvasScope,membership.revision])}
                    api={api} language={language} task={membership} boardTitle={activeItem.title} projectId={assistantCanvasScope.projectId} sessionId={assistantCanvasScope.sessionId}
                    sessionTitle={language==='zh'?'独立会话':'Private conversation'} onOpenSettings={()=>actions.openSettings('assistant')}
                    references={workerSelection} draftCache={boardDrafts} clearReferences={()=>setWorkerRefs([])} beforeSubmit={async()=>{
                      if (workerSelection.length && !attachedSelectionBarrier.current) throw new Error('Selection unavailable')
                      await attachedSelectionBarrier.current?.(workerSelection)
                    }} onParent={attachToAssistant}/> : <CanvasAgentPreview language={language} title={activeItem.title}
                      state={projectReadState !== 'ready' ? projectReadState : conversation.state}
                      onRefresh={projectReadState === 'ready' ? conversation.retry : refreshCreativeSnapshot} />}
                </CreativeAssistantDock>}
                {renderedView === 'tasks' && <section className="workspace-history" aria-label={runtime.appCopy.navigation.tasks}>
                  <CanonicalUsagePanel api={api} language={language} mode="tasks" initialTarget={runtime.taskHistoryTarget}
                    workspaceItems={runtime.session?.workspaceItems ?? []} onLocateSource={async id=>{setOrigin({from:'tasks'});setStoryboardLocation(undefined);await actions.locateGenerationSource(id)}} />
                </section>}
                {renderedView === 'toolbox' ? <ToolboxWorkspace onDirectory={directory} api={api} language={language}
                  {...(!api.projectFileWindow && assistantScope ? {localSessionId: assistantScope.sessionId} : {})}
                  onManagePlugins={() => actions.openSettings('extensions')}
                  onOpenBoard={boardId => { void actions.openImportedCanvas(boardId).catch(reportWorkspaceError) }}
                  onBoardCreated={() => { void runtime.loadSession().catch(reportWorkspaceError) }}
                  onBoard={(boardId,nodeId) => { void actions.openImportedCanvas(boardId).then(()=>setPluginFocus({boardId,nodeId})).catch(reportWorkspaceError) }}
                  onOpen={({pluginId,id}) => {
                    setOrigin({from:'toolbox'})
                    if (pluginId === 'storyboard') openStoryboard(id)
                    else if (pluginId === 'director') void openDirector(id).catch(reportWorkspaceError)
                    else if (pluginId === 'editing') void openVideoEditingProject({ source: 'directory', editProjectId: id }).catch(reportWorkspaceError)
                    else if (pluginId === 'photocraft') void openPhoto(id).catch(reportWorkspaceError)
                    else if (pluginId === 'animation') void navigateWorkspace(() => { setAnimationId(id); runtime.setView('animation') }).catch(reportWorkspaceError)
                  }} /> : null}
                {renderedView === 'photocraft' && !photoId && <PhotoDirectory api={api} language={language} boardId={origin.boardId}
                  position={photoPosition.current} onBack={goBack} onOpen={id => void openPhoto(id).catch(reportWorkspaceError)} />}
                {renderedView === 'photocraft' && photoId && <PhotoEditorWorkspace key={photoId+':'+editorEpoch} api={api} language={language} photoId={photoId} onBack={goBack} {...(api.projectFileWindow ? { onAssistant: () => openPhotoAssistant(photoId) } : {})} />}
                {renderedView==='animation'?<div className="animation-host"><AnimationWorkspace key={editorEpoch} {...returnProps(!!animationId)} api={api.animation} library={api} language={language} projects={creativeSnapshot?.projects.map(project=>({id:project.id,title:project.value.title,lifecycle:project.value.lifecycle}))??[]} {...(animationId?{initialAnimationId:animationId}:{})} onActiveChange={setAnimationId} onAdopt={async render=>setAdoptingAnimation(render)} onResolveBlocker={resolveAnimationBlocker}/></div>:null}
                {renderedView === 'assets' ? (
                  <AssetLibraryView
                    api={api}
                    assets={assets}
                    groupCache={groupCache}
                    groups={groups}
                    imageArtifacts={imageArtifacts}
                    imageTasks={imageTasks}
                    language={language}
                    onCopy={copyValue}
                    onDownloadImageArtifact={downloadImageArtifact}
                    onError={showError}
                    onRefresh={refreshAssets}
                    onConfigureStorage={() => actions.openSettings('storage')}
                    onToast={showToast}
                  />
                ) : null}
                {renderedView === 'videoEditing' ? (editProjects ?
                  <VideoEditingWorkspace key={editorEpoch} {...returnProps(!!editProjectIntent)} api={editProjects} language={language} assets={assets} canvasReader={editProjectCanvasReader}
                    projectId={editProjectIntent?.editProjectId} backToCanvas={editProjectIntent?.source === 'canvas'}
                    onOpen={id => { void openVideoEditingProject({ source: 'directory', editProjectId: id }).catch(reportWorkspaceError) }}
                    onBack={() => { if(editProjectIntent?.source==='canvas'||origin.from==='directory') void leaveEditProject('source'); else goBack() }} onOpenDirectory={() => leaveEditProject('directory')} /> :
                  <div className="loading-pane" role="status">{language === 'zh' ? '视频剪辑服务不可用。' : 'The video editing service is unavailable.'}</div>) : null}
                {renderedView === 'storyboard' ? <OpenShotDirector.Provider value={brief=>navigateWorkspace(()=>{
                  setShotBrief(brief)
                  setDirectorSceneId(undefined)
                  runtime.setView('director')
                })}><StoryboardWorkspace key={editorEpoch} {...returnProps(!!activeStoryboardId)} api={api} language={language} catalog={providerRuntimeCatalog} location={storyboardLocation} onActiveChange={setActiveStoryboardId}
                  targets={api.projectFileWindow ? runtime.session?.workspaceItems.filter(item => item.kind === 'canvas') ?? [] :
                    storyboardCanvasTargets(runtime.session?.workspaceItems ?? [], projectReadState === 'ready' ? creativeSnapshot : undefined, activeStoryboardId)}
                  onOpenCanvas={actions.openImportedCanvas} /></OpenShotDirector.Provider> : null}
                {renderedView === 'director' ? (
                  <div className={shotBrief?'director-with-brief':'director-without-brief'}>
                  {shotBrief && <ShotBriefView brief={shotBrief}/>}
                  <DirectorWorkspace key={editorEpoch} {...(shotBrief?{onReturn:()=>openStoryboard(shotBrief.bookId,shotBrief.rowId)}:returnProps(!!directorSceneId))}
                    api={api}
                    language={language}
                    {...(directorSceneId ? { sceneId: directorSceneId } : {})}
                    onSelectScene={openDirector}
                    onPublished={refreshAdoptedMedia}
                    onOpenTarget={openDirectorReferenceTarget}
                  /></div>
                ) : null}
                {renderedView === 'templates' ? (
                  <WorkbenchTemplatesView
                    api={api}
                    language={language}
                    onPublished={async () => {
                      await Promise.all([runtime.loadSession(), loadAssets()])
                    }}
                    onOpenCanvas={actions.openImportedCanvas}
                  />
                ) : null}
              </>
            ) : (
              <div className="loading-pane">{t.unavailable}</div>
            )}
          </main>
          {adoptingAnimation?<AnimationAdoptionDialog api={api} render={adoptingAnimation} language={language} workspaceItems={runtime.session?.workspaceItems??[]} onClose={()=>setAdoptingAnimation(undefined)} onAdopted={refreshAdoptedMedia}/>:null}
        </div>
      </section>
    </DirectorNavigationProvider>
    </VideoEditingNavigation.Provider>
    </ToolAgentHost>
    </PluginNavigation.Provider>
  )
}
