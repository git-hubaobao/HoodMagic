import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('renders both ports and reconciles missing render and insertion receipts without a second write',async()=>{
  const {result}=await runElectronRendererAudit({label:'director-stage-output',width:480,height:600,module:`
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import '/src/renderer/src/styles/renderer.css'
import { DirectorStageContext } from '/src/renderer/src/features/toolbox/DirectorStageOutput.tsx'
import { PluginNavigation, PluginSourceNode } from '/src/renderer/src/features/toolbox/PluginSourceNode.tsx'
import { auditBridge, auditButton as button, assertAudit as check, clickAudit as click,
  runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'
const root=createRoot(document.body.appendChild(document.createElement('main')))
const doc={pluginId:'director',id:'scene',title:'桥上跟拍',revision:4,attachable:true}
const job={id:'export',kind:'image',sceneId:'scene',state:'completed'}
const calls=[]
let op
const api={
  creative:async()=>({result:doc}),onDirectorChanged:()=>()=>{},
  getDirectorScene:async()=>({...doc,content:{activeShotId:'shot',timeline:{fps:24},shots:[{id:'shot',name:'桥上',cameraId:'cam',firstFrame:3,lastFrame:26}],cameras:[{id:'cam',name:'相机 A'}]}}),
  listDirectorExports:async()=>[],
  startDirectorExport:async req=>{calls.push(req.kind);op=req.operationId;check(req.imageFrame===3,'wrong frame');throw Error('lost')},
  lookupDirectorRender:async id=>{check(id===op,'wrong render');calls.push('render-lookup');return job},
  getDirectorExport:async id=>{check(id===job.id,'wrong export');return job},
  directorStageOutput:async req=>{
    calls.push(req.action)
    check(req.stageId==='node' && req.workspaceItemId==='board' && req.port==='camera_frame' && req.expectedGraphRevision===7,'wrong scope')
    if(req.action==='publish')throw Error('lost')
    return {...req,nodeId:'material'}
  }
}
runRendererAudit(async()=>{
  root.render(h(PluginNavigation.Provider,{value:{api,language:'zh'}},h(DirectorStageContext.Provider,
    {value:{api,workspaceItemId:'board',disabled:false,capture:async()=>7,refresh:async()=>calls.push('refresh')}},
    h(PluginSourceNode,{id:'node',type:'director_stage',data:{documentId:'scene',sourceRevision:4,label:doc.title}}))))
  const text=()=>document.body.innerText
  await wait(()=>text().includes('输出运镜视频'),'stage')
  check(text().includes('相机 A') && text().includes('1.00 s'),'summary')
  await auditBridge().capture('director-stage')
  await click(button('输出截图'))
  await wait(()=>text().includes('核对原操作'),'render unresolved')
  await click(button('核对原操作'))
  await wait(()=>calls.includes('publish') && !button('核对原操作').disabled,'publish unresolved')
  await click(button('核对原操作'))
  await wait(()=>text().includes('素材已输出'),'material confirmed')
  root.unmount()
  return calls
})`})
  expect(result).toEqual(['image','render-lookup','publish','lookup','refresh'])
}, 70_000)
