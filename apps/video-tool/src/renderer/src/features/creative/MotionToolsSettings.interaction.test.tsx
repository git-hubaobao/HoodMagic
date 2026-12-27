import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('requires an explicit click and exposes download, cancellation, retry and installed state',async()=>{
  const {result}=await runElectronRendererAudit<{passed:boolean}>({
    label:'motion-tools-settings',graphics:'warp',width:900,height:620,timeoutMs:60000,
    module:`
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {MotionToolsSettings} from '/src/renderer/src/features/creative/MotionToolsSettings.tsx'
import {assertAudit as check,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts'
const host=document.createElement('main')
document.body.append(host)
const root=createRoot(host)
let installs=0
let state={phase:'idle',python:'3.14.11',blender:'',managed:false}
const api={
  motionTools:async()=>state,
  installBlender:async()=>{installs++;return state={...state,phase:'downloading',target:'5.3.1',progress:27}},
  cancelBlenderInstall:async()=>state={...state,phase:'cancelling'}
}
const has=text=>host.textContent.includes(text)&&!host.querySelector('button')?.disabled
runRendererAudit(async()=>{
  root.render(h(MotionToolsSettings,{language:'zh',api}))
  await wait(()=>has('3.14.11'),'Python')
  check(installs===0&&has('安装 Blender'),'No automatic Blender install')
  host.querySelector('button').click()
  await wait(()=>has('27%')&&has('取消安装'),'progress')
  host.querySelector('button').click()
  await wait(()=>host.textContent.includes('正在取消安装')&&host.querySelector('button').disabled,'cancel requested')
  host.querySelector('button').click()
  check(installs===1,'No restart while cancelling')
  state={...state,phase:'cancelled'}
  await wait(()=>has('已取消安装'),'cancel')
  host.querySelector('button').click()
  await wait(()=>has('27%'),'retry')
  state={...state,phase:'failed',failure:'integrity'}
  await wait(()=>has('文件校验失败')&&has('重试安装'),'persistent failure')
  host.querySelector('button').click()
  await wait(()=>has('27%'),'retry failed install')
  state={...state,phase:'extracting'}
  await wait(()=>host.textContent.includes('解压并验证')&&host.querySelector('button').disabled,'cannot cancel extraction')
  state={...state,phase:'ready',blender:'5.3.1',managed:true}
  await wait(()=>has('检查并更新')&&has('已是最新版本'),'installed')
  check(installs===3,'Only clicked installs')
  root.unmount()
  return {passed:true}
})
`})
  expect(result.passed).toBe(true)
},90000)
