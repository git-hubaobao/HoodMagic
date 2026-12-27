import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('preserves exact fractional rates through preset and custom picture edits', async () => {
  const {result} = await runElectronRendererAudit({
    label: 'editing-rational-settings', width: 800, height: 640,
    module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/features/videoEditing/video-editing.css'
import {WorkspaceSettings} from '/src/renderer/src/features/videoEditing/WorkspaceProperties.tsx'
import {auditBridge, auditButton as button, assertAudit as check, nextPaint as paint, runRendererAudit, setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.className='ve-editor';host.style='display:flex;justify-content:flex-end;align-items:start;padding:24px'
const root=createRoot(host), writes=[]
const render=frameRate=>flushSync(()=>root.render(h(WorkspaceSettings,{language:'en',disabled:false,sequence:{settings:{width:1280,height:720,frameRate}},apply:async value=>{writes.push(value);return true}})))
runRendererAudit(async()=>{
 render({numerator:30000,denominator:1001})
 host.querySelector('summary').click();await paint()
 check(!host.querySelector('[name=numerator]'),'preset hides fractions')
 await setValue(button('Aspect preset'),'9:16')
 await setValue(button('Resolution'),'1')
 await auditBridge().capture('portrait-rate')
 button('Save project settings').click();await paint()
 render({numerator:48000,denominator:2002})
 host.querySelector('summary').click();await paint()
 check(host.querySelector('[name=denominator]').value==='2002','custom denominator unchanged')
 button('Save project settings').click();await paint()
 return writes
})`,
  })
  expect(result).toEqual([
    {width:1080,height:1920,frameRate:{numerator:30000,denominator:1001}},
    {width:1280,height:720,frameRate:{numerator:48000,denominator:2002}},
  ])
}, 60000)
