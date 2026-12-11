import { expect,it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module=`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ImageStreamingPreview} from '/src/renderer/src/components/image/ImageStreamingPreview.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:20px;background:#222;color:#eee;font-family:sans-serif';const root=createRoot(host);
let listener,subscriptions=0,unsubscribed=0;window.videoTool={onImageTaskEvent(callback){listener=callback;subscriptions++;return()=>{unsubscribed++}}};
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII=';
const task={id:'task',status:'running',request:{origin:{kind:'workflow',workflowId:'workflow',nodeId:'node',runId:'run'}}};
const event=(sequence=1)=>({type:'preview',task,preview:{sequence,outputIndex:0,kind:'partial',partialIndex:0,dataUrl:png,width:1,height:1}});
runRendererAudit(async()=>{
 flushSync(()=>root.render(h('div',null,h(ImageStreamingPreview,{selector:{taskId:'task'},chinese:false}),h('div',{style:{position:'relative',width:300,height:200}},h(ImageStreamingPreview,{selector:{workflowId:'workflow',nodeId:'node',runId:'run'},compact:true})))));
 await paint();check(subscriptions===1,'Duplicate IPC subscriptions');check(!host.querySelector('img'),'Preview appeared without an event');
 listener(event());await paint();check(host.querySelectorAll('img').length===2,'Chat and Canvas previews missing');
 check(host.textContent.includes('not a final output')&&host.textContent.includes('不是最终产物'),'Temporary labels missing');
 check(!host.querySelector('button,a,[download]'),'Temporary preview exposed output actions');
 check([...host.querySelectorAll('img')].every(img=>img.draggable===false&&img.src.startsWith('data:image/png;base64,')),'Preview promoted or fetched remotely');
 await auditBridge().capture('image-stream-temporary-chat-canvas');
 flushSync(()=>root.render(h(ImageStreamingPreview,{selector:{workflowId:'workflow',nodeId:'node',runId:'next'},chinese:false})));await paint();
 check(!host.querySelector('img'),'Old run leaked into a new run');
 listener({...event(),type:'failed'});listener(event(2));await paint();check(!host.querySelector('img'),'Late preview survived terminal state');
 flushSync(()=>root.unmount());await paint();check(unsubscribed===subscriptions,'IPC subscription leaked');
 return {singleSubscription:true,chatCanvas:true,noOutputActions:true,exactRun:true,terminalClears:true,cleanup:true};
});
`
it('shows only temporary previews in Chat and Canvas without promoting outputs',async()=>{
 const {result}=await runElectronRendererAudit<Record<string,boolean>>({label:'image-streaming-previews',module,width:900,height:700,timeoutMs:30000})
 expect(result).toEqual({singleSubscription:true,chatCanvas:true,noOutputActions:true,exactRun:true,terminalClears:true,cleanup:true})
},45000)
