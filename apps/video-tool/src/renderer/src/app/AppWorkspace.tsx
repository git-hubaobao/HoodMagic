import { creativeObjectLocateRequest } from '../features/creative/creativeObjectNavigation'
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CreativeAssistantWorkspace, type CreativeAssistantLocation, type CreativeAssistantScope, type CreativeAssistantCanvasAttachment } from '../features/creative/CreativeAssistantWorkspace'
import { CreativeAssistantDock } from '../features/creative/CreativeAssistantDock'
import type { CreativeInputReference } from '../../../shared/creative/contracts'
import { requestCreativeNativeTargetReveal, type CreativeNativeTargetRoute } from '../features/creative/CreativeNativeTargetReveal'
import { AnimationWorkspace } from '../features/animation/AnimationWorkspace'
import { AnimationAdoptionDialog } from '../features/animation/AnimationAdoptionDialog'
import type { AnimationAdoptionReceipt } from '../../../shared/animation/adoption'
import type { DirectorReferenceReceipt } from '../../../shared/workbench/director'
import { chatVideoDraftCache } from '../views/generation/ChatVideoDraftCache'
import type { AnimationBlockerTarget, AnimationRender } from '../../../shared/animation/contracts'
import { ChatTextWorkspace } from '../features/chatText/ChatTextWorkspace'
import { ImportedChatHistory } from '../features/creative/ImportedChatHistory'
import type { ImportedChatHistoryEntry } from '../../../shared/creative/archive'
import type { WorkbenchTaskPanelController } from '../components/workspace/useWorkbenchTaskPanel'
import { WorkbenchTaskPanel } from '../components/workspace/WorkbenchTaskPanel'
import { useWorkbenchProjectSnapshot } from '../components/workspace/useWorkbenchProjectSnapshot'
import { workbenchProjectMembership } from '../components/workspace/workbenchProjectClassification'
import { DirectorNavigationProvider } from '../features/director/DirectorSourceActions'
import { DirectorWorkspace } from '../features/director/DirectorWorkspace'
import { StoryboardWorkspace } from '../features/storyboard/StoryboardWorkspace'
import { WorkbenchTemplatesView } from '../features/templates/WorkbenchTemplatesView'
import type { AppActions } from './AppActions'
import { CanvasCommandDeliveryProvider } from './AppRuntimeDomain'
import type { AppRuntimeState } from './AppRuntimeState'
import { type JSX, Plus } from './AppViewPrimitives'
import { AssetLibraryView, CanvasWorkbench, GenerateView } from './AppViewSurfaces'
import { ChatVideoAnnotationSaveNotice } from './ChatVideoAnnotationSaveNotice'
import { useChatDraftPersistence } from './useChatDraftPersistence'
import { useChatGenerationMode } from './useChatGenerationMode'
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
    visibleImageTasks,
    activePendingImageReferences,
    imageReferenceHandoff,
    visibleTasks,
    groupCache,
    showToast,
    showError,
    workspaceNotifications,
    setPromptTemplateRequest,
    setNewTaskDialogOpen,
    chatResultCanvasTransfer,
    loadAssets,
    refreshChatTasks,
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
    useImageArtifactAsReference,
    useLocalAssetAsReference,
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
  const persistChatDraft = useChatDraftPersistence(api, showError, language)
  const loadCanvasAssets = useCallback(() => loadAssets(true), [loadAssets])
  const chatMode = useChatGenerationMode(api, showError, language)
  const [textRecordsId, setTextRecordsId] = useState<string>()
  const textRecordsOpener = useRef<HTMLElement | null>(null)
  const { snapshot: creativeSnapshot, state: projectReadState, refresh: refreshCreativeSnapshot } = useWorkbenchProjectSnapshot(api, `${renderedView}:${activeItem?.id ?? ''}`)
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
  const [historySnapshot, setHistorySnapshot] = useState<{ itemId: string; entries: readonly ImportedChatHistoryEntry[] }>()
  const [historyRefreshes, setHistoryRefreshes] = useState<Record<string, string>>({})
  const [directorDraftRefreshes, setDirectorDraftRefreshes] = useState<Record<string, string>>({})
  const refreshedDirectorOperations = useRef(new Set<string>())
  const [adoptingAnimation,setAdoptingAnimation]=useState<AnimationRender>()
  const [creativeLocation,setCreativeLocation]=useState<CreativeAssistantLocation>()
  const [assistantCanvasId,setAssistantCanvasId]=useState<string>()
  const [assistantScope,setAssistantScope]=useState<CreativeAssistantScope>()
  const adoptCanvasAttachment=useRef<((attachment:CreativeAssistantCanvasAttachment)=>boolean)|undefined>(undefined)
  const assistantStarted=useRef(false)
  const assistantToggle=useRef<HTMLButtonElement>(null)
  const attachedSelectionBarrier=useRef<((refs: readonly CreativeInputReference[])=>Promise<void>)|undefined>(undefined)
  const clearAssistantLocation=useCallback(()=>setCreativeLocation(undefined),[])
  const registerCanvasAttachment=useCallback((adopt:typeof adoptCanvasAttachment.current)=>{adoptCanvasAttachment.current=adopt},[])
  const setSelectionBarrier=useCallback((validator: typeof attachedSelectionBarrier.current)=>{attachedSelectionBarrier.current=validator},[])
  const chatId = activeItem?.kind === 'chat' ? activeItem.id : undefined
  const historyRefresh = chatId ? historyRefreshes[chatId] : undefined
  const importedHistory = historySnapshot && historySnapshot.itemId === chatId ? historySnapshot.entries : []
  useEffect(() => {
    if (!api || !chatId) return
    let live = true
    void api.creative({ type: 'listImportedChatHistory', workspaceItemId: chatId }).then((response) => {
      if (live) setHistorySnapshot({ itemId: chatId, entries: response.result as ImportedChatHistoryEntry[] })
    }).catch((failure: unknown) => { if (live) showError(failure instanceof Error ? failure.message : String(failure)) })
    return () => { live = false }
  }, [api, chatId, historyRefresh, showError])
  const onAnimationAdopted = async (receipt: AnimationAdoptionReceipt) => {
    if (receipt.targetKind === 'chat' && receipt.workspaceItemId && receipt.historyId) {
      const { workspaceItemId, historyId } = receipt
      setHistoryRefreshes((current) => ({ ...current, [workspaceItemId]: historyId }))
      return
    }
    await Promise.all([runtime.loadSession(), loadAssets()])
  }
  const onDirectorReferencePublished = async (receipt: DirectorReferenceReceipt) => {
    if (!api) throw new Error('The desktop bridge is unavailable.')
    if (receipt.draftRevision === undefined) {
      await Promise.all([runtime.loadSession(), loadAssets()])
      return
    }
    if (refreshedDirectorOperations.current.has(receipt.operationId)) return
    const { workspaceItemId, draftRevision } = receipt
    const [next] = await Promise.all([api.getSessionState(), loadAssets(true)])
    const item = next.workspaceItems.find((candidate) => candidate.id === workspaceItemId)
    if (item?.kind !== 'chat' || (item.videoDraftRevision ?? 0) < draftRevision) {
      throw new Error(language === 'zh' ? '暂未读到采用后的对话草稿，请刷新工作区。' : 'The adopted Chat draft is not available yet. Refresh the workspace to try again.')
    }
    if (refreshedDirectorOperations.current.has(receipt.operationId)) return
    refreshedDirectorOperations.current.add(receipt.operationId)
    chatVideoDraftCache.delete(workspaceItemId)
    runtime.setSession((current) => ({
      ...current,
      workspaceItems: current.workspaceItems.map((candidate) =>
        candidate.id === workspaceItemId && candidate.kind === 'chat' &&
        (candidate.videoDraftRevision ?? 0) <= (item.videoDraftRevision ?? 0) ? item : candidate),
    }))
    setDirectorDraftRefreshes((current) => ({ ...current, [workspaceItemId]: receipt.operationId }))
  }
  const membership = workbenchProjectMembership(creativeSnapshot, activeItem?.id)
  const parentProject=creativeSnapshot?.projects.find(p=>p.id===membership?.projectId)
  const assistantDockOpen=view==='workspace'&&activeItem?.kind==='canvas'&&activeItem.id===assistantCanvasId&&!(narrow&&taskPanelVisible)
  const assistantMode=renderedView==='assistant'?'page':assistantDockOpen?'dock':'hidden'
  if(assistantMode!=='hidden')assistantStarted.current=true
  const assistantCanvasScope=assistantDockOpen&&assistantScope&&parentProject?.id===assistantScope.projectId&&activeItem
    ? {...assistantScope,workItemId:activeItem.id}
    : undefined
  const toggleCanvasAssistant=()=>{
    if(activeItem?.kind!=='canvas')return
    if(assistantDockOpen){closeCanvasAssistant();return}
    if(parentProject?.id&&parentProject.id!==assistantScope?.projectId)setCreativeLocation({projectId:parentProject.id})
    setAssistantCanvasId(activeItem.id)
  }
  const closeCanvasAssistant=()=>{
    void navigateWorkspace(()=>{
      setAssistantCanvasId(undefined)
      assistantToggle.current?.focus({preventScroll:true})
    }).catch(reportWorkspaceError)
  }
  const moveTaskToProject = async (workspaceItemId: string, expectedRevision: number, projectId?: string): Promise<void> => {
    if (!api || projectReadState !== 'ready') throw new Error(language === 'zh' ? '请先读取任务的项目归属。' : 'Read the task membership first.')
    await api.creative({ type: 'moveTask', operationId: crypto.randomUUID(), workspaceItemId, expectedRevision, ...(projectId ? { projectId } : {}) })
    await refreshCreativeSnapshot()
  }
  const [directorSceneId, setDirectorSceneId] = useState<string>()
  const [storyboardLocation, setStoryboardLocation] = useState<Readonly<{ bookId: string; rowId?: string; sequence: number }>>()
  const [activeStoryboardId, setActiveStoryboardId] = useState<string>()
  const [currentCreativeObject, setCurrentCreativeObject] = useState<Readonly<{ kind: string; id: string }>>()
  useEffect(() => {
    if (renderedView === 'assistant') return
    if ((renderedView === 'canvas' || renderedView === 'generate') && activeItem) setCurrentCreativeObject({ kind: 'task', id: activeItem.id })
    else if (renderedView === 'storyboard' && activeStoryboardId) setCurrentCreativeObject({ kind: 'storyboard', id: activeStoryboardId })
    else if (renderedView === 'director' && directorSceneId) setCurrentCreativeObject({ kind: 'director_scene', id: directorSceneId })
    else if (renderedView === 'animation' && animationId) setCurrentCreativeObject({ kind: 'animation', id: animationId })
    else setCurrentCreativeObject(undefined)
  }, [renderedView, activeItem?.id, activeStoryboardId, directorSceneId, animationId])
  const openStoryboard = (bookId: string, rowId?: string): void => { void navigateWorkspace(() => { setStoryboardLocation({ bookId, ...(rowId ? { rowId } : {}), sequence: Date.now() }); runtime.setView('storyboard') }).catch(reportWorkspaceError) }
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
  if (!api) return null
  return (
    <VideoEditingNavigation.Provider value={videoEditingNavigation}>
    <DirectorNavigationProvider openScene={(sceneId) => openDirector(sceneId)}>
      <section className="workspace app-workspace" data-view={view}>
        <ChatVideoAnnotationSaveNotice
          api={api}
          language={language}
          visibleConversationId={
            renderedView === 'generate' &&
            activeItem?.kind === 'chat' &&
            !runtime.settingsOpen &&
            !runtime.newTaskDialogOpen
              ? activeItem.id
              : undefined
          }
          navigationKey={JSON.stringify([
            view,
            activeItem?.id,
            renderedView,
            runtime.settingsOpen,
            runtime.newTaskDialogOpen,
          ])}
          onSession={runtime.setSession}
          onWorkspace={() => runtime.setView('workspace')}
        />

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
              snapshot: creativeSnapshot, state: projectReadState, onRefresh: refreshCreativeSnapshot, onMove: moveTaskToProject,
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
            onOpenChatTextRecords={(id, opener) => { textRecordsOpener.current = opener; setTextRecordsId(id) }}
            onSelectItem={async id=>{await selectTask(id)}}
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
                        {...(assistantCanvasScope?{assistantSelectionScope:assistantCanvasScope,onAttachAssistantSelection:(reference:CreativeInputReference)=>adoptCanvasAttachment.current?.({scope:assistantCanvasScope,reference})??false,onAttachAssistantSelections:(references:readonly CreativeInputReference[])=>adoptCanvasAttachment.current?.({scope:assistantCanvasScope,references})??false}:{})}
                        onAssistantSelectionBarrierChange={setSelectionBarrier}
                        assistantAction={<button type="button" className="creative-canvas-dock-toggle" ref={assistantToggle} aria-expanded={assistantDockOpen} aria-controls={assistantStarted.current?'creative-assistant-surface':undefined} onClick={toggleCanvasAssistant}>
                          {language==='zh'?'创作助手':'Creative assistant'}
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
                        onOpenStoryboard={openStoryboard}
                        onToast={workspaceNotifications.showToast}
                        settings={settings}
                      />
                    </CanvasCommandDeliveryProvider>
                  ) : null}
                  {activeItem?.kind==='chat'&&importedHistory.length?<ImportedChatHistory entries={importedHistory} language={language}/>:null}
                  {activeItem?.kind === 'chat' ? (
                    <GenerateView
                      api={api}
                      assets={assets}
                      errorMessage=""
                      onDismissError={runtime.dismissError}
                      groups={groups}
                      imageArtifacts={imageArtifacts}
                      providerRuntimeCatalog={providerRuntimeCatalog}
                      pendingImageReferences={activePendingImageReferences}
                      imageTasks={visibleImageTasks}
                      key={`${activeItem.id}:${directorDraftRefreshes[activeItem.id] ?? ''}`}
                      language={language}
                      onCancelImageTask={cancelImageTask}
                      onCancelTask={cancelTask}
                      onCopy={copyValue}
                      onDeleteImageTask={deleteImageTask}
                      onDeleteTask={deleteTask}
                      onDownloadImageArtifact={downloadImageArtifact}
                      onAddChatResultToCanvas={chatResultCanvasTransfer.open}
                      onDownloadTask={downloadTask}
                      onError={workspaceNotifications.showError}
                      onConsumePendingImageReferences={({ referenceIds }) =>
                        imageReferenceHandoff.consume(activeItem.id, referenceIds)
                      }
                      onImageTaskCreated={upsertCreatedImageTask}
                      onOpenPromptTemplates={setPromptTemplateRequest}
                      onRejectPendingImageReferences={({ referenceIds }) =>
                        imageReferenceHandoff.reject(activeItem.id, referenceIds)
                      }
                      onRefreshAssets={loadAssets}
                      onRefreshTasks={refreshChatTasks}
                      onToast={workspaceNotifications.showToast}
                      tasks={visibleTasks}
                      toastMessage=""
                      workspaceItemId={activeItem.id}
                      initialVideoDraft={activeItem.videoDraft}
                      onVideoDraftChange={(draft) => persistChatDraft(activeItem.id, draft)}
                      initialGenerationMode={chatMode.forChat(activeItem)}
                      onGenerationModeChange={(mode) => chatMode.select(activeItem.id, mode)}
                    />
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
                {textRecordsId ? <ChatTextWorkspace key={textRecordsId} api={api} workspaceItemId={textRecordsId} language={language} onError={reportWorkspaceError} dialog={{ openerRef: textRecordsOpener, onClosed: () => setTextRecordsId(undefined) }} /> : null}
                {assistantStarted.current?<CreativeAssistantDock id="creative-assistant-surface" mode={assistantMode} language={language} onClose={closeCanvasAssistant} onOpenPage={()=>{void actions.selectNavigationView('assistant')}}>
                  <CreativeAssistantWorkspace api={api} language={language} presentation={assistantMode==='dock'?'dock':'page'} visible={assistantMode!=='hidden'} onScopeChange={setAssistantScope} onCanvasAttachmentHandlerChange={registerCanvasAttachment} beforeSubmit={async refs=>{await attachedSelectionBarrier.current?.(refs)}} {...(currentCreativeObject?{currentObject:currentCreativeObject}:{})} {...(creativeLocation?{initialLocation:creativeLocation}: {})} onLocationConsumed={clearAssistantLocation} onError={showError} onPublished={runtime.loadSession} onOpenSettings={()=>actions.openSettings('assistant')} onOpenObject={(kind,id,projectId,target)=>{void api.creative(creativeObjectLocateRequest(kind,id,projectId,target)).then(async response=>{
                  const route=response.result as CreativeNativeTargetRoute & {kind:string;rowId?:string}
                  if(route.kind==='animation')await navigateWorkspace(()=>{setAnimationId(route.id);runtime.setView('animation')})
                  else if(route.kind==='edit_project')await openVideoEditingProject({source:'directory',editProjectId:route.id})
                  else if(route.kind==='storyboard_book'||route.kind==='storyboard')openStoryboard(route.id,route.rowId)
                  else if(route.kind==='director_scene'||route.kind==='director')await openDirector(route.id)
                  else if (route.kind === 'task') {
                    if (!await selectTask(route.id)) return
                    const task = (await api.getSessionState()).workspaceItems.find(item => item.id === route.id)
                    if (!task) throw new Error('The result task is unavailable.')
                    const target = requestCreativeNativeTargetReveal(route, task.kind)
                    if (target === 'text') {
                      textRecordsOpener.current = null
                      setTextRecordsId(task.id)
                    } else if (task.kind === 'chat' && route.media && route.media !== 'text') {
                      chatMode.select(task.id, route.media)
                    }
                    runtime.setView('workspace')
                  }
                  else await navigateWorkspace(()=>runtime.setView(route.kind==='template'?'templates':'assets'))
                }).catch(reportWorkspaceError)}}/>
                </CreativeAssistantDock>:null}
                {renderedView==='animation'?<div className="animation-host"><AnimationWorkspace api={api.animation} language={language} projects={creativeSnapshot?.projects.map(project=>({id:project.id,title:project.value.title,lifecycle:project.value.lifecycle}))??[]} {...(animationId?{initialAnimationId:animationId}:{})} onActiveChange={setAnimationId} onAdopt={async render=>setAdoptingAnimation(render)} onResolveBlocker={resolveAnimationBlocker}/></div>:null}
                {renderedView === 'assets' ? (
                  <AssetLibraryView
                    activeChatWorkspaceItemId={activeItem?.kind === 'chat' ? activeItem.id : undefined}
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
                    onUseImageArtifactAsReference={useImageArtifactAsReference}
                    onUseLocalAssetAsReference={useLocalAssetAsReference}
                  />
                ) : null}
                {renderedView === 'videoEditing' ? (editProjects ?
                  <VideoEditingWorkspace api={editProjects} language={language} assets={assets} canvasReader={editProjectCanvasReader}
                    projectId={editProjectIntent?.editProjectId} backToCanvas={editProjectIntent?.source === 'canvas'}
                    onOpen={id => { void openVideoEditingProject({ source: 'directory', editProjectId: id }).catch(reportWorkspaceError) }}
                    onBack={() => { void leaveEditProject('source') }} onOpenDirectory={() => leaveEditProject('directory')} /> :
                  <div className="loading-pane" role="status">{language === 'zh' ? '视频剪辑服务不可用。' : 'The video editing service is unavailable.'}</div>) : null}
                {renderedView === 'storyboard' ? <StoryboardWorkspace api={api} language={language} catalog={providerRuntimeCatalog} location={storyboardLocation} onActiveChange={setActiveStoryboardId} targets={runtime.session?.workspaceItems.filter(item => item.kind === 'canvas') ?? []} onOpenCanvas={actions.openImportedCanvas} /> : null}
                {renderedView === 'director' ? (
                  <DirectorWorkspace
                    api={api}
                    language={language}
                    {...(directorSceneId ? { sceneId: directorSceneId } : {})}
                    onSelectScene={openDirector}
                    onPublished={onDirectorReferencePublished}
                    onOpenTarget={openDirectorReferenceTarget}
                  />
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
          {adoptingAnimation?<AnimationAdoptionDialog api={api} render={adoptingAnimation} language={language} workspaceItems={runtime.session?.workspaceItems??[]} onClose={()=>setAdoptingAnimation(undefined)} onAdopted={onAnimationAdopted}/>:null}
        </div>
      </section>
    </DirectorNavigationProvider>
    </VideoEditingNavigation.Provider>
  )
}
