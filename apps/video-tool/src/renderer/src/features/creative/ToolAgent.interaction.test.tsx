import { expect,it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps editor-scoped conversations and a consistent, keyboard-accessible Agent drawer', async()=>{
  const {result}=await runElectronRendererAudit({label:'creative-tool-agent',width:800,height:640,graphics:'warp',timeoutMs:45000,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {ToolAgentButton,ToolAgentHost} from '/src/renderer/src/features/creative/ToolAgent.tsx'
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts'
import {auditBridge,assertAudit as check,assertWithinViewport as visible,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/features/animation/animation.css'
import '/src/renderer/src/features/director/director.css'
import '/src/renderer/src/features/photo-editor/photo-editor.css'
import '/src/renderer/src/features/storyboard/storyboard.css'
import '/src/renderer/src/features/videoEditing/video-editing.css'
const host=document.body.appendChild(document.createElement('main'))
host.className='view-stage'
const root=createRoot(host), sends=[], errors=[]
const state={projects:[{kind:'project',id:'p',revision:1,value:{title:'Test',brief:'',creationMode:'mixed',lifecycle:'active'}}],sessions:[],tasks:[],work:[],documents:[],links:[],events:[],settings:[],extensions:[],lastSequence:0}
const doc={pluginId:'animation',id:'clip',revision:1,title:'Clip',attachable:true}
let kind='animation', language='en', editor='animation-editor', toolbar='animation-actions'
let release=0,refreshed=0,running=false
const api={projectFileWindow:true,creative:async q=>{
  if(q.type==='snapshot')return {snapshot:structuredClone({...state,sessions:state.sessions.filter(s=>s.id===q.agentSessionId)})}
  if(q.type==='artifactPresentation')return {result:q.refs.map(ref=>({ref,title:doc.title,state:'available',openable:true}))}
  if(q.type==='canvasPlugin') return {result:{...doc}}
  if(q.type==='openToolAgent') {
    check(q.projectId==='p'&&q.target.id===doc.id&&q.target.revision===doc.revision,'incorrect tool scope')
    const existing=state.sessions.find(s=>s.value.agentWork.id===doc.id)
    if(existing)return {result:{projectId:'p',sessionId:existing.id}}
    const id='s'+state.sessions.length
    const messages=q.target.kind==='animation'?[]:[
      {id:'prompt',role:'user',text:'请检查当前作品和参考素材。',createdAt:'2026-12-26T00:00:00Z'},
      {id:'answer',role:'assistant',text:'检查记录\\n\\n'+('这是用于验证对话区滚动的长回复。 '.repeat(26)+'\\n\\n').repeat(3),createdAt:'2026-12-26T00:00:01Z'},
    ]
    state.sessions.push({id,kind:'session',projectId:'p',revision:1,value:{title:doc.title,agentWork:{kind:q.target.kind,id:doc.id},workspaceId:'w',role:'primary',draft:'',messages}})
    return {result:{projectId:'p',sessionId:id}}
  }
  if(q.type==='readiness')return{result:{runtime:{state:'ready'},effectiveModel:{modelConfigId:'model',label:'Local model',source:'settings'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:{state:running?'running':'idle'},queue:[]}}
  if(q.type==='conversationEvents')return{result:{events:[],lastSequence:0}}
  if(q.type==='reviewLocations')return{result:{items:[]}}
  if(q.type==='saveSessionDraft'){const s=state.sessions.find(s=>s.id===q.sessionId);s.revision++;s.value.draft=q.draft;return{}}
  if(q.type==='send'){sends.push(q);const s=state.sessions.find(s=>s.id===q.sessionId);s.revision++;s.value.draft=''
    running=sends.length===1
    if(!running)s.value.messages.push({id:'answer',role:'assistant',text:'Saved',turnId:q.operationId,createdAt:new Date().toISOString(),refs:[{kind:'animation',id:doc.id,revision:doc.revision}]})
    return{}}
  return {result:[]}
}}
let dirty=true
workspaceLeaveBarrier.register({id:'animation-test',prepare:async()=>{if(dirty){doc.revision++;dirty=false}}})
const releaseAnimation=async()=>{check(!dirty,'dirty document released');release++}
const render=()=>root.render(h(ToolAgentHost,{api,language,onRefresh:()=>refreshed++,onPublished:async()=>{},onSettings(){},onError:e=>errors.push(e)},
  h('section',{className:editor},h('header',{className:toolbar},h('button',{type:'button',id:'previous-control'},'Undo'),
    h(ToolAgentButton,{work:{kind,id:doc.id},revision:()=>doc.revision,...(kind==='animation' ? {release:releaseAnimation} : {})})))))
render()
const trigger=()=>document.querySelector('.tool-agent-button')
const drawer=()=>document.querySelector('.tool-agent-dialog')
const input=()=>document.querySelector('.tool-agent-dialog textarea')
const open=async()=>{await wait(trigger,'handoff button');await click(trigger());await wait(input,'composer');await paint()}
const close=async()=>{await click(button('Return to editor'));await wait(()=>!input(),'closed');await paint()}
const press=async(keyCode,modifiers=[])=>{
  await auditBridge().input({type:'keyDown',keyCode,modifiers})
  await auditBridge().input({type:'keyUp',keyCode,modifiers})
  await paint()
}
runRendererAudit(async()=>{
  localStorage.setItem('creative-session','unrelated')
  await open()
  check(release===1&&doc.revision===2,'handoff did not flush or release')
  check(!drawer().querySelector('.tool-agent-work small'),'animation exposes an internal revision in the header')
  check(!document.querySelector('.creative-production-mode'),'tool cannot change route')
  await setValue(input(),'Make a title')
  await wait(()=>!button('Send').disabled,'ready')
  await auditBridge().capture('tool-agent-dialog')
  await click(button('Send'))
  await wait(()=>sends.length===1,'sent')
  check(sends[0].sessionId==='s0'&&sends[0].toolTarget.id==='clip'&&sends[0].toolTarget.revision===2&&!sends[0].productionMode,'wrong frozen target')
  await wait(()=>!input().value,'cleared')
  doc.revision++
  await setValue(input(),'Walk faster')
  await wait(()=>button('Queue input')&&!button('Queue input').disabled,'queue after write')
  await click(button('Queue input'))
  await wait(()=>sends.length===2,'queued')
  check(sends[1].toolTarget.revision===2,'renderer silently changed the target revision')
  const bounds=document.querySelector('.tool-agent-dialog').getBoundingClientRect()
  check(bounds.width<=560 && innerWidth-bounds.right<=13,'agent did not open on the right')
  await wait(()=>!input().value,'cleared queue')
  doc.revision++
  await setValue(input(),'Keep this draft')
  await wait(()=>!button('Send').disabled,'ready to verify the stale revision')
  await click(button('Send'))
  await wait(()=>document.querySelector('.creative-error'),'conflict')
  check(sends.length===2,'stale edit submitted')
  await close()
  check(refreshed===1,'editor not refreshed')
  await open()
  await wait(()=>input().value==='Keep this draft','restored')
  await close()
  doc.id='other'
  render();await paint()
  await open()
  check(!input().value&&state.sessions.length===2,'other work received a draft')
  check(localStorage.getItem('creative-session')==='unrelated','main conversation changed')
  await close()
  const longTitle='有完整无障碍名称的长作品标题—'+ 'SceneWithoutBreaks'.repeat(16)
  const editors=[
    ['photocraft','photocraft','photo-workspace','','图片编辑 Agent'],
    ['storyboard','storyboard','storyboard-sheet','storyboard-header','分镜本 Agent'],
    ['director_scene','director','director-editor','director-header-tools','3D 导演台 Agent'],
    ['edit_project','editing','ve-editor','ve-topbar','视频剪辑 Agent'],
  ]
  for(const [toolKind,pluginId,editorClass,toolbarClass,label] of editors){
    kind=toolKind; editor=editorClass; toolbar=toolbarClass; language='zh'
    Object.assign(doc,{pluginId,id:toolKind,title:longTitle,revision:42})
    document.documentElement.dataset.theme='dark'
    render();await paint()
    document.querySelector('#previous-control').focus()
    check(!host.inert&&document.activeElement.id==='previous-control','editor toolbar stayed locked after closing')
    await press('Tab')
    check(document.activeElement===trigger(),'Tab reached '+document.activeElement.outerHTML.slice(0,160)+' for '+kind)
    const triggerStyle=getComputedStyle(trigger())
    check(triggerStyle.fontSize==='14px'&&trigger().getBoundingClientRect().height===32,'inconsistent trigger sizing: '+kind)
    check(triggerStyle.outlineStyle==='solid'&&triggerStyle.outlineWidth==='2px','focus ring missing: '+kind)
    check(trigger().getAttribute('aria-expanded')==='false','initial expansion state')
    await press('Enter')
    await wait(input,'keyboard open: '+kind)
    check(trigger().getAttribute('aria-expanded')==='true','open expansion state')
    const heading=drawer().querySelector('h2')
    const title=drawer().querySelector('.tool-agent-work span')
    const closeButton=button('返回编辑')
    check(heading.textContent===label&&title.textContent===longTitle&&title.title===longTitle,'tool and full work title missing')
    check(drawer().getAttribute('aria-labelledby')===heading.id+' '+title.id,'incomplete accessible dialog name')
    check(drawer().querySelector('.tool-agent-work small').textContent==='r42','revision missing')
    await wait(()=>document.activeElement===closeButton,'initial focus')
    await press('Tab',['shift'])
    check(drawer().contains(document.activeElement)&&document.activeElement!==closeButton,'reverse Tab escaped the modal')
    await press('Tab')
    check(document.activeElement===closeButton,'Tab did not wrap to close')
    const darkSurface=getComputedStyle(drawer()).backgroundColor
    for(const theme of ['dark','light']){
      document.documentElement.dataset.theme=theme
      await paint()
      const surface=document.createElement('div')
      surface.style.backgroundColor='var(--surface-app)'
      document.body.append(surface)
      check(getComputedStyle(drawer()).backgroundColor===getComputedStyle(surface).backgroundColor,'drawer ignored theme tokens')
      surface.remove()
      check(title.scrollWidth>title.clientWidth&&getComputedStyle(title).textOverflow==='ellipsis','long title is not clamped')
      visible(closeButton,'return button')
      visible(input(),'composer')
      visible(button('发送'),'send button')
      const messages=drawer().querySelector('.creative-messages')
      const composer=drawer().querySelector('.creative-composer')
      const contentLeft=messages.getBoundingClientRect().left+parseFloat(getComputedStyle(messages).paddingLeft)
      check(Math.abs(contentLeft-composer.getBoundingClientRect().left)<1,'transcript and composer gutters disagree')
      check(messages.scrollHeight>messages.clientHeight&&messages.scrollWidth===messages.clientWidth,'long conversation cannot scroll vertically without horizontal overflow')
      if(kind==='photocraft') await auditBridge().capture('photocraft-long-title-'+theme)
    }
    check(darkSurface!==getComputedStyle(drawer()).backgroundColor,'theme never changed')
    if(kind==='photocraft'){
      await auditBridge().viewport({width:740,height:640,zoom:1.5})
      await paint()
      check(title.scrollWidth>title.clientWidth,'zoomed title did not truncate')
      visible(drawer(),'zoomed drawer')
      visible(closeButton,'zoomed return button')
      visible(input(),'zoomed composer')
      visible(button('发送'),'zoomed send button')
      await auditBridge().capture('photocraft-zoom150')
      await auditBridge().viewport({width:800,height:640,zoom:1})
      await click(button('任务面板'))
      await wait(()=>drawer().querySelector('.creative-context[role="dialog"]'),'task panel opens')
      await press('Escape')
      await wait(()=>!drawer().querySelector('.creative-context'),'task panel closes first')
      check(!!input(),'Escape also closed the Agent drawer')
    }
    await press('Escape')
    await wait(()=>!drawer()&&document.activeElement===trigger(),'Escape closes and restores focus')
    check(trigger().getAttribute('aria-expanded')==='false','closed expansion state')
  }
  check(!errors.length,errors.join(' '))
  return {ok:true}
})`})
  expect(result).toEqual({ok:true})
},65000)
