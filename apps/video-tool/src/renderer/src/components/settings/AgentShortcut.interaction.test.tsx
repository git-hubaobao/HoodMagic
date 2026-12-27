import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('updates every mounted agent shortcut without submitting IME, repeat or conflicting keys', async () => {
  const {result} = await runElectronRendererAudit({label:'agent-shortcut',width:1000,height:850,module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/app/app-layout.css'
import '/src/renderer/src/views/workspace-settings.css'
import {GeneralSettings} from '/src/renderer/src/components/settings/GeneralSettings.tsx'
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx'
import {CanvasAgentPanel} from '/src/renderer/src/features/canvasAgent/CanvasAgentPanel.tsx'
import {AgentSendKey} from '/src/renderer/src/features/creative/agentSendKey.ts'
import {auditButton as button, assertAudit as check, clickAudit as click, runRendererAudit, waitForAudit as wait, setAuditValue as value, nextPaint as paint} from '/src/test-support/rendererAuditClient.ts'
const host=document.body.appendChild(document.createElement('main'))
const root=createRoot(host),saved=[],sends=[]
const readiness={runtime:{state:'ready'},model:{state:'ready'},models:[],queue:[],blockers:[],canSubmit:true,run:{state:'idle'}}
const scope={projectId:'P',sessionId:'S',boardId:'B',selectionRevision:1}
const api={async creative(r){
  if(r.type==='readiness')return {result:readiness}
  if(r.action==='selection')return {result:{...scope,target:{boardId:'B',taskId:'T',taskRevision:2}}}
  if(r.action==='delegate')sends.push('canvas')
  return {result:{...scope,workflowRevision:1,takenOver:false,workers:[]}}
}}
let settings={}
const render=()=>root.render(h(AgentSendKey.Provider,{value:settings.desktopPreferences?.agentSendKey??'EnterOrCtrlEnter'},
  h(GeneralSettings,{settings,group:'shortcuts',language:'zh',onChange:patch=>{
    settings=patch;saved.push(patch.desktopPreferences.agentSendKey);render()
  }}),
  ...['assistant','storyboard'].map(kind=>h(CreativeComposer,{key:kind,language:'zh',readiness,session:{id:kind,value:{}},
    toolKind:kind==='assistant'?undefined:kind,draft:'你好',context:[],onSend:async()=>sends.push(kind),onComposition(){}})),
  h(CanvasAgentPanel,{api,language:'zh',...scope,references:[],beforeSubmit:async()=>{},
    task:{kind:'task',projectId:'P',id:'T',revision:2,value:{taskKind:'canvas',phase:'committed',sessionId:'S',workspaceItemId:'B'}}})))
const key=async (el,init)=>{let allowed;flushSync(()=>{allowed=el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}))});await paint();return allowed}
runRendererAudit(async()=>{
  flushSync(render)
  await wait(()=>host.querySelector('.board-agent textarea:not([readonly])'),'board')
  const inputs=[...host.querySelectorAll('textarea')]
  check(inputs.length===3,'all agents')
  await value(inputs[2],'画板指令')
  const record=button('自定义发送快捷键')
  await click(record)
  await key(record,{key:'T',shiftKey:true,ctrlKey:true})
  check(host.innerText.includes('已被占用')&&!saved.length,'reserved shortcut')
  await key(record,{key:'Escape'})
  check(!saved.length,'cancelled recording')
  await click(record)
  await key(record,{key:'Enter',ctrlKey:true})
  for(const input of inputs){
    check(input.title==='Ctrl+Enter 发送，Enter 换行','Ctrl+Enter hint')
    check(await key(input,{key:'Enter'}),'Enter should insert a newline')
  }
  await click(record)
  const custom={key:'Enter',ctrlKey:true,shiftKey:true}
  await key(record,custom)
  for(const input of inputs){
    check(input.title.includes('Ctrl+Shift+Enter 发送'),'custom hint')
    await key(input,{key:'Enter',ctrlKey:true})
    await key(input,{...custom,isComposing:true})
    await key(input,{...custom,keyCode:229})
    await key(input,{...custom,repeat:true})
  }
  check(!sends.length,'accidental send')
  for(const input of inputs) await key(input,custom)
  await wait(()=>sends.length===3,'three valid sends')
  await click(button('恢复本组默认值'))
  check(inputs.every(input=>input.title.includes('Enter 或 Ctrl+Enter')),'restore defaults')
  root.unmount()
  return {saved,sends}
})`})
  expect(result).toEqual({saved:['Ctrl+Enter','Ctrl+Shift+Enter','EnterOrCtrlEnter'],sends:['assistant','storyboard','canvas']})
},90_000)
