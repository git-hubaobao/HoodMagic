import { Sparkles } from 'lucide-react'
import type { CanvasIntentReceipt } from '../../../../shared/creative/canvasIntent'
import { ProjectHome } from './ProjectHome'
import { LegacyMigrationDialog } from './LegacyMigrationDialog'
import { creativeLinkTarget } from './creativeObjectNavigation'
import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { creativeErrorMessage } from './creativeErrorMessage'
import { creativeReadinessOwnsRuntimeError } from './creativeRuntimePresentation'
import { creativeBridgeError, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useCreativeReviewLocations } from './useCreativeReviewLocations'
import { CreativeReadinessReader, readCreativeReadinessResult } from './CreativeReadinessReader'
import { ArrowDown, MessageSquare, PanelRight, X } from 'lucide-react'
import type { CreativeInputReference, CreativeMessage, CreativeProject, CreativeQueuedInput, CreativeReadiness, CreativeRequest, CreativeSession, CreativeSnapshot, LocalAssistantSession } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import type { WorkspaceItem } from '@hoodmagic/storage'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { flushWorkspaceNavigation, navigateWorkspace } from '../../app/workspaceNavigation'
import { useModalFocus } from '../../hooks/useModalFocus'
import { CreativeProjectDocument, CreativeProjectPermissions } from './CreativeProjectDocuments'
import { CreativeDecisions } from './CreativeDecisions'
import { CreativeToolApprovals } from './CreativeToolApprovals'
import { CreativeCanvasIntents } from './CreativeCanvasIntents'
import { CreativeComposer, CreativeReadinessCard, CreativeWithdrawnInputCard } from './CreativeComposer'
import { mergeCanvasAssistantSelection } from '../canvas/hooks/canvasAssistantSelection'
import { canvasAgentOwner } from '../canvasAgent/canvasAgentScope'
import type { CanvasAssistantHandoff } from '../canvasAgent/canvasAssistantHandoff'
import { CreativeInputQueue } from './CreativeInputQueue'
import { CreativeInputReferencePreview } from './CreativeInputReferencePreview'
import { importCreativeComposerFiles, mergeCreativeImportedReferences } from './creativeComposerImport'
import { CreativeProjectSidebar } from './CreativeProjectSidebar'
import { CreativeSessionToolList } from './CreativeSessionToolList'
import { CreativeAddMenu } from './CreativeAddMenu'
import { SelectMenu } from '../../components/SelectMenu'
import { TextInputDialog } from '../../components/TextInputDialog'
import { mergeCreativeMessagePages, projectCreativeMessages, projectCreativePendingInputs, projectCreativeTranscriptMessages } from './creativeMessageProjection'
import { CreativeConversationMessages } from './CreativeConversationMessages'
import { CreativeOriginalCanvasRetry } from './CreativeOriginalCanvasRetry'
import { useCreativeConversationEvents } from './useCreativeConversationEvents'
import { ModalSurface } from '../../components/ModalSurface'
import { CreativeProjectExtensions } from './CreativeProjectExtensions'
import { CreativeArtifactCard } from './CreativeArtifactCard'
import { CreativeLifecycleDialog, type CreativeLifecycleMode } from './CreativeLifecycleDialog'
import { CreativeProjectObjectLinks } from './CreativeProjectObjectLinks'
import { CreativeReconciliation } from './CreativeReconciliation'
import { CreativePendingOperations } from './CreativePendingOperations'
import { creativeDraftCanRebase, creativeUiCanAdopt, type CreativeUiStamp } from './CreativeUiAcknowledgement'
import { CreativeNativeContinuations } from './CreativeNativeContinuations'
import { captureCreativeConversationReading, restoreCreativeConversationReading, type CreativeConversationReading } from './CreativeConversationReading'
import { useCreativeReadingAnchor, type CreativePrependReadingAnchor } from './useCreativeReadingAnchor'
import './creative.css'

const empty:CreativeSnapshot={projects:[],sessions:[],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0}
const op=()=>crypto.randomUUID()
const fallbackSession=(project:CreativeProject|undefined,sessions:readonly CreativeSession[])=>project?.value.lifecycle==='active'?sessions.find(candidate=>candidate.value.lifecycle!=='archived'):undefined
export type CreativeAssistantLocation=Readonly<{projectId:string;sessionId?:string;documentId?:string;photoAttachment?:Readonly<{reference:CreativeInputReference;sessionRevision:number}>;canvasAttachment?:CanvasAssistantHandoff}>
export type CreativeAssistantScope = Readonly<{ projectId: string; sessionId: string }>
export type CreativeAssistantCanvasAttachment = Readonly<{ scope: CreativeAssistantScope }> & (Readonly<{ reference: CreativeInputReference }> | Readonly<{ references: readonly CreativeInputReference[] }>)

import { confirmedToolRevision } from './toolConversation'

export function CreativeAssistantWorkspace({api,language,onLocal,onOpenSettings,onError,onPublished,onOpenObject,initialLocation,onLocationConsumed,currentObject,presentation='page',visible=true,reanswerEnabled=false,onScopeChange,onCanvasAttachmentHandlerChange,beforeSubmit,toolTarget,onToolRevision}:Readonly<{
  onLocal?:()=>void;api:VideoToolApi;language:'zh'|'en';items?:readonly WorkspaceItem[];onOpenTask?:(id:string)=>Promise<unknown>;onOpenSettings:()=>void;onError:(message:string)=>void;onPublished:()=>Promise<void>;onOpenObject:CreativeObjectOpener;
  currentObject?:Readonly<{kind:string;id:string}>;initialLocation?:CreativeAssistantLocation;onLocationConsumed?:()=>void
  presentation?:'page'|'dock';visible?:boolean;reanswerEnabled?:boolean
  onScopeChange?:(scope:CreativeAssistantScope|undefined)=>void
  onCanvasAttachmentHandlerChange?:(adopt:((attachment:CreativeAssistantCanvasAttachment)=>boolean)|undefined)=>void
  toolTarget?:import('../../../../shared/creative/contracts').CreativeToolTarget
  onToolRevision?:(sessionId:string,revision:number)=>void
  beforeSubmit?:(references:readonly CreativeInputReference[], queuing:boolean)=>Promise<void>
}>){
  const zh=language==='zh',c=(a:string,b:string)=>zh?a:b
  const locationConsumed = useRef<CreativeAssistantLocation|undefined>(undefined)
  const locating = useRef<CreativeAssistantLocation|undefined>(undefined)
  const latestLocation=useRef(initialLocation)
  latestLocation.current=initialLocation
  const [homeSelected,setHomeSelected]=useState(false)
  const [snapshot,setSnapshot]=useState(empty),[projectId,setProjectId]=useState<string|undefined>(()=>initialLocation?.projectId??localStorage.getItem('creative-project')??sessionStorage.getItem('creative-project')??undefined),[sessionId,setSessionId]=useState<string|undefined>(()=>initialLocation?initialLocation.sessionId:localStorage.getItem('creative-session')??sessionStorage.getItem('creative-session')??undefined)
  const [context,setContext]=useState<'materials'|'tools'|undefined>(),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(''),[draft,setDraft]=useState(''),[dirty,setDirty]=useState(false),[brief,setBrief]=useState('')
  const [canvasReceipts, setCanvasReceipts] = useState<readonly CanvasIntentReceipt[]>([])
  const [readinessSnapshot,setReadiness]=useState<Readonly<{projectId?:string;sessionId?:string;value:CreativeReadiness}>>(),[submittingSessions,setSubmittingSessions]=useState<readonly string[]>([]),[draftContext,setDraftContext]=useState<readonly CreativeInputReference[]>([]),[permissions,setPermissions]=useState<CreativeProject>()
  const [lifecycleMode,setLifecycleMode]=useState<CreativeLifecycleMode>(),lifecycleOpener=useRef<HTMLElement|null>(null)
  const lifecycleEpoch=useRef(0)
  const [historySelection,setHistorySelection]=useState<{projectId:string;sessionId:string}>()
  const deletedSessions=useRef(new Set<string>()),deletedProjects=useRef(new Set<string>())
  const readiness=readinessSnapshot?.projectId===projectId&&readinessSnapshot?.sessionId===sessionId?readinessSnapshot?.value:undefined
  const projectedAnswerEffectIds=readiness?.run.answerEffectOperationIds
  const answerEffectOperationIds=reanswerEnabled&&Array.isArray(projectedAnswerEffectIds)?[...new Set(projectedAnswerEffectIds.filter((id:unknown):id is string=>typeof id==='string'&&id.length>0))]:[]

  const [revealedDocument,setRevealedDocument]=useState<string>()
  const [previewReference,setPreviewReference]=useState<Readonly<{projectId:string;sessionId:string;reference:CreativeInputReference}>>(),previewOpener=useRef<HTMLElement|null>(null)
  const [migrating,setMigrating]=useState(false)
  const [creatingProject,setCreatingProject]=useState(false),projectOpener=useRef<HTMLElement|null>(null)
  const briefBase=useRef({projectId:'',text:''}),briefSavingRef=useRef<Promise<void>|undefined>(undefined),[briefSaving,setBriefSaving]=useState(false),[briefConflict,setBriefConflict]=useState(false)
  const [older,setOlder]=useState<{sessionId:string;items:readonly CreativeMessage[]}>({sessionId:'',items:[]}),[treeOpen,setTreeOpen]=useState(false)
  const [earlierPage,setEarlierPage]=useState<{sessionId:string;captured:CreativeUiStamp;items:readonly CreativeMessage[]}>()
  const [documentLimit,setDocumentLimit]=useState(100),[linkLimit,setLinkLimit]=useState(100)
  const workspaceRoot=useRef<HTMLDivElement>(null),[contextOverlay,setContextOverlay]=useState(true)
  useEffect(()=>{const element=workspaceRoot.current;if(!element)return;const observer=new ResizeObserver(entries=>setContextOverlay((entries[0]?.contentRect.width??0)<=1050));observer.observe(element);return()=>observer.disconnect()},[])
  const [narrowWindow,setNarrow]=useState(()=>window.matchMedia('(max-width:860px)').matches)
  const narrow = presentation === 'dock' || narrowWindow
  useEffect(()=>{if(!visible){setTreeOpen(false);setContext(undefined);setLifecycleMode(undefined);lifecycleEpoch.current++}},[visible])
  const treeDialog=useRef<HTMLDivElement>(null),treeTrigger=useRef<HTMLButtonElement>(null),toolsTrigger=useRef<HTMLButtonElement>(null),headerIdentity=useRef<HTMLDivElement>(null),contextDialog=useRef<HTMLElement>(null),contextOpener=useRef<HTMLElement|null>(null),contextRequest=useRef(0)
  useEffect(()=>{const query=window.matchMedia('(max-width:860px)'),changed=()=>setNarrow(query.matches);query.addEventListener('change',changed);return()=>query.removeEventListener('change',changed)},[])
  useModalFocus({active:narrow&&treeOpen,dialogRef:treeDialog,openerRef:treeTrigger,onClose:()=>setTreeOpen(false)})
  useModalFocus({active:context==='materials'||(contextOverlay&&context==='tools'),dialogRef:contextDialog,openerRef:contextOpener,onClose:()=>openPanel(undefined)})
  useLayoutEffect(()=>{if(context==='tools'&&!contextOverlay)contextDialog.current?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true})},[context,contextOverlay])
  useEffect(()=>()=>{contextRequest.current++},[])

  const latest=useRef({snapshot,sessionId,draft,dirty,projectId,brief,draftContext}),tail=useRef(Promise.resolve()),composing=useRef(false),scroll=useRef<HTMLDivElement>(null),follow=useRef(true),[newActivity,setNewActivity]=useState(false)
  const [awayFromBottom,setAwayFromBottom]=useState(false)
  const updateReadingPosition=()=>{const element=scroll.current;if(!visible||!element||!element.getClientRects().length)return;const atBottom=element.scrollHeight-element.scrollTop-element.clientHeight<64;follow.current=atBottom;setAwayFromBottom(!atBottom);if(atBottom)setNewActivity(false)}
  const returnToBottom=()=>{follow.current=true;setAwayFromBottom(false);setNewActivity(false);scroll.current?.scrollTo({top:scroll.current.scrollHeight})}
  const readingBySession=useRef(new Map<string,CreativeConversationReading>()),pendingReadingRestore=useRef<{sessionId:string;reading:CreativeConversationReading}|null>(null),visibleActivity=useRef<{sessionId?:string;signature:string}>({signature:''})
  const uiEpoch=useRef({selection:0,navigation:0,draft:0,creation:0}),admitting=useRef({send:new Set<string>(),project:false,session:false}),busyCalls=useRef(0),compositionCommit=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),pendingPrepend=useRef<{sessionId:string;selectionEpoch:number;anchor:CreativePrependReadingAnchor}|null>(null)
  const stamp=():CreativeUiStamp=>({projectId:latest.current.projectId,sessionId:latest.current.sessionId,draft:latest.current.draft,selectionEpoch:uiEpoch.current.selection,draftEpoch:uiEpoch.current.draft})
  const editDraft=(text:string)=>{if(latest.current.draft!==text)uiEpoch.current.draft++;latest.current={...latest.current,draft:text,dirty:true};setDraft(text);setDirty(true)}
  const pendingOperations=useRef<CreativePendingOperations|null>(null)
  pendingOperations.current??=new CreativePendingOperations(localStorage)
  latest.current={snapshot,sessionId,draft,dirty,projectId,brief,draftContext}
  const withoutDeleted=(value:CreativeSnapshot):CreativeSnapshot=>({
    ...value,
    projects:value.projects.filter(item=>!deletedProjects.current.has(item.id)),
    sessions:value.sessions.filter(item=>!deletedProjects.current.has(item.projectId??'')&&!deletedSessions.current.has(item.id)),
    tasks:value.tasks.filter(item=>!deletedProjects.current.has(item.projectId??'')),
    documents:value.documents.filter(item=>!deletedProjects.current.has(item.projectId??'')),
    links:value.links.filter(item=>!deletedProjects.current.has(item.projectId??'')),
    work:value.work.filter(item=>!deletedProjects.current.has(item.projectId??'')&&!(typeof item.value.sessionId==='string'&&deletedSessions.current.has(item.value.sessionId))),
    events:value.events.filter(item=>!deletedProjects.current.has(item.projectId??'')&&!(item.sessionId&&deletedSessions.current.has(item.sessionId))),
  })
  const snapshotRead=useRef(0),adoptedSnapshotRead=useRef(0)
  const toolProjectId=toolTarget?initialLocation?.projectId:undefined, agentSessionId=toolTarget?initialLocation?.sessionId:undefined
  const refresh=useCallback(async(expectedScope?:Readonly<{projectId:string;sessionId:string;selectionEpoch:number}>)=>{
    const generation=++snapshotRead.current,previous=latest.current,response=await api.creative({type:'snapshot',afterSequence:previous.snapshot.lastSequence,...(toolProjectId?{projectId:toolProjectId,...(agentSessionId?{agentSessionId}:{})}:{})})
    if(expectedScope&&(latest.current.projectId!==expectedScope.projectId||latest.current.sessionId!==expectedScope.sessionId||uiEpoch.current.selection!==expectedScope.selectionEpoch))return
    if(!response.snapshot)return
    if(generation<adoptedSnapshotRead.current)return latest.current.snapshot
    adoptedSnapshotRead.current=generation
    const fresh=withoutDeleted(response.snapshot)
    const recent=fresh.sessions.find(s=>s.id===previous.sessionId)?.value.messages,prior=previous.snapshot.sessions.find(s=>s.id===previous.sessionId)?.value.messages
    if(previous.sessionId===latest.current.sessionId&&recent&&prior){const retained=new Set(recent.map(message=>message.id)),dropped=prior.filter(message=>!retained.has(message.id));if(dropped.length)setOlder(current=>{if(follow.current&&!current.items.length)return current;if(current.sessionId&&current.sessionId!==previous.sessionId)return current;const items=mergeCreativeMessagePages(current.items,dropped);return{sessionId:previous.sessionId??'',items}})}
    setSnapshot(old=>withoutDeleted({...fresh,lastSequence:Math.max(old.lastSequence,fresh.lastSequence),events:[...old.events,...fresh.events].filter((event,index,all)=>all.findIndex(e=>e.sequence===event.sequence)===index).slice(-1000)}))
    return fresh
  },[api,toolProjectId,agentSessionId])
  const canvasLocation=initialLocation?.canvasAttachment ? initialLocation : undefined
  const [readyCanvasLocation,setReadyCanvasLocation]=useState<CreativeAssistantLocation>()
  useEffect(()=>{
    if(!visible)return
    let live=true
    const navigation=uiEpoch.current.navigation
    void refresh().then(fresh=>{
      if(!live||!canvasLocation)return
      if(!fresh||navigation!==uiEpoch.current.navigation)throw c('会话已变化，请重新附加画板选区。','The conversation changed. Attach the canvas selection again.')
      setReadyCanvasLocation(canvasLocation)
    }).catch(cause=>{
      if(!live)return
      reportError(cause)
      if(canvasLocation&&latestLocation.current===canvasLocation)onLocationConsumed?.()
    })
    const timer=setInterval(()=>void refresh().catch(()=>{}),12000)
    return()=>{live=false;clearInterval(timer);if(compositionCommit.current)clearTimeout(compositionCommit.current)}
  },[refresh,visible,canvasLocation])
  const selectedProject=snapshot.projects.find(p=>p.id===projectId),sessions=snapshot.sessions.filter(s=>s.projectId===projectId&&s.value.role==='primary')
  const explicitSession=sessions.find(s=>s.id===sessionId)
  const historyViewing=!!(historySelection&&historySelection.projectId===projectId&&historySelection.sessionId===sessionId&&explicitSession&&selectedProject&&selectedProject.value.lifecycle!=='trashed'&&(selectedProject.value.lifecycle==='archived'||explicitSession.value.lifecycle==='archived'))
  const project=historyViewing||selectedProject?.value.lifecycle==='active'?selectedProject:undefined
  const session=historyViewing?explicitSession:(explicitSession?.value.lifecycle!=='archived'&&project?explicitSession:undefined)??(toolTarget?undefined:fallbackSession(project,sessions))
  useEffect(()=>{if(historyViewing||toolTarget)return;for(const storage of [localStorage,sessionStorage]){if(projectId)storage.setItem('creative-project',projectId);else storage.removeItem('creative-project');if(sessionId)storage.setItem('creative-session',sessionId);else storage.removeItem('creative-session')}},[projectId,sessionId,historyViewing])
  const scopeProjectId = project?.id
  const scopeSessionId = session && !historyViewing ? session.id : undefined
  useLayoutEffect(()=>{
    if(!toolTarget || !session || session.id!==agentSessionId || session.projectId!==toolProjectId)return
    const revision=confirmedToolRevision(toolTarget,session.value.messages)
    if(revision>toolTarget.revision)onToolRevision?.(session.id,revision)
  },[toolTarget,session,agentSessionId,toolProjectId,onToolRevision])
  useEffect(()=>{
    onScopeChange?.(scopeProjectId && scopeSessionId ? {projectId:scopeProjectId,sessionId:scopeSessionId} : undefined)
  },[scopeProjectId,scopeSessionId,onScopeChange])
  const readingAnchor=useCreativeReadingAnchor(scroll,session?.id)
  useEffect(()=>setPreviewReference(undefined),[projectId,session?.id])
  // Restore the selected chat before the first keystroke can be delivered.
  useLayoutEffect(()=>{if(session&&!dirty){setDraft(session.value.draft);setDraftContext(session.value.draftContext??[])}},[session?.id,session?.value.draft,session?.revision,sessionId,dirty])
  useEffect(()=>{const id=project?.id??'',text=project?.value.brief??'',base=briefBase.current,current=latest.current.brief;if(base.projectId!==id||current===base.text||current===text){briefBase.current={projectId:id,text};latest.current={...latest.current,brief:text};setBrief(text);setBriefConflict(false)}else if(text!==base.text)setBriefConflict(true)},[project?.id,project?.value.brief])
  const reportError=(cause:unknown)=>setError(()=>cause)
  const readinessReads=useMemo(()=>new CreativeReadinessReader(async request=>readCreativeReadinessResult(await api.creative(request))),[api])
  const readinessScope=useRef('')
  const currentReadinessScope=JSON.stringify([projectId,sessionId,project?.value.modelId,session?.value.modelId])
  if(readinessScope.current!==currentReadinessScope){readinessScope.current=currentReadinessScope;readinessReads.invalidate()}
  const refreshReadiness=useCallback(async()=>{const id=latest.current.sessionId,pid=latest.current.projectId,epoch=readinessReads.revision;const status=await readinessReads.read({type:'readiness',...(id?{sessionId:id}:pid?{projectId:pid}:{})});if(epoch===readinessReads.revision&&latest.current.sessionId===id&&latest.current.projectId===pid)setReadiness(status?{...(pid?{projectId:pid}:{}),...(id?{sessionId:id}:{}),value:status}:undefined)},[readinessReads])
  useEffect(()=>()=>readinessReads.invalidate(),[readinessReads])
  useEffect(()=>{if(!visible||historyViewing)return;const changed=()=>{readinessReads.invalidate();void refreshReadiness().catch(reportError)};window.addEventListener('hoodmagic:creative-readiness-changed',changed);return()=>window.removeEventListener('hoodmagic:creative-readiness-changed',changed)},[readinessReads,refreshReadiness,visible,historyViewing])
  const call=async(request:CreativeRequest,scopedError=false)=>{busyCalls.current++;setBusy(true);if(!scopedError)setError('');try{return await pendingOperations.current!.run(request,async retained=>{const response=await api.creative(retained);readinessReads.invalidate();await refresh();await refreshReadiness();return response})}catch(e){if(!scopedError)reportError(e);if(request.type==='runtimeCheck'||request.type==='cancelRuntimeInstall'){readinessReads.invalidate();await refreshReadiness().catch(()=>{})}throw e}finally{busyCalls.current--;setBusy(busyCalls.current>0)}}
  useEffect(()=>{if(!visible)return;setReadiness(undefined);if(historyViewing)return;let live=true,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{await refreshReadiness()}catch(cause){if(live)reportError(cause)}finally{if(live)timer=setTimeout(()=>void poll(),4000)}};void poll();const refreshOnFocus=()=>{void refreshReadiness().catch(reportError)};window.addEventListener('focus',refreshOnFocus);return()=>{live=false;clearTimeout(timer);window.removeEventListener('focus',refreshOnFocus)}},[session?.id,sessionId,projectId,refreshReadiness,visible,historyViewing])
  const conversationEvents=useCreativeConversationEvents(api,session?.id,()=>{if(visible)void refresh().then(refreshReadiness).catch(reportError)},session?.value.messages,project?.id,visible?()=>{void refresh().catch(reportError)}:undefined,deletedSessions.current)
  const sessionActivity=useMemo(()=>{
    const current=new Map<string,'running'|'attention'>()
    for(const event of snapshot.events){
      if(!event.sessionId||event.type!=='conversation_projection'||!event.data||typeof event.data!=='object'||!('type' in event.data)||event.data.type!=='status'||!('state' in event.data))continue
      if(event.data.state==='waiting_user'||event.data.state==='reconciliation_required')current.set(event.sessionId,'attention')
      else if(event.data.state==='running'||event.data.state==='stopping'||event.data.state==='waiting_media')current.set(event.sessionId,'running')
      else current.delete(event.sessionId)
    }
    const state=readiness?.run.state
    if(session?.id&&state){
      if(state==='waiting_user'||state==='reconciliation_required')current.set(session.id,'attention')
      else if(state==='running'||state==='stopping'||state==='waiting_media')current.set(session.id,'running')
      else current.delete(session.id)
    }
    return current
  },[snapshot.events,readiness?.run.state,session?.id])
  const save=useCallback(async()=>{
    const run=async()=>{
      const current=latest.current,capturedContext=current.draftContext,captured:CreativeUiStamp={projectId:current.projectId,sessionId:current.sessionId,draft:current.draft,selectionEpoch:uiEpoch.current.selection,draftEpoch:uiEpoch.current.draft}
      if(!current.dirty||!current.sessionId||composing.current)return
      let base=current.snapshot.sessions.find(s=>s.id===current.sessionId);if(!base)return
      for(let attempt=0;attempt<3;attempt++){
        try{await api.creative({type:'saveSessionDraft',operationId:op(),sessionId:base.id,expectedRevision:base.revision,draft:captured.draft,context:capturedContext})}
        catch(cause){
          const refreshed=(await refresh())?.sessions.find(s=>s.id===base!.id)
          const now:CreativeUiStamp={projectId:latest.current.projectId,sessionId:latest.current.sessionId,draft:latest.current.draft,selectionEpoch:uiEpoch.current.selection,draftEpoch:uiEpoch.current.draft}
          // A lost draft acknowledgement may already have committed. Observing
          // the desired exact text is sufficient; never repeat a model send.
          if(refreshed?.value.draft===captured.draft&&JSON.stringify(refreshed.value.draftContext??[])===JSON.stringify(capturedContext)){if(creativeUiCanAdopt(captured,now))setDirty(false);return}
          if(attempt===2||!creativeDraftCanRebase({captured,current:now,base,refreshed}))throw cause
          base=refreshed!;continue
        }
        await refresh()
        const now:CreativeUiStamp={projectId:latest.current.projectId,sessionId:latest.current.sessionId,draft:latest.current.draft,selectionEpoch:uiEpoch.current.selection,draftEpoch:uiEpoch.current.draft}
        if(creativeUiCanAdopt(captured,now))setDirty(false)
        return
      }
    }
    tail.current=tail.current.catch(()=>{}).then(run);return tail.current
  },[api,refresh])
  const briefConflictError=()=>creativeBridgeError({code:'revision_conflict',messageZh:'简报已在别处更新，当前草稿已保留。请重新载入后再保存。',messageEn:'The brief changed elsewhere. Your draft is preserved. Reload before saving.',retryable:false,scope:'input'})
  const saveBrief=()=>{
    if(briefSavingRef.current)return briefSavingRef.current
    const current=latest.current,p=current.snapshot.projects.find(item=>item.id===current.projectId)
    // The local text belongs to its adopted project. A just-mounted or newly
    // selected project must finish hydration before it can own a dirty brief.
    if(!p||briefBase.current.projectId!==p.id||current.brief===p.value.brief)return Promise.resolve()
    if(composing.current)return Promise.reject(creativeBridgeError({code:'input_composition_active',messageZh:'请先完成输入法编辑。',messageEn:'Finish composing before saving.',retryable:false,scope:'input'}))
    if(briefBase.current.text!==p.value.brief){setBriefConflict(true);return Promise.reject(briefConflictError())}
    setError('');setBriefSaving(true)
    const operation=(async()=>{
      try{
        await api.creative({type:'updateProject',operationId:op(),projectId:p.id,expectedRevision:p.revision,brief:current.brief})
        briefBase.current={projectId:p.id,text:current.brief}
        await refresh()
      }catch(cause){await refresh().catch(()=>{});throw cause}
    })().finally(()=>{if(briefSavingRef.current===operation){briefSavingRef.current=undefined;setBriefSaving(false)}})
    briefSavingRef.current=operation
    return operation
  }
  const reloadBrief=()=>{
    if(briefSavingRef.current)return
    if(composing.current){reportError(creativeBridgeError({code:'input_composition_active',messageZh:'请先完成输入法编辑。',messageEn:'Finish composing before reloading.',retryable:false,scope:'input'}));return}
    const current=latest.current,p=current.snapshot.projects.find(item=>item.id===current.projectId)
    if(!p)return
    briefBase.current={projectId:p.id,text:p.value.brief};latest.current={...current,brief:p.value.brief};setBrief(p.value.brief);setBriefConflict(false);setError('')
  }
  const saveBriefRef=useRef(saveBrief);saveBriefRef.current=saveBrief
  useEffect(()=>workspaceLeaveBarrier.register({id:toolTarget?'creative-tool-'+toolTarget.kind+'-'+toolTarget.id:'creative-assistant',prepare:async()=>{if(composing.current)throw creativeBridgeError({code:'input_composition_active',messageZh:'请先完成输入法编辑。',messageEn:'Finish composing before leaving.',retryable:false,scope:'input'});await save();await saveBriefRef.current()}}),[save,api,zh])
  useEffect(()=>{if(!dirty||composing.current)return;const timer=setTimeout(()=>void save().catch(reportError),650);return()=>clearTimeout(timer)},[draft,draftContext,dirty,save])
  const isCurrentSelection=(nextProjectId:string,nextSessionId?:string)=>{
    const current=latest.current
    if(current.projectId!==nextProjectId)return false
    const candidates=current.snapshot.sessions.filter(value=>value.projectId===nextProjectId&&value.value.role==='primary')
    const target=nextSessionId?candidates.find(value=>value.id===nextSessionId):fallbackSession(latest.current.snapshot.projects.find(value=>value.id===nextProjectId),candidates)
    return!!target&&target.id===current.sessionId
  }
  const applySelection=(nextProjectId:string|undefined,nextSessionId?:string,asHistory=false,force=false)=>{
    if(nextProjectId)setHomeSelected(false)
    if(!force&&!historyViewing&&!asHistory&&nextProjectId&&isCurrentSelection(nextProjectId,nextSessionId)){setTreeOpen(false);return}
    if(session&&session.id===latest.current.sessionId&&!deletedSessions.current.has(session.id)&&!deletedProjects.current.has(session.projectId??''))readingBySession.current.set(session.id,captureCreativeConversationReading(scroll.current,shownMessages,follow.current,newActivity))
    const candidates=latest.current.snapshot.sessions.filter(value=>value.projectId===nextProjectId&&value.value.role==='primary'),next=nextSessionId?candidates.find(value=>value.id===nextSessionId):fallbackSession(latest.current.snapshot.projects.find(value=>value.id===nextProjectId),candidates),saved=next?readingBySession.current.get(next.id):undefined
    pendingReadingRestore.current=next&&saved?{sessionId:next.id,reading:saved}:null
    uiEpoch.current.selection++;uiEpoch.current.draft++;pendingPrepend.current=null;setHistorySelection(asHistory&&nextProjectId&&nextSessionId?{projectId:nextProjectId,sessionId:nextSessionId}:undefined);setProjectId(nextProjectId);setSessionId(nextSessionId??next?.id);setDirty(false);setDraft('');setDraftContext([]);setAwayFromBottom(saved?!saved.follow:false);setNewActivity(saved?.newActivity??false);follow.current=saved?.follow??true;setOlder({sessionId:next?.id??'',items:saved?.items??[]});if(!lifecycleMode||asHistory)setTreeOpen(false);setContext(current=>current==='materials'?undefined:current);setDocumentLimit(100);setLinkLimit(100)
  }
  const select=(nextProjectId:string,nextSessionId?:string)=>{
    const navigation=++uiEpoch.current.navigation
    // Re-selecting the visible session only dismisses its drawer. Preserve its
    // dirty draft, references, history and pending input acknowledgement.
    if(!historyViewing&&isCurrentSelection(nextProjectId,nextSessionId)){setTreeOpen(false);return}
    readingAnchor.cancel()
    const epoch=++uiEpoch.current.selection
    void navigateWorkspace(()=>{if(uiEpoch.current.selection===epoch&&uiEpoch.current.navigation===navigation)applySelection(nextProjectId,nextSessionId)}).catch(reportError)
  }
  useEffect(()=>{
    if(historyViewing||homeSelected)return
    if(toolTarget)return
    if(historySelection)setHistorySelection(undefined)
    if(!project){
      const next=snapshot.projects.find(item=>item.value.lifecycle==='active')
      if(next || projectId&&snapshot!==empty)applySelection(next?.id,undefined,false,true)
    }else if(sessionId&&sessionId!==session?.id){
      applySelection(project.id,session?.id,false,true)
    }else if(session&&!sessionId)setSessionId(session.id)
  },[snapshot,project,projectId,session,sessionId,historyViewing,historySelection,homeSelected])
  const returnHome=()=>{
    if(api.projectFileWindow||toolTarget||!project)return
    const navigation=++uiEpoch.current.navigation,epoch=++uiEpoch.current.selection
    readingAnchor.cancel()
    void navigateWorkspace(()=>{
      if(navigation!==uiEpoch.current.navigation||epoch!==uiEpoch.current.selection)return
      setHomeSelected(true)
      setContext(undefined)
      setError('')
      applySelection(undefined)
    }).catch(reportError)
  }
  const folderRequest=async(request:Extract<CreativeRequest,{type:'createProjectFolder'|'openProjectFolder'|'reopenProjectFolder'|'bindProjectFolder'}>)=>{
    const navigation=++uiEpoch.current.navigation
    return navigateWorkspace(async()=>{
      if(navigation!==uiEpoch.current.navigation)return {result:{cancelled:true}}
      const response=await call(request)
      if(response.error)throw {assistantError:response.error}
      const target=response.result as LocalAssistantSession & {cancelled?:boolean}
      if(target?.cancelled)return response
      if(!target?.projectId||!target.sessionId)throw c('无法打开项目文件夹，请重新选择。','Select the project folder again.')
      if(request.type!=='bindProjectFolder'&&navigation===uiEpoch.current.navigation){
        readingAnchor.cancel()
        applySelection(target.projectId,target.sessionId)
      }
      // Refresh native boards after activation. An unrelated refresh failure must
      // not offer to create a second copy of a project already saved by Main.
      void Promise.resolve().then(onPublished).catch(reportError)
      return response
    })
  }
  const sidebarRequest=async(request:CreativeRequest)=>{
    if(request.type==='openProjectFolder'||request.type==='reopenProjectFolder'||request.type==='bindProjectFolder')return folderRequest(request)
    if(request.type==='revealProjectFolder')return api.creative(request)
    if(request.type==='saveProjectFile'||request.type==='copyProjectFile'||request.type==='openProjectFile'||request.type==='reopenProjectFile')await navigateWorkspace(()=>{})
    const affectsSelection=request.type==='updateSession'&&request.lifecycle==='archived'&&request.sessionId===latest.current.sessionId||
      request.type==='updateProject'&&request.lifecycle!==undefined&&request.lifecycle!=='active'&&request.projectId===latest.current.projectId
    if(affectsSelection){
      await navigateWorkspace(()=>{})
      // Saving the current draft may have advanced its revision.
      const fresh=await refresh()
      const record=request.type==='updateSession'?fresh?.sessions.find(item=>item.id===request.sessionId):request.type==='updateProject'?fresh?.projects.find(item=>item.id===request.projectId):undefined
      if(record&&(request.type==='updateSession'||request.type==='updateProject'))return call({...request,expectedRevision:record.revision})
    }
    return call(request)
  }
  const closeLifecycle=()=>{lifecycleEpoch.current++;setLifecycleMode(undefined)}
  const viewHistory=async(parent:CreativeProject,target:CreativeSession)=>{
    const epoch=lifecycleEpoch.current,navigation=++uiEpoch.current.navigation
    await navigateWorkspace(()=>{})
    await flushWorkspaceNavigation()
    if(epoch!==lifecycleEpoch.current||navigation!==uiEpoch.current.navigation)return
    const current=latest.current.snapshot,p=current.projects.find(item=>item.id===parent.id),s=current.sessions.find(item=>item.id===target.id&&item.projectId===parent.id&&item.value.role==='primary')
    if(!p||p.value.lifecycle==='trashed'||!s||(p.value.lifecycle!=='archived'&&s.value.lifecycle!=='archived'))throw c('该会话已不在归档中。','This chat is no longer archived.')
    readingAnchor.cancel();setContext(undefined);applySelection(parent.id,target.id,true);closeLifecycle()
  }
  const afterPermanentDelete=(target:{projectId:string;sessionId?:string})=>{
    const ids=target.sessionId?[target.sessionId]:latest.current.snapshot.sessions.filter(item=>item.projectId===target.projectId).map(item=>item.id)
    if(!target.sessionId)deletedProjects.current.add(target.projectId)
    for(const id of ids){deletedSessions.current.add(id);readingBySession.current.delete(id)}
    if(pendingReadingRestore.current&&deletedSessions.current.has(pendingReadingRestore.current.sessionId))pendingReadingRestore.current=null
    if(pendingPrepend.current&&deletedSessions.current.has(pendingPrepend.current.sessionId))pendingPrepend.current=null
    setOlder(current=>deletedSessions.current.has(current.sessionId)?{sessionId:'',items:[]}:current)
    setEarlierPage(current=>current&&deletedSessions.current.has(current.sessionId)?undefined:current)
    if((target.sessionId&&latest.current.sessionId===target.sessionId)||(!target.sessionId&&latest.current.projectId===target.projectId)){
      uiEpoch.current.selection++;uiEpoch.current.navigation++;setReadiness(undefined);readinessReads.invalidate();setHistorySelection(undefined);setContext(undefined)
    }
    setSnapshot(current=>withoutDeleted(current))
    if(!target.sessionId)void Promise.resolve().then(onPublished).catch(reportError)
  }
  const create=async(title:string)=>{
    if(admitting.current.project)return
    admitting.current.project=true
    try{
      if(api.projectFileWindow){
        await navigateWorkspace(()=>{})
        await call({type:'createProjectFile',operationId:op(),title})
      }else await folderRequest({type:'createProjectFolder',operationId:op(),title})
    }catch(cause){reportError(cause);throw cause}finally{admitting.current.project=false}
  }
  const createSession=async(parent:CreativeProject|undefined=project)=>{
    if(!parent||admitting.current.session)return
    admitting.current.session=true
    const captured=stamp(),parentId=parent.id
    try{
      await navigateWorkspace(()=>{})
      const response=await call({type:'createSession',operationId:op(),projectId:parentId,title:c('新主会话','New conversation')})
      if(creativeUiCanAdopt(captured,stamp()))applySelection(parentId,(response?.result as {sessionId:string}).sessionId)
    }catch(cause){reportError(cause);throw cause}finally{admitting.current.session=false}
  }
  const inputSubmissionEpoch=useRef(0)
  const [modeOverrides, setModeOverrides] = useState<Record<string, import('../../../../shared/creative/contracts').ProductionMode>>({})
  const productionMode = (session && (modeOverrides[session.id] ?? session.value.productionMode)) || 'generation'
  const send=async()=>{if(!session||!draft.trim()||composing.current||admitting.current.send.has(session.id))return;admitting.current.send.add(session.id);inputSubmissionEpoch.current++;setSubmittingSessions(values=>[...values,session.id]);const captured={...stamp(),sessionId:session.id},text=draft,context=draftContext;try{await beforeSubmit?.(context,readiness?.controls?.canQueue??['running','waiting_tool','waiting_media','queued'].includes(readiness?.run.state??''));if(!creativeUiCanAdopt(captured,stamp()))return;await save();if(!creativeUiCanAdopt(captured,stamp()))return;await call({type:'send',operationId:op(),sessionId:captured.sessionId,text,context,...(toolTarget?{toolTarget}:{productionMode})});if(creativeUiCanAdopt(captured,stamp())){uiEpoch.current.draft++;setDraft('');setDraftContext([]);setDirty(false)}}catch(cause){reportError(cause);throw cause}finally{admitting.current.send.delete(captured.sessionId);setSubmittingSessions(values=>values.filter(id=>id!==captured.sessionId))}}
  const resendMessage = async (messageId: string, text: string) => {
    if (!session) return
    await call({ type: 'send', operationId: op(), sessionId: session.id, editOfMessageId: messageId, text })
  }
  const reanswerMessage = async (sourceTurnId: string) => {
    if (!session || !reanswerEnabled) return
    if (answerEffectOperationIds.length) { await resolvedReviews(); return }
    await call({ type: 'reanswer', operationId: op(), sessionId: session.id, sourceTurnId })
  }
  const shownMessages=mergeCreativeMessagePages(older.sessionId===session?.id?older.items:[],session?.value.messages??[])
  const canContinueAnswer=(sourceAnswerId:string)=>!!session&&shownMessages.some(message=>message.id===sourceAnswerId&&message.role==='assistant'&&message.status==='completed'&&message.turnId)
  const continueAnswer=async(sourceAnswerId:string)=>{
    if(!session||!reanswerEnabled||!canContinueAnswer(sourceAnswerId))return
    if(answerEffectOperationIds.length){await resolvedReviews();return}
    await call({type:'continueAnswer',operationId:op(),sessionId:session.id,sourceAnswerId})
  }
  const restoreWithdrawn=async(input:CreativeQueuedInput)=>{
    const captured=stamp()
    if(composing.current||latest.current.draft||latest.current.draftContext.length)throw c('先保留或清空当前草稿。','Preserve or clear the current draft first.')
    await save()
    if(!creativeUiCanAdopt(captured,stamp()))throw c('当前会话或草稿已变化，请重新选择要取回的输入。','The conversation or draft changed. Choose the input again.')
    const fresh=(await api.creative({type:'snapshot',...(toolProjectId?{projectId:toolProjectId,...(agentSessionId?{agentSessionId}:{})}:{})})).snapshot?.sessions.find(value=>value.id===input.sessionId)
    if(!fresh||!creativeUiCanAdopt(captured,stamp()))throw c('会话已变化，请刷新后取回。','The conversation changed. Refresh before recovering this input.')
    const response=await call({type:'restoreQueuedDraft',operationId:op(),sessionId:input.sessionId,inputOperationId:input.operationId,expectedSessionRevision:fresh.revision,expectedInputRevision:input.revision}),result=response.result as {draft:string;context:readonly CreativeInputReference[]}
    if(creativeUiCanAdopt(captured,stamp())){uiEpoch.current.draft++;setDraft(result.draft);setDraftContext(result.context);setDirty(false)}
  }
  const loadEarlier=async()=>{if(!session)return;const captured=stamp(),id=session.id,response=await api.creative({type:'sessionMessages',sessionId:id,...(shownMessages[0]?{beforeId:shownMessages[0].id}:{}),limit:100}),page=response.result as {items:readonly CreativeMessage[]};if(creativeUiCanAdopt(captured,stamp()))setEarlierPage({sessionId:id,captured,items:page.items})}
  useLayoutEffect(()=>{const pending=pendingPrepend.current;if(!visible||!pending||older.sessionId!==pending.sessionId)return;pendingPrepend.current=null;if(session?.id!==pending.sessionId||uiEpoch.current.selection!==pending.selectionEpoch)return;readingAnchor.restore(pending.anchor)},[visible,older,session?.id])
  useLayoutEffect(()=>{const pending=pendingReadingRestore.current,el=scroll.current;if(!visible||!pending||!el||session?.id!==pending.sessionId)return;pendingReadingRestore.current=null;restoreCreativeConversationReading(el,pending.reading);if(!pending.reading.follow)readingAnchor.retain(pending.reading)},[visible,older,session?.id])
  // A history response may arrive behind another workspace. Wait for visible
  // geometry before capturing the reader's current position and adopting it.
  useLayoutEffect(()=>{if(!visible||!earlierPage)return;setEarlierPage(undefined);const {sessionId:id,captured,items}=earlierPage;if(session?.id!==id||!creativeUiCanAdopt(captured,stamp()))return;const anchor=readingAnchor.capture();if(!anchor)return;pendingPrepend.current={sessionId:id,selectionEpoch:uiEpoch.current.selection,anchor};follow.current=false;setOlder(current=>({sessionId:id,items:mergeCreativeMessagePages(items,current.sessionId===id?current.items:[])}))},[visible,earlierPage,session?.id])
  const control=(action:'pause'|'resume'|'stop'|'takeover'|'release',workItemId?:string,targetId?:string)=>{if(projectId)void call({type:'control',operationId:op(),projectId,scope:targetId?'object':workItemId?'work':'session',...(session?{sessionId:session.id}:{}),action,...(workItemId?{workItemId}:{}),...(targetId?{targetId}:{})}).catch(()=>{})}
  const projectedMessages=projectCreativeMessages(shownMessages,conversationEvents,session?.id??'')
  const pendingInputs=projectCreativePendingInputs(readiness?.queue??[],projectedMessages,conversationEvents,session?.id??'',project?.id??'')
  const messageRows=projectCreativeTranscriptMessages(projectedMessages,pendingInputs,session?.id??'')
  useLayoutEffect(()=>{
    if(!visible)return
    const last=session?.value.messages.at(-1),signature=JSON.stringify([session?.value.messages.length,last?.id,last?.text,conversationEvents.at(-1)?.sequence]),previous=visibleActivity.current
    visibleActivity.current={...(session?{sessionId:session.id}:{}),signature}
    if(previous.sessionId!==session?.id){if(follow.current)scroll.current?.scrollTo({top:scroll.current.scrollHeight});return}
    if(previous.signature===signature)return
    if(follow.current)scroll.current?.scrollTo({top:scroll.current.scrollHeight});else setNewActivity(true)
  },[visible,session?.id,session?.value.messages,conversationEvents])
  useLayoutEffect(()=>{if(visible&&follow.current)scroll.current?.scrollTo({top:scroll.current.scrollHeight})},[visible,presentation,session?.id])
  const changeContext=(value:readonly CreativeInputReference[])=>{uiEpoch.current.draft++;latest.current={...latest.current,draftContext:value,dirty:true};setDraftContext(value);setDirty(true)}
  const adoptCanvasAttachment=(attachment:CreativeAssistantCanvasAttachment)=>{
    if(!visible||toolTarget||!scopeSessionId||composing.current||admitting.current.send.has(scopeSessionId)||
      attachment.scope.projectId!==scopeProjectId||attachment.scope.sessionId!==scopeSessionId||
      latest.current.projectId!==scopeProjectId||latest.current.sessionId!==scopeSessionId){
      setError(c('会话已切换，请重新附加画板选区。','The conversation changed. Attach the canvas selection again.'))
      return false
    }
    // The saved draft can still be hydrating in the render that selects the owner.
    const current=latest.current.dirty ? latest.current.draftContext : session?.value.draftContext??[]
    const references='references' in attachment?attachment.references:[attachment.reference]
    const outcome=mergeCanvasAssistantSelection(current,references,attachment.scope)
    if(outcome.state==='invalid'){
      setError(c('这一批画板选区不再属于当前会话。请重新附加。','This batch no longer belongs to the current conversation. Attach the selection again.'))
      return false
    }
    if(outcome.state==='limit'){
      setError(c('一个草稿最多附加 50 个引用。请移除一些已有引用，再附加这一批。','A draft accepts up to 50 references. Remove existing references before attaching this batch.'))
      return false
    }
    if(outcome.state!=='merged')return false
    if(outcome.references.length!==current.length)changeContext(outcome.references)
    return true
  }
  useLayoutEffect(()=>{
    if(!onCanvasAttachmentHandlerChange || !visible || toolTarget)return
    onCanvasAttachmentHandlerChange(adoptCanvasAttachment)
    return ()=>onCanvasAttachmentHandlerChange(undefined)
  },[onCanvasAttachmentHandlerChange,toolTarget,scopeProjectId,scopeSessionId,session,visible,zh])
  const captureAttachmentScope=()=>{
    const captured=stamp(),submissionEpoch=inputSubmissionEpoch.current
    return ()=>{
      const now=stamp()
      return captured.projectId===now.projectId&&captured.sessionId===now.sessionId&&captured.selectionEpoch===now.selectionEpoch&&submissionEpoch===inputSubmissionEpoch.current
    }
  }
  const adoptImportedReferences=(incoming:readonly CreativeInputReference[])=>{
    const current=latest.current.draftContext
    const result=mergeCreativeImportedReferences(current,incoming)
    if(result.references.length!==current.length)changeContext(result.references)
    return result.overflow
  }
  const importComposerFiles=async(files:readonly File[])=>{
    if(!project||!session)return
    const isCurrent=captureAttachmentScope()
    const result=await importCreativeComposerFiles({api,files,projectId:project.id,isCurrent})
    if(!isCurrent())throw new Error('creative_attachment_scope_changed')
    if(!result)return
    const overflow=adoptImportedReferences(result.refs)
    if(overflow)throw new Error('creative_attachment_limit')
    if(result.incomplete)throw new Error(c('部分附件未能添加；成功的已保留，请到素材库核对原导入任务。','Some attachments were not added. Successful attachments were kept. Check the original import in the library.'))
  }
  const inspectReference=(reference:CreativeInputReference)=>{if(!project||!session)return;previewOpener.current=document.activeElement as HTMLElement;setPreviewReference({projectId:project.id,sessionId:session.id,reference})}
  const useQueueDraft=async(value:Readonly<{text:string;context:readonly CreativeInputReference[]}>)=>{
    if(!session||latest.current.sessionId!==session.id||composing.current||latest.current.draft||latest.current.draftContext.length||admitting.current.send.has(session.id))throw creativeBridgeError({code:'input_draft_conflict',messageZh:'请先保留或清空当前草稿，再取回排队编辑。',messageEn:'Preserve or clear the current draft before recovering the queued edit.',retryable:false,scope:'input'})
    uiEpoch.current.draft++;latest.current={...latest.current,draft:value.text,draftContext:value.context,dirty:true};setDraft(value.text);setDraftContext(value.context);setDirty(true)
  }
  const addContext=async(kind:'file'|'library_entry'|'object'|'extension')=>{
    if(!project||!session||kind!=='file')return
    const id=project.id,isCurrent=captureAttachmentScope()
    let response
    try {
      response=await call({type:'importInputFiles',operationId:op(),projectId:id},true)
    } catch(cause) {
      if(!isCurrent())throw new Error('creative_attachment_scope_changed')
      if(readCreativeBridgeError(cause)?.code==='input_import_pending')throw new Error('creative_attachment_pending')
      throw cause
    }
    const result=response.result as {cancelled?:boolean;refs:readonly CreativeInputReference[];incomplete?:boolean}|undefined
    if(result?.cancelled)return
    if(!isCurrent())throw new Error('creative_attachment_scope_changed')
    if(!result||!Array.isArray(result.refs))throw new Error('creative_attachment_reference_unavailable')
    if(adoptImportedReferences(result.refs))throw new Error('creative_attachment_limit')
    if(result.incomplete)throw new Error('creative_attachment_partial')
  }
  const panelFocus=()=>document.activeElement instanceof HTMLElement&&document.activeElement!==document.body?document.activeElement:null
  const openPanel=(value:'materials'|'tools'|undefined,beforeOpen?:()=>void,origin:HTMLElement|null=panelFocus())=>{
    const request=++contextRequest.current,selection=uiEpoch.current.selection,scope={projectId:latest.current.projectId,sessionId:latest.current.sessionId},previousPanel=contextDialog.current
    void (async()=>{
      let failed=false,failure:unknown
      try{await navigateWorkspace(()=>{})}catch(cause){failed=true;failure=cause}
      // The navigation barrier owns .view-stage's temporary inert lock. Modal
      // activation and its deferred focus return must run only after that lock
      // and any queued navigation have completed.
      await flushWorkspaceNavigation()
      if(request!==contextRequest.current||selection!==uiEpoch.current.selection||scope.projectId!==latest.current.projectId||scope.sessionId!==latest.current.sessionId||!workspaceRoot.current?.isConnected||origin&&!origin.isConnected)return
      const active=panelFocus()
      if(active&&active!==origin&&!previousPanel?.contains(active))return
      if(origin&&!origin.closest('[inert], [hidden], [aria-hidden="true"]'))origin.focus({preventScroll:true})
      if(failed){reportError(failure);return}
      if(value&&!previousPanel?.contains(origin))contextOpener.current=origin
      beforeOpen?.()
      setContext(value)
      if(value===undefined&&previousPanel?.dataset.contextKind==='tools'&&!contextOverlay)(contextOpener.current??toolsTrigger.current)?.focus({preventScroll:true})
    })().catch(reportError)
  }
  const projectInfo=(value:CreativeProject,kind:'materials'|'permissions')=>{const epoch=++uiEpoch.current.selection;if(kind==='materials'){openPanel('materials',()=>{if(value.id!==projectId)applySelection(value.id)});return}void navigateWorkspace(()=>{if(epoch!==uiEpoch.current.selection)return;if(value.id!==projectId)applySelection(value.id);setPermissions(value)}).catch(reportError)}
  const copy=async(text:string)=>{try{await navigator.clipboard.writeText(text)}catch(cause){reportError(cause)}}
  const saveAnswer=async(message:CreativeMessage)=>{if(!project)return;const id=`assistant-answer-${message.id}`,selection=uiEpoch.current.selection,origin=panelFocus(),scope={projectId:latest.current.projectId,sessionId:latest.current.sessionId};if(!snapshot.documents.some(document=>document.id===id&&document.projectId===project.id))await call({type:'saveDocument',operationId:op(),projectId:project.id,documentId:id,expectedRevision:0,title:c('助手创作稿','Assistant draft'),text:message.text});if(selection===uiEpoch.current.selection&&scope.projectId===latest.current.projectId&&scope.sessionId===latest.current.sessionId)openPanel('materials',undefined,origin)}
  const currentWorks=snapshot.work.filter(work=>work.projectId===projectId&&work.value.sessionId===session?.id)
  const decisions=snapshot.documents.filter(document=>document.value.sessionId===session?.id||currentWorks.some(work=>work.id===document.value.workItemId))
  const reviewLocations=useCreativeReviewLocations(api,project?.id,session?.id,snapshot.lastSequence)
  const missingDecisionKey=JSON.stringify(reviewLocations.items.filter(item=>item.kind==='decision'&&item.pending&&!decisions.some(document=>document.id===item.id&&document.value.kind==='decision')).map(item=>item.id).sort())
  const decisionHydration=useRef<{scope:string;key:string;attempts:number;readVersion:number;active:boolean}>({scope:'',key:'',attempts:0,readVersion:0,active:false})
  useEffect(()=>{
    if(!project||!session||missingDecisionKey==='[]')return
    const scope=JSON.stringify([project.id,session.id]),expectedScope={projectId:project.id,sessionId:session.id,selectionEpoch:uiEpoch.current.selection}
    if(decisionHydration.current.scope!==scope||decisionHydration.current.key!==missingDecisionKey)decisionHydration.current={scope,key:missingDecisionKey,attempts:0,readVersion:0,active:false}
    const current=decisionHydration.current
    // Provenance may reach this Renderer before the slower global snapshot.
    // Coalesce its missing decision documents into one scoped read, retry only
    // after a fresh provenance poll, and leave the ordinary snapshot poll as
    // fallback after three failures. A departed selection cannot adopt it.
    if(current.active||current.attempts>=3||current.readVersion===reviewLocations.readVersion)return
    current.active=true;current.attempts++;current.readVersion=reviewLocations.readVersion
    void refresh(expectedScope).catch(cause=>{if(decisionHydration.current===current&&latest.current.projectId===expectedScope.projectId&&latest.current.sessionId===expectedScope.sessionId&&uiEpoch.current.selection===expectedScope.selectionEpoch)reportError(cause)}).finally(()=>{current.active=false})
  },[project?.id,session?.id,missingDecisionKey,reviewLocations.readVersion,refresh])
  const [visibleReviews,setVisibleReviews]=useState<ReadonlySet<string>>(new Set())
  const reviewScope=JSON.stringify([project?.id,session?.id])
  const [localReviewPhases,setLocalReviewPhases]=useState<{scope:string;values:Readonly<Record<string,string>>}>({scope:'',values:{}})
  const reportReview=useCallback((id:string,phase:string)=>setLocalReviewPhases(prior=>{const values=prior.scope===reviewScope?prior.values:{};return values[id]===phase?prior:{scope:reviewScope,values:{...values,[id]:phase}}}),[reviewScope])
  const reviewItems=reviewLocations.items.map(item=>({...item,pending:item.pending||localReviewPhases.scope===reviewScope&&['submitting','unknown','recorded'].includes(localReviewPhases.values[item.id]??'')}))
  const pendingReviews=reviewItems.filter(item=>item.pending)
  const notifiedReviews = useRef(new Set<string>())
  useEffect(()=>{
    const ids = pendingReviews.map(item=>JSON.stringify([projectId,sessionId,item.kind,item.id]))
    if (ids.some(id=>!notifiedReviews.current.has(id))) window.dispatchEvent(new Event('hoodmagic:review-needed'))
    for (const id of ids) notifiedReviews.current.add(id)
  },[pendingReviews,projectId,sessionId])
  const pendingReviewKey=JSON.stringify(pendingReviews.map(item=>[item.id,item.toolLocation]))
  useEffect(()=>{
    const root=scroll.current;if(!root)return
    const visible = new Set<Element>()
    let observed = new Set<Element>()
    const publish = () => setVisibleReviews(new Set(Array.from(visible, element => (element as HTMLElement).dataset.reviewId!)))
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (observed.has(entry.target) && entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      publish()
    }, { root, threshold: 0.1 })
    // An ordered answer can arrive after the review location. The replacement
    // DOM element must earn visibility independently of its old location.
    const track = () => {
      const current = new Set(root.querySelectorAll('[data-review-id]'))
      let removedVisible = false
      for (const element of observed) {
        if (current.has(element)) continue
        observer.unobserve(element)
        if (visible.delete(element)) removedVisible = true
      }
      for (const element of current) if (!observed.has(element)) observer.observe(element)
      observed = current
      if (removedVisible) publish()
    }
    publish()
    track()
    const changes = new MutationObserver(track)
    changes.observe(root, { childList: true, subtree: true })
    return()=>{changes.disconnect();observer.disconnect()}
  },[pendingReviewKey,session?.id])
  const lastLocatedReview=useRef<{sessionId?:string|undefined;id?:string}>({})
  const locatePending=()=>{
    const last=lastLocatedReview.current.sessionId===session?.id?pendingReviews.findIndex(item=>item.id===lastLocatedReview.current.id):-1
    const item=last<0?(pendingReviews.find(item=>!visibleReviews.has(item.id))??pendingReviews[0]):pendingReviews[(last+1)%pendingReviews.length]
    if(!item)return
    lastLocatedReview.current={sessionId:session?.id,id:item.id}
    const element=document.getElementById(`creative-review-${item.id}`)
    const control=element?.querySelector<HTMLElement>('button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled)')??element
    // A review can be taller than the transcript in a narrow window. Locate
    // the actionable control itself so centering the card cannot clip it.
    readingAnchor.cancel()
    control?.scrollIntoView({block:'center'})
    control?.focus({preventScroll:true})
  }
  const resolvedReviews=async()=>{readinessReads.invalidate();await refresh();await refreshReadiness();await reviewLocations.refresh()}
  const turnReviews=project&&session?reviewItems.map(item=>({id:item.id,turnId:item.turnId,pending:item.pending,...(item.toolLocation?{toolLocation:item.toolLocation}:{}),content:item.kind==='decision'?<CreativeDecisions decisionIds={[item.id]} documents={decisions} projectId={project.id} language={language} onAnswer={input=>api.creative({type:'answerDecision',...input})} onRevise={input=>api.creative({type:'reviseDecision',...input})} onResolveReview={input=>api.creative({type:'resolveDecisionReview',...input})} onAnswered={resolvedReviews}/>:item.kind==='approval'?<CreativeToolApprovals showResolved={!!item.toolLocation} onReviewStateChange={state=>reportReview(item.id,state.phase)} approvalIds={[item.id]} api={api} projectId={project.id} sessionId={session.id} language={language} onResolved={resolvedReviews}/>:<CreativeReconciliation onReviewStateChange={state=>reportReview(item.id,state.phase)} gateIds={[item.id]} api={api} projectId={project.id} sessionId={session.id} workItemIds={currentWorks.map(work=>work.id)} language={language} onResolved={resolvedReviews}/>})):[]
  const openObject:CreativeObjectOpener=(kind,id,parentId,target)=>{if(kind==='document'||kind==='project_document'){const documents=snapshot.documents.filter(document=>document.projectId===parentId&&typeof document.value.text==='string'),index=documents.findIndex(document=>document.id===id);if(index<0){setError(c('项目文档暂不可读，请刷新后重试。','The project document cannot be read. Refresh and try again.'));return}openPanel('materials',()=>{if(parentId&&parentId!==latest.current.projectId)applySelection(parentId);setDocumentLimit(limit=>Math.max(limit,index+1));setRevealedDocument(id)})}else onOpenObject(kind,id,parentId,target)}
  const openHistoryObject:CreativeObjectOpener=(kind,id,parentId,target)=>{
    if(kind==='document'||kind==='project_document'){
      const document=snapshot.documents.find(item=>item.id===id&&item.projectId===parentId)
      if(document&&typeof document.value.text==='string')setHistoryDocument({title:String(document.value.title??c('项目文档','Project document')),text:document.value.text})
      else reportError(c('项目文档暂不可读，请刷新后重试。','The project document cannot be read. Refresh and try again.'))
    }else onOpenObject(kind,id,parentId,target)
  }
  const [historyDocument,setHistoryDocument]=useState<{title:string;text:string}>()
  useEffect(()=>setHistoryDocument(undefined),[projectId,session?.id])
  useEffect(()=>{
    const requestedLocation=initialLocation
    if(!requestedLocation||locationConsumed.current===requestedLocation)return
    const canvas=requestedLocation.canvasAttachment
    if(canvas){
      if(!visible||readyCanvasLocation!==requestedLocation)return
      const owner=canvasAgentOwner(snapshot,canvas.references[0]?.workItemId)
      if(toolTarget||!owner||owner.task.id!==canvas.taskId||owner.projectId!==requestedLocation.projectId||owner.session.id!==requestedLocation.sessionId){
        locationConsumed.current=requestedLocation
        reportError(c('画板所属会话已变化，请重新附加选区。','The board conversation changed. Attach the selection again.'))
        onLocationConsumed?.()
        return
      }
    }
    if(!snapshot.projects.some(value=>value.id===requestedLocation.projectId))return
    // A hidden assistant may still show a pre-navigation session snapshot.
    const requestedSession = snapshot.sessions.find(value => value.id === requestedLocation.sessionId)
    if (requestedLocation.photoAttachment && requestedSession && requestedSession.revision < requestedLocation.photoAttachment.sessionRevision) return
    if(!snapshot.projects.some(value=>value.id===requestedLocation.projectId&&value.value.lifecycle==='active')||requestedLocation.sessionId&&!snapshot.sessions.some(value=>value.id===requestedLocation.sessionId&&value.projectId===requestedLocation.projectId&&value.value.role==='primary'&&value.value.lifecycle!=='archived')){
      locationConsumed.current=requestedLocation
      reportError(c('指定会话不属于当前项目或已不可用。','The requested conversation does not belong to this project or is unavailable.'))
      onLocationConsumed?.()
      return
    }
    if(projectId!==requestedLocation.projectId||requestedLocation.sessionId&&session?.id!==requestedLocation.sessionId){
      if(locating.current===requestedLocation)return
      locating.current=requestedLocation
      const navigation=++uiEpoch.current.navigation
      void navigateWorkspace(()=>{
        if(latestLocation.current===requestedLocation&&uiEpoch.current.navigation===navigation)applySelection(requestedLocation.projectId,requestedLocation.sessionId)
      }).catch(cause=>{reportError(cause);locationConsumed.current=requestedLocation;if(latestLocation.current===requestedLocation)onLocationConsumed?.()})
      return
    }
    if(session&&sessionId!==session.id)return
    locationConsumed.current=requestedLocation
    if(canvas&&requestedLocation.sessionId){
      adoptCanvasAttachment({scope:{projectId:requestedLocation.projectId,sessionId:requestedLocation.sessionId},references:canvas.references})
      onLocationConsumed?.()
      return
    }
    const photo = requestedLocation.photoAttachment?.reference
    if (photo) {
      if (!visible || historyViewing || !session || session.id !== requestedLocation.sessionId || session.projectId !== requestedLocation.projectId ||
        photo.kind !== 'object' || photo.objectKind !== 'photocraft' || currentObject?.kind !== 'photocraft' || currentObject.id !== photo.id || admitting.current.send.has(session.id)) {
        reportError(c('图片尚未附加，请在目标会话选择「＋ → 附加当前作品」。', 'Image not attached. Choose Add → Attach current work in the target conversation.'))
      } else {
        // Hydration may have queued the saved draft in this same render. Merge
        // with the exact target session, preserving all other references.
        const existing = latest.current.dirty ? latest.current.draftContext : session.value.draftContext ?? []
        const previous = existing.findIndex(ref => ref.kind === 'object' && ref.objectKind === 'photocraft' && ref.id === photo.id)
        if (previous >= 0) changeContext(existing.map((ref, index) => index === previous ? photo : ref))
        else if (existing.length >= 50) reportError(c('草稿已附加 50 个引用。请移除一个，再点「＋ → 附加当前作品」。', 'The draft has 50 references. Remove one, then choose Add → Attach current work.'))
        else changeContext([...existing, photo])
      }
    }
    if(requestedLocation.documentId){const documents=snapshot.documents.filter(document=>document.projectId===requestedLocation.projectId&&typeof document.value.text==='string'),index=documents.findIndex(document=>document.id===requestedLocation.documentId);if(index>=0)openPanel('materials',()=>{setDocumentLimit(limit=>Math.max(limit,index+1));setRevealedDocument(requestedLocation.documentId)},panelFocus()??headerIdentity.current);else setError(c('项目文档暂不可读，请刷新后重试。','The project document cannot be read. Refresh and try again.'))}
    onLocationConsumed?.()
  },[initialLocation,readyCanvasLocation,snapshot,projectId,session?.id,sessionId,onLocationConsumed,visible,historyViewing,currentObject])
  useEffect(()=>{if(context!=='materials'||!revealedDocument)return;const frame=requestAnimationFrame(()=>{const element=[...contextDialog.current?.querySelectorAll<HTMLElement>('[data-document-id]')??[]].find(element=>element.dataset.documentId===revealedDocument);element?.scrollIntoView({block:'center'});element?.focus({preventScroll:true})});return()=>cancelAnimationFrame(frame)},[context,revealedDocument,documentLimit])
  const newProject=()=>{projectOpener.current=document.activeElement as HTMLElement;setCreatingProject(true)}
  const startLocalAssistant=async()=>{
    if(api.projectFileWindow||toolTarget||admitting.current.session||busy)return
    admitting.current.session=true
    const navigation=++uiEpoch.current.navigation
    try{
      await navigateWorkspace(()=>{})
      if(navigation!==uiEpoch.current.navigation)return
      const response=await call({type:'startLocalAssistant',operationId:op()})
      const target=response.result as LocalAssistantSession|undefined
      if(!target?.projectId||!target.sessionId)throw response.error?{assistantError:response.error}:new Error('Missing local conversation')
      if(navigation===uiEpoch.current.navigation)applySelection(target.projectId,target.sessionId)
    }finally{admitting.current.session=false}
  }
  const newChat=()=>{
    if(project?.value.lifecycle==='active')void createSession(project).catch(reportError)
    else void startLocalAssistant().catch(reportError)
  }
  const projectChoice=<SelectMenu className="media-composer__choice creative-composer-project" appearance="text" ariaLabel={c('会话项目','Chat project')} searchLabel={c('搜索项目','Search projects')} value={project?.id??''} displayValue={project?.value.title??c('选择项目','Choose project')} options={[...snapshot.projects.filter(item=>item.value.lifecycle==='active').map(item=>({value:item.id,label:item.value.title})),{value:'__create_project__',label:c('新建项目…','New project…')}]} onChange={id=>{if(id==='__create_project__'){newProject()}else select(id)}}/>
  const sidebar=<CreativeProjectSidebar onHome={returnHome} projectFileWindow={api.projectFileWindow} onCreateFile={newProject} snapshot={snapshot} projectId={projectId} sessionId={session?.id} language={language} busy={busy} sessionActivity={sessionActivity} request={sidebarRequest} onSelect={select} onNewChat={newChat} onCreate={create} onCreateSession={createSession} onProjectInfo={projectInfo} onOpenLifecycle={(mode,opener)=>{lifecycleOpener.current=opener;lifecycleEpoch.current++;setLifecycleMode(mode)}} onOpenSettings={onOpenSettings} onImport={()=>setMigrating(true)} onError={reportError}/>
  return <div className="creative-workspace" ref={workspaceRoot} data-testid="creative-assistant" data-presentation={presentation} data-session-id={session?.id}>
    {!toolTarget && <div className="creative-tree-container" data-open={treeOpen} ref={treeDialog} {...(narrow&&treeOpen?{role:'dialog','aria-modal':true,'aria-label':c('项目与会话','Projects and chats')}: {})}>{narrow&&treeOpen?<button className="creative-tree-backdrop" type="button" aria-label={c('关闭项目栏','Close projects')} onClick={()=>setTreeOpen(false)}/>:null}{sidebar}</div>}
    <section className="creative-conversation" data-empty={!messageRows.length?'true':'false'}>
      <header className="creative-header">{!toolTarget && <button type="button" className="creative-tree-toggle" ref={treeTrigger} title={c('项目与会话','Projects and chats')} aria-label={c('项目与会话','Projects and chats')} aria-expanded={treeOpen} onClick={()=>setTreeOpen(value=>!value)}><MessageSquare size={18}/></button>}<div ref={headerIdentity} tabIndex={-1}>{!toolTarget && <><small>{project?.value.title??c('创作助手','Creative Assistant')}</small><strong>{session?.value.title??c('新会话','New chat')}</strong></>}{historyViewing?<small>{c('归档历史 · 只读','Archived history · Read only')}</small>:null}</div>{session&&!historyViewing?<button type="button" ref={toolsTrigger} aria-label={c('任务面板','Task panel')} aria-expanded={context==='tools'} onClick={()=>openPanel(context==='tools'?undefined:'tools')}><PanelRight size={17}/>{context!=='tools' && <span>{c('任务面板','Task panel')}</span>}</button>:null}</header>
      {!project?api.projectFileWindow||toolTarget?<output>{c('正在读取工程…','Opening project…')}</output>:<ProjectHome request={sidebarRequest} start={newChat} starting={busy} startError={error?creativeErrorMessage(error,language):''} api={api} zh={zh} create={newProject} local={onLocal} migrate={()=>setMigrating(true)} dialogOpen={creatingProject}/>:<>
        <div className="creative-messages" ref={scroll} onScroll={updateReadingPosition}>
          {!historyViewing?<CreativeReadinessCard readiness={readiness} language={language} busy={busy} onAction={call} onOpenSettings={onOpenSettings}/>:null}
          {session&&(session.value.messageCount??session.value.messages.length)>shownMessages.length?<button type="button" onClick={()=>{void loadEarlier().catch(reportError)}}>{c('加载更早消息','Load earlier messages')}</button>:null}
          {visible && session && !historyViewing ? <CreativeOriginalCanvasRetry key={`${project.id}:${session.id}`} api={api} projectId={project.id} sessionId={session.id} language={language} receiptSequence={conversationEvents.at(-1)?.sequence??0} onApplied={async()=>{await refresh();await refreshReadiness()}} /> : null}
          {session&&!historyViewing&&answerEffectOperationIds.length?<details className="creative-withdrawn-inputs" data-answer-effect-receipts="" key={`answer-effects:${project.id}:${session.id}`}>
            <summary>{c('原操作尚未返回最终回执','Original operations awaiting a final receipt')} ({answerEffectOperationIds.length})</summary>
            <p>{c('此时重答或续写只核对回执，不会再发起模型请求。','Re-answer and continue writing only check receipts until the original operations settle.')}</p>
            <ul>{answerEffectOperationIds.map(id=><li key={id}><code>{id}</code></li>)}</ul>
            <button type="button" onClick={()=>{void resolvedReviews().catch(reportError)}}>{c('核对原操作','Check original operations')}</button>
          </details>:null}
          {session && !historyViewing && !toolTarget && !messageRows.length && !pendingInputs.length &&
            <div className="creative-project-question">
              <Sparkles size={36} strokeWidth={1.4} aria-hidden/>
              <h2>{zh?'我们在 ':'What should we create in '}<span>{project.value.title}</span>{zh?' 中创作什么？':'?'}</h2>
            </div>}
          <CreativeConversationMessages compactExecution={!toolTarget || toolTarget.kind==='animation'} key={`transcript:${project.id}:${session?.id ?? ''}`} {...(!historyViewing&&!toolTarget?{onResend:resendMessage}:{})} {...(reanswerEnabled&&!historyViewing?{onReanswer:reanswerMessage,onContinueAnswer:continueAnswer,canContinueAnswer}:{})} actionsBusy={busy} turnReviews={historyViewing?[]:turnReviews} messages={messageRows} events={conversationEvents} sessionId={session?.id??''} projectId={project.id} {...(!historyViewing&&session&&readiness?.run.turnId?{execution:{sessionId:session.id,...readiness.run,turnId:readiness.run.turnId}}:{})} api={api} language={language} onCopy={text=>{void copy(text)}} {...(!historyViewing?{onSave:(message:CreativeMessage)=>{void saveAnswer(message).catch(()=>{})}}:{})} onOpen={historyViewing?openHistoryObject:openObject} onPreviewReference={inspectReference}/>
          {session&&!historyViewing?<CreativeNativeContinuations key={`continuations:${project.id}:${session.id}`} api={api} projectId={project.id} sessionId={session.id} refreshVersion={snapshot.lastSequence} language={language} onOpen={openObject}/>:null}
          {!historyViewing&&readiness?.withdrawnInputs?.length?<details className="creative-withdrawn-inputs" key={`withdrawn:${project.id}:${session?.id ?? ''}`}><summary>{c('已撤回与取消的输入','Withdrawn and cancelled inputs')} ({readiness.withdrawnInputs.length})</summary>{readiness.withdrawnInputs.map(input=><CreativeWithdrawnInputCard key={input.operationId} input={input} language={language} disabled={!!draft||!!draftContext.length||submittingSessions.includes(input.sessionId)||session?.value.lifecycle==='archived'} onRestore={restoreWithdrawn}/>)}</details>:null}
        </div>
        {(awayFromBottom||newActivity)?<div className="creative-scroll-shortcut"><button className="creative-return-bottom" type="button" aria-label={newActivity?c('查看新回复并返回底部','View new replies and scroll to bottom'):c('返回底部','Scroll to bottom')} title={c('返回底部','Scroll to bottom')} data-new-activity={newActivity||undefined} onClick={returnToBottom}><ArrowDown size={18}/>{newActivity?<span className="creative-new-activity-dot" aria-hidden="true"/>:null}</button></div>:null}
        {context!=='materials'&&error&&!creativeReadinessOwnsRuntimeError(error,readiness)?<div role="alert" className="creative-error">{creativeErrorMessage(error,language)}<button type="button" aria-label={c('关闭错误提示','Dismiss error')} onClick={()=>setError('')}><X size={14}/></button></div>:null}
        {session&&!historyViewing?<div className="creative-composer-dock">
          {pendingReviews.some(item=>!visibleReviews.has(item.id))?<button className="creative-pending-shortcut" type="button" onClick={locatePending}>{c('查看待办','View requests')} ({pendingReviews.length})</button>:null}
          <CreativeInputQueue key={`queue:${project.id}:${session.id}`} sessionId={session.id} inputs={pendingInputs} language={language} request={api.creative} onChanged={async()=>{readinessReads.invalidate();await refresh();await refreshReadiness()}} onPreviewReference={inspectReference} onUseDraft={useQueueDraft} draftRecoveryDisabled={!!draft||!!draftContext.length||submittingSessions.includes(session.id)||session.value.lifecycle==='archived'}/>
          {!toolTarget && visible && project.value.lifecycle === 'active' && session.value.lifecycle !== 'archived' ? <CreativeCanvasIntents onReceipts={setCanvasReceipts} key={`canvas:${project.id}:${session.id}`} api={api} projectId={project.id} sessionId={session.id} sessions={sessions} tasks={snapshot.tasks} language={language} messages={scroll} draft={draft} attached={draftContext.length > 0} busy={busy || submittingSessions.includes(session.id)} onOpen={openObject}/> : null}
          <CreativeComposer {...(toolTarget?{toolKind:toolTarget.kind}:{productionMode,onProductionMode:(mode:import('../../../../shared/creative/contracts').ProductionMode)=>setModeOverrides(previous=>({...previous,[session.id]:mode}))})} addSlot={pickFiles=><CreativeAddMenu key={session.id} {...(currentObject?{currentObject}:{})} projectId={project.id} sessionId={session.id} language={language} selected={draftContext} request={api.creative} onChoose={reference=>{if(adoptImportedReferences([reference]))reportError(c('一个草稿最多附加 50 个引用。请先移除一个已有引用。','A draft can hold up to 50 references. Remove an existing reference first.'))}} onFile={pickFiles}/>} projectSlot={api.projectFileWindow||toolTarget?null:projectChoice} session={session} readiness={readiness} draft={draft} language={language} busy={submittingSessions.includes(session.id)} submitting={submittingSessions.includes(session.id)} context={draftContext} onRemoveContext={index=>changeContext(draftContext.filter((_,item)=>item!==index))} onPreviewReference={inspectReference} onDraft={editDraft} onSend={send} onModel={modelId=>{void call({type:'updateSession',operationId:op(),sessionId:session.id,expectedRevision:session.revision,modelId}).catch(()=>{})}} onAdd={addContext} onImportFiles={importComposerFiles} onControl={action=>control(action)} onOpenSettings={onOpenSettings} onComposition={(active,text)=>{composing.current=active;if(compositionCommit.current)clearTimeout(compositionCommit.current);if(!active&&text!==undefined){editDraft(text);compositionCommit.current=setTimeout(()=>{void save().catch(reportError)},0)}}}/>
        </div>:null}
      </>}
    </section>
    {context==='tools'&&project&&session?<aside className="creative-context" data-context-kind="tools" ref={contextDialog} aria-label={c('任务面板','Task panel')} {...(contextOverlay?{role:'dialog','aria-modal':true}: {})} onKeyDown={event=>{if(!contextOverlay&&event.key==='Escape'&&!event.defaultPrevented&&!event.nativeEvent.isComposing&&event.keyCode!==229){event.preventDefault();event.stopPropagation();openPanel(undefined)}}}>
      <header className="creative-context-header"><strong>{c('任务面板','Task panel')}</strong><button type="button" className="icon-button" aria-label={c('关闭','Close')} onClick={()=>openPanel(undefined)}><X size={16}/></button></header>
      <CreativeSessionToolList activity={{
        run: readiness?.run, messages: messageRows, queue: pendingInputs, work: currentWorks,
        onControl: control, onPreview: inspectReference, links: snapshot.links.filter(link=>link.projectId===project.id && link.value.origin!=='toolbox' && !link.value.createdBySessionId),
        receipts: canvasReceipts.filter(row => row.projectId === project.id && row.sessionId === session.id),
      }} key={`${project.id}:${session.id}`} api={api} projectId={project.id} sessionId={session.id} sequence={`${snapshot.lastSequence}:${conversationEvents.at(-1)?.sequence??0}`} language={language} onOpen={openObject}/>
    </aside>:null}
    {context==='materials'&&project?<div className="modal-surface-backdrop creative-dialog-backdrop creative-project-details-backdrop"><aside className="modal-surface creative-dialog creative-project-details" role="dialog" aria-modal="true" aria-label={c('项目资料','Project materials')} tabIndex={-1} data-context-kind="materials" ref={contextDialog}>
      <header className="creative-context-header"><strong>{c('项目资料','Project materials')} · {project.value.title}</strong><button type="button" className="icon-button" aria-label={c('关闭','Close')} onClick={()=>openPanel(undefined)}><X size={16}/></button></header>
      <div className="creative-context-body">
        {error&&!creativeReadinessOwnsRuntimeError(error,readiness)?<div role="alert" className="creative-error">{creativeErrorMessage(error,language)}<button type="button" aria-label={c('关闭错误提示','Dismiss error')} onClick={()=>setError('')}><X size={14}/></button></div>:null}
          <section className="creative-project-panel-section"><div className="field creative-project-panel-field"><label htmlFor="creative-project-brief">{c('创作简报','Brief')}</label><textarea id="creative-project-brief" value={brief} readOnly={briefSaving} aria-busy={briefSaving} onChange={event=>{if(!briefSavingRef.current){latest.current={...latest.current,brief:event.target.value};setBrief(event.target.value)}}} onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}/></div><div className="creative-project-panel-actions"><button type="button" className="primary-button compact-primary" disabled={busy||briefSaving||briefConflict||brief===project.value.brief} onClick={()=>{void saveBrief().catch(reportError)}}>{briefSaving?c('正在保存…','Saving…'):c('保存简报','Save brief')}</button>{briefConflict?<><span role="alert">{c('简报已更新，草稿已保留。','The brief changed. Your draft is preserved.')}</span><button type="button" className="ghost-button" disabled={briefSaving} onClick={reloadBrief}>{c('重新载入','Reload')}</button></>:null}</div></section>
          <CreativeProjectObjectLinks api={api} projectId={project.id} language={language} onLinked={async()=>{await refresh()}}/>
          {snapshot.links.filter(link=>link.projectId===project.id).slice(0,linkLimit).map(link=><div className="creative-linked-work" key={link.id}><CreativeArtifactCard api={api} projectId={project.id} target={creativeLinkTarget(link)} language={language} onOpen={openObject}/><button type="button" className="ghost-button" disabled={busy} onClick={()=>{void call({type:'unlinkObject',operationId:op(),projectId:project.id,linkId:link.id,expectedRevision:link.revision}).catch(reportError)}}>{c('移除关联','Remove link')}</button></div>)}
          {snapshot.documents.filter(document=>document.projectId===project.id&&typeof document.value.text==='string').slice(0,documentLimit).map(document=><CreativeProjectDocument key={document.id} api={api} document={document} language={language} onSaved={async()=>{await refresh()}}/>)}
          {snapshot.documents.filter(document=>document.projectId===project.id&&typeof document.value.text==='string').length>documentLimit?<button type="button" className="ghost-button" onClick={()=>setDocumentLimit(value=>value+100)}>{c('加载更多文档','Load more documents')}</button>:null}
        {snapshot.links.filter(link=>link.projectId===project.id).length>linkLimit?<button type="button" className="ghost-button" onClick={()=>setLinkLimit(value=>value+100)}>{c('加载更多作品','Load more work')}</button>:null}
      </div>
    </aside></div>:null}
    {migrating && <LegacyMigrationDialog api={api} language={language} onClose={()=>setMigrating(false)}/>}
    <TextInputDialog open={creatingProject} title={api.projectFileWindow?c('新建旧版工程','New legacy project'):c('新建项目','New project')} label={api.projectFileWindow?c('工程名称','Project name'):c('项目名称','Project name')} initialValue="" submitLabel={api.projectFileWindow?c('创建工程','Create project'):c('选择位置…','Choose location…')} cancelLabel={c('取消','Cancel')} errorMessage={c('项目创建失败，名称已保留。','Project creation failed. The name is preserved.')} openerRef={projectOpener} onSubmit={create} onClose={()=>{setCreatingProject(false)}}/>
    <ModalSurface open={!!permissions} labelledBy="creative-permissions-title" backdropClassName="creative-dialog-backdrop" surfaceClassName="creative-dialog" onClose={()=>{void navigateWorkspace(()=>setPermissions(undefined)).catch(reportError)}}><div className="creative-row"><h2 id="creative-permissions-title">{c('权限与扩展','Permissions & extensions')} · {permissions?.value.title}</h2><button type="button" aria-label={c('关闭','Close')} onClick={()=>{void navigateWorkspace(()=>setPermissions(undefined)).catch(reportError)}}><X size={16}/></button></div>{permissions?<><CreativeProjectPermissions api={api} projectId={permissions.id} language={language}/><CreativeProjectExtensions api={api} projectId={permissions.id} language={language}/></>:null}</ModalSurface>
    <ModalSurface open={!!historyDocument&&historyViewing} portal labelledBy="creative-history-document" backdropClassName="settings-dialog-backdrop" surfaceClassName="settings-dialog" onClose={()=>setHistoryDocument(undefined)}><header className="settings-dialog-header"><h3 id="creative-history-document">{historyDocument?.title}</h3></header><div className="settings-dialog-body creative-history-document-body">{historyDocument?.text}</div><footer className="settings-dialog-footer"><button type="button" className="secondary-button" onClick={()=>setHistoryDocument(undefined)}>{c('关闭','Close')}</button></footer></ModalSurface>
    <CreativeLifecycleDialog mode={lifecycleMode} snapshot={snapshot} language={language} openerRef={lifecycleOpener} request={api.creative} refresh={refresh} onClose={closeLifecycle} onView={viewHistory} onDeleted={afterPermanentDelete}/>
    {previewReference&&previewReference.projectId===project?.id&&previewReference.sessionId===session?.id?<CreativeInputReferencePreview key={JSON.stringify(previewReference)} api={api} projectId={previewReference.projectId} sessionId={previewReference.sessionId} reference={previewReference.reference} language={language} openerRef={previewOpener} onClose={()=>setPreviewReference(undefined)} onOpen={openObject}/>:null}
  </div>
}
