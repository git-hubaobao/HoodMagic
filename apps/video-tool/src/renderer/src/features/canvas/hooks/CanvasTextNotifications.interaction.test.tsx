import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('shows text uncertainty once in the top-right notification host without blocking workspace controls', async () => {
  const { result } = await runElectronRendererAudit<{ notices: number; interactions: number }>({
    label: 'canvas-text-notification',
    width: 1000, height: 720, graphics: 'warp', timeoutMs: 30000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {useCanvasTextLifecycleActions} from '/src/renderer/src/features/canvas/hooks/useCanvasTextLifecycleActions.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let update,notices=0,interactions=0;const api={},noop=()=>{};
function App(){const [views,setViews]=useState(new Map()),[message,setMessage]=useState(''),language=useRef('zh');update=setViews;
 useCanvasTextLifecycleActions({api,languageRef:language,loadRuns:async()=>{},onError:message=>{notices++;setMessage(message)},onToast:noop,textGenerationViews:views,workflowId:'fixture'});
 return h('main',{style:{height:'100vh',padding:24}},h('button',{id:'workspace',onClick:()=>{interactions++}},'切换工作区'),message?h(NotificationHost,null,h(NotificationCard,{message,error:true,closeLabel:'关闭提示',onDismiss:()=>setMessage('')})):null)}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
runRendererAudit(async()=>{await wait(()=>update,'mounted');const view={runs:[{id:'unknown-run',status:'submission_unknown'}],artifacts:[]};update(new Map([['node',view]]));await wait(()=>document.querySelector('.notification-card'),'notification');await paint();
 const notice=document.querySelector('.notification-card'),box=notice.getBoundingClientRect();check(box.x>500&&box.y<160,'notification at top right');check(notice.closest('[data-notification-host]'),'public notification host');
 update(new Map([['node',{...view}]]));await paint();check(notices===1,'refresh does not repeat a notification');const button=document.querySelector('#workspace'),b=button.getBoundingClientRect();check(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===button,'notification host does not cover workspace');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:b.x+b.width/2,y:b.y+b.height/2,...(type==='mouseMove'?{}:{button:'left'})});check(interactions===1,'workspace stays interactive');await auditBridge().capture('text-error-at-top-right');return {notices,interactions};});
`,
  })
  expect(result).toEqual({ notices: 1, interactions: 1 })
}, 45000)
