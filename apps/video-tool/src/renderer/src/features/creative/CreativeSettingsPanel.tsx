import { BookOpen, Boxes, Clapperboard, Image, ListVideo, Network, PenLine, RefreshCw, Scissors, Server, Workflow } from 'lucide-react'
import { creativeErrorMessage } from './creativeErrorMessage'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { CreativeAgentModelProbeStatus, CreativeProject, CreativeReadiness, CreativeRequest, CreativeSettings } from '../../../../shared/creative/contracts'
import { MotionToolsSettings } from './MotionToolsSettings'
import type { AnimationEnvironment } from '../../../../shared/animation/contracts'
import { CreativeReadinessReader, readCreativeReadinessResult } from './CreativeReadinessReader'
import { CreativeAssistantSettingsView } from './CreativeAssistantSettingsView'
import { LocalNativeMcpSettings } from './LocalNativeMcpSettings'
import { creativeReadinessOwnsRuntimeError } from './creativeRuntimePresentation'
import { modelMenuLabels } from '../../components/modelMenuLabels'
import { SelectMenu } from '../../components/SelectMenu'
import { CanvasPluginSettings } from '../../components/settings/CanvasPluginSettings'
import { useSettingsDraftSession, useSettingsDraftStatus } from '../../components/settings/SettingsDraftContext'
import './creative.css'
const defaults:CreativeSettings={modelId:'',providerId:'',runtimeExecutable:'',inferenceConcurrency:2,mediaConcurrency:2,generationBudget:20,renderConcurrency:1}
type Installed={id:string;revision:number;value:{kind:'skill'|'mcp';name:string;enabled:boolean;projectIds:readonly string[];version:string;hash:string;source:string;description?:string;uninstalledAt?:string;tools?:readonly {name:string}[];transport?:'stdio'|'http';authMode?:'token'|'oauth';oauth?:{state:'disconnected'|'authorizing'|'connected'|'refresh_due';credentialConfigured:boolean;expiresAt?:string};executable?:string;args?:readonly string[];url?:string;credentialConfigured?:boolean;connectionState?:'connected'|'disconnected';lastError?:string;lastTest?:string}}
export function CreativeSettingsPanel({api,language,section,onError}:Readonly<{api:VideoToolApi;language:'zh'|'en';section:'assistant'|'extensions'|'animation';onError:(message:string)=>void}>){
  const zh=language==='zh',c=(a:string,b:string)=>zh?a:b,session=useSettingsDraftSession(),key=`creative-settings:${section}`
  const cached=useRef(session?.cache<CreativeSettings|undefined>(key,()=>undefined))
  const [saved,setSaved]=useState(defaults),[draft,setDraft]=useState<CreativeSettings>(()=>cached.current??defaults),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[result,setResult]=useState(''),[extensions,setExtensions]=useState<readonly Installed[]>([]),[models,setModels]=useState<readonly {value:string;label:string;group?:string;disabled:boolean}[]>([])
  const [probe,setProbe]=useState<CreativeAgentModelProbeStatus>(),[modelCatalogState,setModelCatalogState]=useState<'loading'|'ready'|'failed'>('loading'),[cancellingRuntime,setCancellingRuntime]=useState(false)
  const [readiness,setReadiness]=useState<CreativeReadiness>(),[environment,setEnvironment]=useState<AnimationEnvironment>(),[projectChoices,setProjectChoices]=useState<readonly CreativeProject[]>([]),[extensionSearch,setExtensionSearch]=useState(''),[scopeOverrides,setScopeOverrides]=useState<Record<string,readonly string[]>>({}),[feedback,setFeedback]=useState('')
  const [editingMcp,setEditingMcp]=useState<{id:string;revision:number}|undefined>(),[clearToken,setClearToken]=useState(false),[mcpFormOpen,setMcpFormOpen]=useState(false)
  const [authMode,setAuthMode]=useState<'token'|'oauth'>('token'),[oauthPending,setOauthPending]=useState<string>()
  const [mcpName,setMcpName]=useState(''),[transport,setTransport]=useState('stdio'),[executable,setExecutable]=useState(''),[args,setArgs]=useState(''),[url,setUrl]=useState(''),[token,setToken]=useState(''),[projects,setProjects]=useState(''),[repository,setRepository]=useState(''),[ref,setRef]=useState(''),[subdirectory,setSubdirectory]=useState('')
  const dirty=JSON.stringify(saved)!==JSON.stringify(draft)||(section==='extensions'&&!!(editingMcp||clearToken||mcpName||token||repository||ref||subdirectory||executable||args||url||transport!=='stdio'||authMode!=='token'||projects!=='')),loaded=useRef(false)
  useSettingsDraftStatus(key,dirty,busy)
  useEffect(()=>{if(loaded.current)session?.put(key,draft)},[draft,session,key])
  const readinessReads=useMemo(()=>new CreativeReadinessReader(async request=>readCreativeReadinessResult(await api.creative(request))),[api])
  const savedModelId=useRef('')
  const readinessTarget=useRef({modelId:draft.modelId,section})
  if(readinessTarget.current.modelId!==draft.modelId||readinessTarget.current.section!==section){readinessReads.invalidate();readinessTarget.current={modelId:draft.modelId,section}}
  const refreshReadiness=async()=>{
    const target={...readinessTarget.current},epoch=readinessReads.revision
    try {
      const override = target.modelId && target.modelId !== savedModelId.current
      const status=await readinessReads.read({type:'readiness',...(override ? {modelId:target.modelId} : {})})
      if(epoch===readinessReads.revision && readinessTarget.current.modelId===target.modelId && readinessTarget.current.section===target.section){
        setReadiness(status)
        if(!status){setModelCatalogState('failed');return}
        const menuLabel = modelMenuLabels(status.models)
        setModels(status.models.map(model=>({
          value:model.modelConfigId, ...menuLabel(model),
          disabled:model.state==='unsupported'||model.state==='unavailable',
        })))
        setModelCatalogState('ready')
      }
      return status
    } catch(error) {
      if(epoch===readinessReads.revision)setModelCatalogState(previous=>previous==='ready'?'ready':'failed')
      throw error
    }
  }
  const run=async(request:CreativeRequest)=>{
    setBusy(true);setFeedback('');readinessReads.invalidate()
    try{
      const response=await api.creative(request);readinessReads.invalidate()
      if(request.type==='saveSettings'||request.type==='testAgentModel'||request.type==='runtimeCheck')window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'))
      setResult(JSON.stringify(response.result,null,2))
      const status=request.type==='testAgentModel'||request.type==='saveSettings'||request.type==='runtimeCheck'?await refresh():undefined
      if(request.type==='runtimeCheck'&&request.action==='check_update'&&status?.runtime.state==='ready'&&status.runtime.updateAvailable===false)setFeedback(c('已是 App 支持的兼容版本。','Already using the App-supported compatible version.'))
      else if(request.type==='testAgentModel')setFeedback(c('模型工具能力测试已完成。','Model tool test completed.'))
      return response.result
    }catch(e){
      const message=creativeErrorMessage(e,language);setResult(message);readinessReads.invalidate()
      const status=section==='assistant'?await refreshReadiness().catch(()=>undefined):undefined
      if(!creativeReadinessOwnsRuntimeError(e,status))onError(message)
      if(section==='extensions')void api.creative({type:'extensions'}).then(response=>setExtensions(response.result as Installed[])).catch(()=>{})
      throw e
    }finally{setBusy(false)}
  }
  const refresh=async()=>{if(section==='extensions'){const [r,snapshot]=await Promise.all([api.creative({type:'extensions'}),api.creative({type:'snapshot'})]);setExtensions(r.result as Installed[]);setProjectChoices(snapshot.snapshot?.projects??[])}else if(section==='animation'){const value=await api.animation.environment();setEnvironment(value);setResult(JSON.stringify(value,null,2))}else{const r=await api.creative({type:'settings'}),value=r.result as {revision:number;settings:CreativeSettings;agentModelProbe?:CreativeAgentModelProbeStatus};setProbe(value.agentModelProbe);savedModelId.current=value.settings.modelId;setSaved(value.settings);if(!loaded.current){const initial=cached.current??value.settings;loaded.current=true;readinessTarget.current={modelId:initial.modelId,section};readinessReads.invalidate();setDraft(initial);session?.put(key,initial)}setRevision(value.revision);return await refreshReadiness()}}
  useEffect(()=>{if(!feedback)return;const timer=setTimeout(()=>setFeedback(''),4000);return()=>clearTimeout(timer)},[feedback])
  useEffect(()=>{void refresh().catch(e=>onError(creativeErrorMessage(e,language)))},[api,section])
  useEffect(()=>{if(section==='assistant'&&loaded.current)void refreshReadiness().catch(()=>{})},[api,section,draft.modelId])
  useEffect(()=>{
    if(section!=='assistant')return
    const changed=()=>{readinessReads.invalidate();void refreshReadiness().catch(()=>{})}
    window.addEventListener('hoodmagic:provider-models-changed',changed)
    return ()=>window.removeEventListener('hoodmagic:provider-models-changed',changed)
  },[section,readinessReads])
  useEffect(()=>{if(section!=='assistant'||(!busy&&!['checking','installing'].includes(readiness?.runtime.state??'')))return;let live=true,timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{await refreshReadiness()}catch{}finally{if(live)timer=setTimeout(()=>void poll(),1000)}};timer=setTimeout(()=>void poll(),1000);return()=>{live=false;clearTimeout(timer)}},[api,section,busy,draft.modelId,readiness?.runtime.state])
  const cancelRuntime=async()=>{if(cancellingRuntime)return;setCancellingRuntime(true);setFeedback('');try{await api.creative({type:'cancelRuntimeInstall'});readinessReads.invalidate();window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'));await refreshReadiness()}catch(e){const status=await refreshReadiness().catch(()=>undefined);if(!creativeReadinessOwnsRuntimeError(e,status))onError(creativeErrorMessage(e,language))}finally{setCancellingRuntime(false)}}
  useEffect(()=>()=>readinessReads.invalidate(),[readinessReads])
  useEffect(()=>{if(!oauthPending)return;const timer=setInterval(()=>{void api.creative({type:'extensions'}).then(r=>setExtensions(r.result as Installed[])).catch(()=>{})},750);return()=>clearInterval(timer)},[api,oauthPending])
  const discardExtensionInput=()=>{setMcpFormOpen(false);setEditingMcp(undefined);setClearToken(false);setMcpName('');setToken('');setRepository('');setRef('');setSubdirectory('');setExecutable('');setArgs('');setUrl('');setTransport('stdio');setAuthMode('token');setProjects('')}
  const connectOAuth=(extension:Installed)=>{setOauthPending(extension.id);void run({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action:'oauth_connect'}).then(refresh).catch(()=>{}).finally(()=>setOauthPending(undefined))}
  const cancelOAuth=(extension:Installed,action:'oauth_cancel'|'oauth_disconnect'='oauth_cancel')=>{void api.creative({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action}).then(refresh).catch(e=>onError(creativeErrorMessage(e,language)))}
  const oauthControls=(extension:Installed)=><><p>{oauthPending===extension.id||extension.value.oauth?.state==='authorizing'?c('OAuth：等待浏览器授权。','OAuth: waiting for browser authorization.'):extension.value.oauth?.state==='connected'?c('OAuth：已连接','OAuth: connected'):extension.value.oauth?.state==='refresh_due'?c('OAuth：待刷新','OAuth: refresh due'):c('OAuth：未连接。','OAuth: disconnected.')}</p><div className="creative-settings-actions">{oauthPending===extension.id||extension.value.oauth?.state==='authorizing'?<><button type="button" onClick={()=>cancelOAuth(extension)}>{c('取消授权','Cancel authorization')}</button><button type="button" onClick={()=>cancelOAuth(extension,'oauth_disconnect')}>{c('断开 OAuth','Disconnect OAuth')}</button></>:<><button type="button" disabled={busy||dirty} onClick={()=>connectOAuth(extension)}>{c('连接 OAuth','Connect OAuth')}</button><button type="button" disabled={busy||dirty||!extension.value.oauth?.credentialConfigured} onClick={()=>void run({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action:'oauth_disconnect'}).then(refresh).catch(()=>{})}>{c('断开 OAuth','Disconnect OAuth')}</button></>}</div></>
  const update=(patch:Partial<CreativeSettings>)=>setDraft(d=>({...d,...patch}))
  const automatic = models.find(model=>!model.disabled)?.value ?? ''
  const effectiveId = draft.modelId === saved.modelId && readiness?.effectiveModel?.source==='settings'
    ? readiness.effectiveModel.modelConfigId
    : draft.modelId || automatic
  const state = readiness?.models.find(model=>model.modelConfigId===effectiveId)?.state
  const modelState = readiness?.effectiveModel?.modelConfigId===effectiveId ? readiness.model.state : state
  const probeState = modelState === 'ready' ? 'passed'
    : modelState === 'missing' || modelState === 'unsupported' ? 'unavailable'
    : modelState ?? (effectiveId === saved.modelId ? probe?.state : undefined) ?? 'untested'
  const save=async()=>{await run({type:'saveSettings',operationId:crypto.randomUUID(),expectedRevision:revision,settings:draft});setSaved(draft);setRevision(revision+1)}
  const [filter,setFilter] = useState('skill')
  const installed = extensions.filter(e=>!e.value.uninstalledAt)
  const matches = installed.filter(e=>e.value.kind===filter && (e.value.name+' '+(e.value.description??'')).toLocaleLowerCase().includes(extensionSearch.trim().toLocaleLowerCase()))
  return <section className="creative-settings"><h2>{section==='assistant'?c('创作助手','Creative Assistant'):section==='extensions'?c('扩展','Extensions'):c('动画环境','Animation environment')}</h2>
    {section==='extensions' && <>
      <div className="addon-bar">
        <div className="addon-tabs" role="group" aria-label={c('扩展类型','Extension type')}>
          {([['skill','Skill'],['plugin',c('插件','Plugins')],['mcp','MCP'],['tools',c('工具','Tools')]] as const).map(([key,label])=>
            <button key={key} type="button" aria-pressed={filter===key} onClick={()=>{setFilter(key);setExtensionSearch('')}}>{label}
              {['skill','mcp'].includes(key)?' '+installed.filter(item=>item.value.kind===key).length:null}</button>)}
        </div>
        {filter!=='tools' && <input type="search" aria-label={c('搜索已安装扩展','Search installed extensions')} placeholder={c('搜索','Search')} value={extensionSearch} onChange={e=>setExtensionSearch(e.target.value)}/>}
        {filter!=='tools' && filter!=='plugin' && <button className="ghost-button" title={c('刷新扩展','Refresh extensions')} aria-label={c('刷新扩展','Refresh extensions')} type="button" disabled={busy} onClick={()=>void refresh().catch(e=>onError(creativeErrorMessage(e,language)))}><RefreshCw size={15}/></button>}
      </div>
      {filter==='tools' && <MotionToolsSettings api={api.animation} language={language}/>}
      {filter==='plugin' && <CanvasPluginSettings api={api} language={language} search={extensionSearch}/>}
    </>}
    {section==='extensions'&&filter==='mcp'?<details className="extension-group"><summary>{c('本机 MCP 接口','Local MCP endpoint')}</summary><LocalNativeMcpSettings api={api} language={language} projects={projectChoices}/></details>:null}
    {section==='assistant'?<CreativeAssistantSettingsView language={language} runtime={readiness?.runtime} draft={draft} effectiveId={effectiveId} busy={busy} cancelling={cancellingRuntime} dirty={dirty} catalogState={modelCatalogState} models={models} onUpdate={update} onSave={()=>void save().catch(()=>{})} onDiscard={()=>setDraft(saved)} onRuntime={action=>void run({type:'runtimeCheck',...(action?{action}:{})}).catch(()=>{})} onCancel={()=>void cancelRuntime()} onTest={()=>void run({type:'testAgentModel',modelId:effectiveId}).catch(()=>{})}/>:null}
    {section==='assistant'?<p data-agent-model-probe-state={probeState} role="status" hidden={!effectiveId || probeState==='untested'}>{probeState==='untested'?null:probeState==='retest_required'?c('工具测试已过期，可直接发送或重新测试','Tool test expired. Send directly or retest'):probeState==='unavailable'?c('模型配置不可用','Model configuration unavailable'):c('模型工具能力已验证','Model tools verified')}</p>:null}
    {section==='extensions' && (filter==='skill'||filter==='mcp')?<>
      <details hidden={filter!=='skill'} className="extension-group"><summary>{c('安装 Skill','Install Skill')}</summary><div className="creative-settings-actions"><button type="button" disabled={busy} onClick={()=>void run({type:'installSkill',operationId:crypto.randomUUID()}).then(refresh).catch(()=>{})}>{c('从目录安装 Skill','Install Skill from folder')}</button></div><details className="creative-advanced"><summary>{c('从仓库添加 Skill','Add Skill from repository')}</summary><label>{c('仓库 HTTPS 地址','Repository HTTPS URL')}<input value={repository} onChange={e=>setRepository(e.target.value)} placeholder="https://github.com/owner/repository"/></label><label>{c('固定 ref / commit','Pinned ref / commit')}<input value={ref} onChange={e=>setRef(e.target.value)}/></label><label>{c('Skill 子目录（可选）','Skill subdirectory (optional)')}<input value={subdirectory} onChange={e=>setSubdirectory(e.target.value)}/></label><button type="button" disabled={busy||!repository||!ref} onClick={()=>void run({type:'installSkill',operationId:crypto.randomUUID(),repository,ref,...(subdirectory?{skillSubdirectory:subdirectory}:{})}).then(()=>{setRepository('');setRef('');setSubdirectory('');return refresh()}).catch(()=>{})}>{c('安装指定版本 Skill','Install pinned Skill')}</button></details></details>
      <details hidden={filter!=='mcp'} className="creative-advanced extension-group" open={mcpFormOpen} onToggle={event=>{setMcpFormOpen(event.currentTarget.open);if(event.currentTarget.open)event.currentTarget.scrollIntoView({block:'nearest'})}}><summary>{editingMcp?c('编辑 MCP','Edit MCP'):c('新增 MCP','Add MCP')}</summary><label>{c('名称','Name')}<input value={mcpName} onChange={e=>setMcpName(e.target.value)}/></label><label>{c('连接方式','Transport')}<SelectMenu value={transport} onChange={setTransport} options={[{value:'stdio',label:c('本地 stdio','Local stdio')},{value:'http',label:'Streamable HTTP'}]}/></label>{transport==='stdio'?<><label>{c('程序完整路径（.exe）','Executable path (.exe)')}<input value={executable} onChange={e=>setExecutable(e.target.value)}/></label><label>{c('参数（每行一个）','Arguments (one per line)')}<textarea value={args} onChange={e=>setArgs(e.target.value)}/></label></>:<><label>URL<input value={url} onChange={e=>setUrl(e.target.value)}/></label><label>{c('认证方式','Authentication')}<SelectMenu value={authMode} onChange={value=>{setAuthMode(value as 'token'|'oauth');setToken('');setClearToken(false)}} options={[{value:'token',label:c('访问令牌','Access token')},{value:'oauth',label:'OAuth 2.0 (PKCE)'}]}/></label>{authMode==='token'?<><label>{c('访问令牌（加密保存）','Access token (encrypted)')}<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)} placeholder={editingMcp?c('留空保留已保存令牌','Leave empty to keep saved token'):''}/></label>{editingMcp?<label><input type="checkbox" checked={clearToken} onChange={event=>setClearToken(event.target.checked)}/>{c('清除已保存令牌','Clear saved token')}</label>:null}</>:<p>{c('保存后连接 OAuth','Save before connecting OAuth')}</p>}</>}<ProjectGrantPicker projects={projectChoices} language={language} value={projects.split(',').map(id=>id.trim()).filter(Boolean)} onChange={value=>setProjects(value.join(','))}/><div className="creative-settings-actions"><button type="button" disabled={busy||!mcpName} onClick={()=>void run({type:'configureMcp',operationId:crypto.randomUUID(),...(editingMcp?{id:editingMcp.id,expectedRevision:editingMcp.revision}:{}),name:mcpName,transport:transport as 'stdio'|'http',...(transport==='stdio'?{executable,args:args.split('\n').filter(Boolean)}:{url,authMode,...(authMode==='token'?(clearToken?{token:''}:token?{token}:{}):{})}),projectIds:projects.split(',').map(p=>p.trim()).filter(Boolean)}).then(()=>{discardExtensionInput();return refresh()}).catch(()=>{})}>{c('保存 MCP 配置','Save MCP configuration')}</button><button type="button" onClick={discardExtensionInput}>{c('放弃输入','Discard input')}</button></div></details>
      <ul className="extension-list">
      {!matches.length && <li>{c('没有匹配的扩展','No matching extensions')}</li>}
      {matches.map(extension=>{
        const Icon=({animation:Clapperboard,canvas:Workflow,director:Boxes,storyboard:ListVideo,photocraft:Image,editing:Scissors,'project-planning':PenLine} as Record<string,typeof BookOpen>)[extension.id.replace(/^builtin-/,'')]??(extension.value.kind==='skill'?BookOpen:extension.value.transport==='http'?Network:Server)
        return <li className="addon-row" key={extension.id}>
        <details className="extension-entry">
          <summary><Icon size={20} aria-hidden/><div><strong>{extension.value.name}</strong><small>{extension.value.description||extension.value.source}</small></div></summary>
          <div className="extension-body"><p>{extension.value.source==='hoodmagic:builtin'?c('内置','Built-in'):extension.value.source} · {extension.value.version}</p><small>{c('授权项目','Granted projects')} ({extension.value.projectIds.includes('*')?projectChoices.filter(project=>project.value.lifecycle==='active').length:extension.value.projectIds.length}): {extension.value.projectIds.includes('*')?c('全部项目（已有授权）','All projects (existing grant)'):extension.value.projectIds.map(id=>projectChoices.find(project=>project.id===id)?.value.title??c('不可用项目','Unavailable project')).join('、')||c('未授权','Not granted')}</small><details><summary>{c('管理项目授权','Manage project grants')}</summary><ProjectGrantPicker projects={projectChoices} language={language} value={scopeOverrides[extension.id]??extension.value.projectIds} onChange={value=>setScopeOverrides(current=>({...current,[extension.id]:value}))}/><button type="button" disabled={busy} onClick={()=>void run({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action:'enable',projectIds:scopeOverrides[extension.id]??extension.value.projectIds}).then(refresh).catch(()=>{})}>{c('应用项目范围并启用','Apply project scope & enable')}</button></details>{extension.value.kind==='mcp'?<><p data-extension-connection={extension.value.connectionState??'disconnected'}>{extension.value.connectionState==='connected'?c('当前已连接','Currently connected'):c('当前未连接','Currently disconnected')}{extension.value.lastTest?` · ${extension.value.lastError?c('最近测试失败','Last test failed'):c('最近测试通过','Last test passed')} · ${new Date(extension.value.lastTest).toLocaleString(language==='zh'?'zh-CN':'en-US')}`:c(' · 尚未测试',' · Not tested')}</p><p>{extension.value.transport==='http'?extension.value.authMode==='oauth'?c('OAuth 认证','OAuth authentication'):c(extension.value.credentialConfigured?'访问令牌已配置。':'未配置访问令牌。',extension.value.credentialConfigured?'Access token configured.':'No access token configured.'):c('本地 stdio','Local stdio')}</p>{extension.value.authMode==='oauth'?oauthControls(extension):null}{extension.value.lastError?<p role="status">{c('连接测试失败，请检查地址、程序和认证。','Connection test failed. Check the endpoint, executable and authentication.')}</p>:null}<button type="button" disabled={busy} onClick={()=>{setMcpFormOpen(true);setEditingMcp({id:extension.id,revision:extension.revision});setMcpName(extension.value.name);setTransport(extension.value.transport??'stdio');setAuthMode(extension.value.authMode??'token');setExecutable(extension.value.executable??'');setArgs((extension.value.args??[]).join('\n'));setUrl(extension.value.url??'');setToken('');setClearToken(false);setProjects(extension.value.projectIds.join(', '))}}>{c('编辑 MCP 配置','Edit MCP configuration')}</button></>:null}<div className="creative-settings-actions">{(['test','uninstall'] as const).map(action=><button type="button" key={action} disabled={busy} onClick={()=>void run({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action,projectIds:scopeOverrides[extension.id]??extension.value.projectIds}).then(refresh).catch(()=>{})}>{action==='test'?c('连接测试','Test'):c('卸载','Uninstall')}</button>)}</div>{extension.value.tools?<p>{extension.value.tools.map(t=>t.name).join(' · ')}</p>:null}</div></details>
        <button type="button" role="switch" className="addon-toggle" disabled={busy} aria-checked={extension.value.enabled} aria-label={extension.value.name}
          onClick={()=>void run({type:'extensionControl',operationId:crypto.randomUUID(),id:extension.id,expectedRevision:extension.revision,action:extension.value.enabled?'disable':'enable'}).then(refresh).catch(()=>{})}><span/></button>
        </li>})}
      </ul></>:null}

    {section==='animation'?<><ul className="creative-environment-status">{environment?.components.map(component=><li key={component.id}><strong>{({compiler:c('编译器','Compiler'),renderer:c('预览环境','Preview environment'),encoder:c('视频编码器','Video encoder'),font_arial:'Arial',font_yahei:c('微软雅黑','Microsoft YaHei')} as Record<string,string>)[component.id]}</strong><span>{component.status==='available'?c('可用','Available'):component.status==='missing'?c('需要修复','Needs repair'):component.status==='unsupported'?c('不支持','Unsupported'):c('检查失败','Check failed')}</span>{component.version?<small>{component.version}</small>:null}</li>)}</ul><button type="button" disabled={busy} onClick={()=>void refresh().catch(e=>onError(creativeErrorMessage(e,language)))}>{c('检查动画环境','Check animation environment')}</button><button type="button" disabled={busy} onClick={()=>{setBusy(true);void api.animation.manageEnvironment({operationId:crypto.randomUUID(),action:'repair'}).then(r=>{setResult(JSON.stringify(r,null,2));setEnvironment(r.environment)}).catch(e=>onError(creativeErrorMessage(e,language))).finally(()=>setBusy(false))}}>{c('修复内置动画环境','Repair bundled environment')}</button><button type="button" disabled={busy} onClick={()=>{setBusy(true);void api.animation.manageEnvironment({operationId:crypto.randomUUID(),action:'clear_cache'}).then(r=>{setResult(JSON.stringify(r,null,2));setEnvironment(r.environment)}).catch(e=>onError(creativeErrorMessage(e,language))).finally(()=>setBusy(false))}}>{c('清理可再生缓存','Clear regenerable cache')}</button><button type="button" disabled={busy} onClick={()=>void api.animation.environmentLogs().then(r=>setResult(JSON.stringify(r,null,2))).catch(e=>onError(creativeErrorMessage(e,language)))}>{c('查看环境日志','View environment logs')}</button></>:null}
    {feedback?<p role="status">{feedback}</p>:null}{result?<details className="creative-diagnostics"><summary>{c('诊断详情','Diagnostic details')}</summary><output>{result}</output></details>:null}
  </section>
}

function ProjectGrantPicker({projects,value,language,onChange}:Readonly<{projects:readonly CreativeProject[];value:readonly string[];language:'zh'|'en';onChange:(value:readonly string[])=>void}>){const c=(zh:string,en:string)=>language==='zh'?zh:en;return <fieldset className="creative-project-grants"><legend>{c('允许使用的项目','Projects allowed to use this extension')}</legend>{value.includes('*')?<label><input type="checkbox" checked onChange={()=>onChange([])}/>{c('全部项目（已有授权，取消后逐项选择）','All projects (existing grant; clear to choose individually)')}</label>:null}{projects.filter(project=>project.value.lifecycle==='active').map(project=><label key={project.id}><input type="checkbox" checked={value.includes('*')||value.includes(project.id)} onChange={event=>onChange(event.target.checked?[...value.filter(id=>id!=='*'),project.id]:value.filter(id=>id!==project.id&&id!=='*'))}/>{project.value.title}</label>)}{!projects.length?<p>{c('先建立创作项目，再明确授权。','Create a creative project before granting access.')}</p>:null}</fieldset>}
