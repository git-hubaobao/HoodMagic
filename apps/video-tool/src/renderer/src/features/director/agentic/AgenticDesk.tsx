import { ToolAgentButton } from '../../creative/ToolAgent'
import './styles/index.css'
import { useLayoutEffect, useState, useSyncExternalStore, useRef } from 'react'
import { ArrowLeft, Save, Undo2, FileInput, History } from 'lucide-react'
import type {DirectorEditorProps} from '../DirectorEditor'
import type {DirectorDocumentController} from '../DirectorDocumentController'
import {DirectorVersionsDialog} from '../DirectorRecoveryPanel'
import {directorText, directorError} from '../directorUi'
import {DirectorDeskShell} from './app/layout/DirectorDeskShell'
import {DirectorCanvas} from './editor/canvas/DirectorCanvas'
import {AnimationTimelinePanel} from './editor/timeline/AnimationTimelinePanel'
import {mountProject,useDirectorStore as store} from './editor/store/directorStore'
import {DeskPicker,DeskWriter} from './DeskPicker'
import {readDeskProject} from '../../../../../shared/workbench/agenticProject'
import {parseModel} from './parseModel'
import { SolidModelButton } from '../SolidModelButton'

type Props = Pick<DirectorEditorProps,'api'|'onBack'|'onOpenScene'|'language'> & {controller:DirectorDocumentController}

export default function AgenticDesk({api,onBack,onOpenScene,controller,language}:Props) {
  const state = useSyncExternalStore(controller.subscribe,controller.getSnapshot)
  const scene = state.scene!
  const t = directorText(language)
  const [mounted,ready] = useState(false)
  const [error,fail] = useState('')
  const [history,versions] = useState(false)
  const [busy,setBusy] = useState(false)
  const live = useRef(false)
  const mode = store(s=>s.viewMode)
  const timeline = store(s=>s.timelinePanelOpen)
  const selected = store(s=>s.project.objects.find(item=>item.id===s.selectedObjectId))
  const undo = store(s=>s.undoStack.length)
  const run = (action:()=>Promise<unknown>|void) => {
    if (busy) return
    setBusy(true)
    fail('')
    void Promise.resolve().then(action).catch(()=>{
      if (!controller.getSnapshot().errorCode) fail(t('操作失败，请检查版本、文件格式和素材是否完整。','Check revision, file format and dependencies.'))
    }).finally(()=>setBusy(false))
  }
  useLayoutEffect(()=>{
    live.current = true
    const getProject = () => controller.getSnapshot().draft!.desk!.project
    mountProject(getProject())
    ready(true)
    const stop = store.subscribe((next,previous)=>{
      if(next.project===previous.project) return
      try {
        const project = readDeskProject(next.project)
        controller.edit(content=>({...content,desk:{...content.desk!,project}}))
      } catch {
        mountProject(getProject())
        fail(t('未能写入，已恢复至最近的有效场景。','Invalid change. Last valid scene restored.'))
      }
    })
    const keys = (event:KeyboardEvent) => {
      if(event.defaultPrevented || !(event.ctrlKey || event.metaKey) || (event.target instanceof Element && event.target.closest('[aria-modal=true]'))) return
      const key=event.key.toLowerCase()
      if(key==='s'){event.preventDefault();run(()=>controller.flush());return}
      if(event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.matches('input,textarea,select'))) return
      const s=store.getState()
      const command = key==='z'?s.undo:key==='c'?s.copySelectedObjects:key==='v'?s.pasteClipboardObjects:null
      if(command){event.preventDefault();command()}
    }
    window.addEventListener('keydown',keys)
    return ()=>{live.current=false;stop();window.removeEventListener('keydown',keys);store.setState(store.getInitialState(),true)}
  },[controller])
  const pick = (kind:'model'|'panorama'|'project'|'library')=>run(async()=>{
    const base=await controller.flush()
    const file=await api.chooseDeskFiles({sceneId:scene.id,expectedRevision:base.revision,kind:kind==='library'?'model':kind})
    if(!live.current || !file) return
    if ('project' in file) {
      for (const asset of file.project.assets) if (asset.sourceType==='model') parseModel(asset.fileName,asset.url,asset.textures)
      const copy=await api.createDirectorScene({operationId:crypto.randomUUID(),title:file.name.slice(0,120),editor:'agentic',project:file.project})
      if(live.current) await onOpenScene(copy.id)
      return
    }
    if (kind!=='panorama') parseModel(file.name,file.url,file.textures)
    store.getState().addImportedAsset({kind:kind==='panorama'?'panorama':'prop',url:file.url,fileName:file.name,
      name:file.name,assetSource:'local',textures:file.textures,addToScene:kind!=='library'})
  })
  const saveLabel = state.saving ? t('保存中','Saving') : state.dirty || state.errorCode ? t('保存','Save') : t('已保存','Saved')
  const conflict = state.errorCode === 'director_revision_conflict' || state.errorCode === 'director_recovery_conflict'
  return <section className="hm-agentic" data-scene-id={scene.id} data-dirty={state.dirty}>
    <div className={'agentic-shell'+(timeline?' is-timeline-open':'')}>
      <header className="top-bar">
        <div className="top-bar-left"><button type="button" aria-label={t('返回','Back')} onClick={()=>run(async()=>{await controller.prepareLeave();await onBack()})}><ArrowLeft size={17}/></button>
          <h1 className="top-bar-title" title={scene.content.title}>{scene.content.title}</h1></div>
        <div className="top-bar-center"><div className="mode-toggle ui-segmented">
          {(['director','camera'] as const).map(m=><button key={m} type="button" aria-pressed={mode===m} className={'mode-toggle-button ui-segmented-item'+(mode===m?' ui-segmented-item-active':'')} onClick={()=>store.getState().setViewMode(m)}>{m==='director'?t('导演视角','Director'):t('机位视角','Camera')}</button>)}
        </div></div>
        <div className="top-bar-actions">
          <SolidModelButton api={api} language={language} disabled={busy || conflict || !mounted}
            selected={selected} onAdd={(model,target) => store.getState().addSolidModel(model,target)} />
          <ToolAgentButton work={{kind:'director_scene',id:scene.id}} revision={()=>controller.getSnapshot().scene?.revision} disabled={busy||conflict}/>
          <button type="button" disabled={busy} aria-label={t('导入 JSON 为新场景','Import JSON as new scene')} title={t('导入 JSON 为新场景','Import JSON as new scene')} onClick={()=>pick('project')}><FileInput size={16}/><span className="desk-action-label">JSON</span></button>
          <button type="button" disabled={!undo} aria-label={t('撤销','Undo')} onClick={()=>store.getState().undo()}><Undo2 size={16}/></button>
          <button type="button" aria-label={t('版本','Versions')} onClick={()=>run(async()=>{await controller.flush();await controller.loadVersions();versions(true)})}><History size={16}/></button>
          <button type="button" disabled={busy} aria-label={saveLabel} title={saveLabel} onClick={()=>run(()=>controller.flush())}><Save size={16}/><span className="desk-action-label">{saveLabel}</span></button>
        </div>
      </header>
      {mounted && <DeskWriter.Provider value={async(format,bytes)=>{
        const base=await controller.flush()
        if (!live.current) return false
        return !(await api.saveDeskMedia({sceneId:scene.id,expectedRevision:base.revision,format,bytes})).cancelled
      }}><DeskPicker.Provider value={pick}><DirectorDeskShell><DirectorCanvas/></DirectorDeskShell><AnimationTimelinePanel/></DeskPicker.Provider></DeskWriter.Provider>}
      {(state.errorCode || error) && <div role="alert" className="desk-error">
        <span>{state.errorCode ? directorError(state.errorCode,language) : error}</span>
        {conflict ? <button type="button" disabled={busy || state.saving} onClick={()=>run(()=>controller.reviewRecovery())}>
          {t('检查冲突副本','Review copies')}
        </button> : state.errorCode ? <button type="button" disabled={busy || state.saving} onClick={()=>run(()=>controller.retryPendingAction())}>
          {t('重试保存','Retry save')}
        </button> : <button type="button" onClick={()=>fail('')}>{t('关闭','Dismiss')}</button>}
      </div>}
    </div>
    {history && <DirectorVersionsDialog state={state} controller={controller} language={language} run={run} onClose={()=>{mountProject(controller.getSnapshot().draft!.desk!.project);versions(false)}}/>}
  </section>
}
