import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps animation editing in place and only sends from the shared Agent drawer', async () => {
  const {result} = await runElectronRendererAudit({label:'animation-agent-drawer', width:1280, height:820, timeoutMs:45000, module:`
import {createElement as h,StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import {ToolAgentHost} from '/src/renderer/src/features/creative/ToolAgent.tsx'
import {AnimationWorkspace} from '/src/renderer/src/features/animation/AnimationWorkspace.tsx'
import {createAnimationContent} from '/src/shared/animation/model.ts'
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit,setAuditValue as setValue,assertWithinViewport as visible} from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/renderer.css'
document.documentElement.dataset.theme="light"
const host=document.body.appendChild(document.createElement('main'))
host.className='view-stage'
host.style.cssText='height:100vh;width:100vw'
const root=createRoot(host), sends=[], errors=[], creates=[], leases=[]
const state={projects:[{kind:'project',id:'p',revision:1,value:{title:'测试项目',brief:'',creationMode:'mixed',lifecycle:'active'}}],sessions:[],tasks:[],work:[],documents:[],links:[],events:[],settings:[],extensions:[],lastSequence:0}
let doc,ready=true
const api={projectFileWindow:true,animation:{
  listCatalog:async()=>({items:[],total:0}),
  pickSceneDirectory:async()=>undefined,
  create:async r=>{
    creates.push(r)
    return doc={id:'clip',revision:1,content:createAnimationContent(r.title,r.template,k=>k)}
  },
  renders:async()=>[],get:async id=>structuredClone(doc),compile:async()=>({ok:true,diagnostics:[]}),
  editorLease:async r=>leases.push(r.action),
  preview:async ({animationId,expectedRevision,frame})=>{
    const c=document.createElement('canvas')
    c.width=640;c.height=360
    const ctx=c.getContext('2d')
    ctx.fillStyle='#cdeaff';ctx.fillRect(0,0,640,360);ctx.fillStyle='#c6e884';ctx.fillRect(0,240,640,120)
    if(expectedRevision>1) {ctx.font='116px "Segoe UI Emoji"';ctx.fillText(String.fromCodePoint(0x1F986),(expectedRevision===2?150:100)-frame*3,249)}
    return {animationId,revision:expectedRevision,frame,dataUrl:c.toDataURL()}
  }
},creative:async q=>{
  if(q.type==='snapshot')return {snapshot:structuredClone({...state,sessions:state.sessions.filter(s=>s.id===q.agentSessionId)})}
  if(q.type==='artifactPresentation')return {result:q.refs.map(ref=>({ref,title:doc.content.title,state:'available',openable:true}))}
  if(q.type==='canvasPlugin') return {result:{pluginId:'animation',id:doc.id,revision:doc.revision,title:doc.content.title,attachable:true}}
  if(q.type==='openToolAgent'){
    check(q.projectId==='p'&&q.target.id===doc.id&&q.target.revision===doc.revision,'incorrect tool scope')
    if(!state.sessions.length)state.sessions.push({id:'s',kind:'session',projectId:'p',revision:1,value:{title:doc.content.title,agentWork:{kind:'animation',id:doc.id},workspaceId:'w',role:'primary',draft:'',messages:[]}})
    return {result:{projectId:'p',sessionId:'s'}}
  }
  if(q.type==='readiness')return{result:{runtime:{state:'ready'},effectiveModel:{modelConfigId:'model',label:'模拟模型',source:'settings'},model:{state:ready?'ready':'missing'},models:[],controls:{canStart:ready,canQueue:false,canResume:false,canStop:false},canSubmit:ready,blockers:[],run:{state:'idle'},queue:[]}}
  if(q.type==='conversationEvents')return{result:{events:[],lastSequence:0}}
  if(q.type==='reviewLocations')return{result:{items:[]}}
  const s=state.sessions[0]
  if(q.type==='saveSessionDraft'){check(q.sessionId===s.id&&q.expectedRevision===s.revision,'draft scope');s.revision++;s.value.draft=q.draft;return{}}
  if(q.type==='send'){
    check(q.text===s.value.draft && q.toolTarget.id===doc.id && q.toolTarget.revision===doc.revision && q.sessionId===s.id && !q.productionMode,'send scope')
    sends.push(q.text);s.revision++;s.value.draft=''
    doc.revision++;doc.content={...doc.content,source:'function render() {}'}
    s.value.messages.push({id:'q'+s.revision,role:'user',text:q.text,turnId:q.operationId,createdAt:new Date().toISOString()},
      {id:'answer'+s.revision,role:'assistant',text:'已完成',turnId:q.operationId,createdAt:new Date().toISOString(),refs:[{kind:'animation',id:doc.id,revision:doc.revision}]})
    return {}
  }
  return {result:[]}
}}
const render=()=>root.render(h(StrictMode,{},h(ToolAgentHost,{api,language:'zh',onRefresh:render,onPublished:async()=>{},onSettings(){},onError:e=>errors.push(e)},
  h(AnimationWorkspace,{api:api.animation,language:'zh'}))))
render()
const composer=()=>document.querySelector('.tool-agent-dialog textarea')
runRendererAudit(async()=>{
  await wait(()=>document.querySelector('.animation-empty'),'empty catalog')
  check(!host.querySelector('textarea,.tool-agent-button'),'catalog offers a second agent entry')
  visible(button('导入工程'),'import project')
  await click(button('新建动画'))
  const dialog=document.querySelector('.animation-catalog-dialog')
  await setValue(dialog.querySelector('input[maxlength]'),'湖边散步')
  await click(button('新建动画',dialog))
  await wait(()=>document.querySelector('.animation-stage img'),'first frame')
  const editor=host.querySelector('.animation-editor'),stage=editor.querySelector('.animation-stage')
  const agent=editor.querySelector('.animation-header .tool-agent-button')
  check(creates.length===1 && creates[0].template==='blank' && leases.at(-1)==='acquire','manual creation')
  check(agent && host.querySelectorAll('.tool-agent-button').length===1 && !editor.querySelector('textarea'),'unexpected agent entry')
  await document.fonts.ready
  await paint()
  await paint()
  visible(agent,'agent button')
  visible(editor.querySelector('.animation-timeline input'),'timeline')
  await auditBridge().capture('editor')
  await click(agent)
  await wait(composer,'side conversation')
  await paint()
  check(leases.at(-1)==='release' && !sends.length && !composer().value,'opening sent a request or retained editing lease')
  const checkDrawer=()=>{
    const drawer=document.querySelector('.tool-agent-dialog'),bounds=drawer.getBoundingClientRect()
    check(bounds.width<=561 && Math.abs(innerWidth-bounds.right-12)<2,'drawer size or alignment')
    check(editor.isConnected && stage.isConnected && stage.getClientRects().length && !drawer.querySelector('.agent-motion-preview'),'editor replaced or hidden')
    visible(composer(),'composer')
    visible(button('返回编辑'),'return')
  }
  checkDrawer()
  await auditBridge().capture('opened')
  for(const [index,text] of ['制作一只走路的小鸭子','再走快一点'].entries()){
    const priorFrame=stage.querySelector('img').src
    await setValue(composer(),text)
    await wait(()=>!button('发送').disabled,'ready')
    await click(button('发送'))
    await wait(()=>sends.length===index+1 && doc.revision===index+2 && !composer().value,'reply '+index)
    await wait(()=>stage.querySelector('img')?.src && stage.querySelector('img').src!==priorFrame,'preview updated in place')
    check(leases.at(-1)==='release','preview reclaimed manual control')
    await paint()
    checkDrawer()
  }
  for (const viewport of [{width:1280,height:820,zoom:1},{width:800,height:640,zoom:1},{width:1024,height:768,zoom:1.5}]) {
    await auditBridge().viewport(viewport)
    await paint()
    checkDrawer()
    await auditBridge().capture('drawer-'+viewport.width)
  }
  await auditBridge().viewport({width:1280,height:820,zoom:1})
  await click(button('返回编辑'))
  await wait(()=>!composer() && stage.querySelector('img'),'manual editing')
  check(leases.at(-1)==='acquire' && agent.isConnected && !errors.length,'editing not restored')
  await paint()
  await auditBridge().capture('updated')
  await click(button('导出视频',editor))
  await wait(()=>document.querySelector('.animation-output-dialog'),'confirm export')
  await click(button('取消',document.querySelector('.animation-output-dialog')))
  check(editor.querySelector('.animation-inspector').getClientRects().length,'project properties missing by default')
  await click(editor.querySelector('.animation-format-button'))
  check(!editor.querySelector('.animation-inspector').getClientRects().length,'format options did not collapse')
  await click(editor.querySelector('.animation-format-button'))
  await click(agent)
  await wait(composer,'reopen')
  await setValue(composer(),'改为黄昏')
  await click(button('返回编辑'))
  await wait(()=>!composer(),'agent closed')
  check(leases.at(-1)==='acquire' && state.sessions[0].value.draft==='改为黄昏','draft lost')
  ready=false
  await click(agent)
  await wait(()=>composer()?.value==='改为黄昏' && document.querySelector('.creative-readiness'),'missing model')
  check(state.sessions.length===1 && !errors.length && sends.length===2,'draft submitted or session changed')
  await click(button('返回编辑'))
  await wait(()=>!composer(),'return to editor')
  check(!editor.querySelector('[role=alert]') && stage.isConnected,'editor lost')
  return {sends,creates:creates.length}
})`})
  expect(result).toEqual({sends:['制作一只走路的小鸭子','再走快一点'],creates:1})
},65000)
