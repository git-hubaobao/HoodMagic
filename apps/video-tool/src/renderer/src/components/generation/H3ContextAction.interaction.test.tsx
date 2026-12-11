import {expect,it} from 'vitest'
import {runElectronRendererAudit} from '../../../../test-support/runElectronRendererAudit'
const module=`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {H3ContextAction} from '/src/renderer/src/components/generation/H3ContextAction.tsx';
import {captureCanvasVideoContext} from '/src/renderer/src/features/canvas/application/captureCanvasVideoContext.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);host.style.padding='24px';const root=createRoot(host),calls=[],checks=[],applied=[];
let confirm=true,receipt,unknown=false,hold,release,guard='original',saved=0,scopeValid=true,long=false;
window.confirm=()=>confirm;
window.videoTool={miniMaxContext:async request=>{
 calls.push(structuredClone(request));
 if(request.operation==='inspect')return{kind:'inspection',receipts:scopeValid&&receipt?[receipt]:[]};
 if(request.operation==='interpret'){receipt={receiptId:'context-receipt',state:unknown?'submission_unknown':'queued'};if(unknown)throw Error('lost response');return receipt}
 receipt={...receipt,state:'succeeded',prompt:long?'x'.repeat(10001):'Enhanced synthetic coast',usage:{totalTokens:42}};return receipt;
}};
const canvas={kind:'canvas',workflowId:'workflow',nodeId:'video',expectedNodeRevision:0};
const chat={kind:'chat',conversationId:'chat',modelConfigId:'model',prompt:'Synthetic coast',mode:'text_only',duration:5,ratio:'16:9',references:[]};
let documentValue={id:'workflow',revision:0,nodes:[{id:'video',type:'video_generation',position:{x:0,y:0},data:{label:'Video',prompt:'Synthetic coast'}}],edges:[]};
const beforeCapture=()=>captureCanvasVideoContext({nodeId:'video',read:()=>documentValue,assertAvailable:()=>{},flush:async current=>{if(hold)await hold;return{...current,revision:++saved}}});
const render=(language='en',source=canvas)=>flushSync(()=>root.render(h(H3ContextAction,{source,language,guardKey:guard,...(source?.kind==='canvas'?{beforeCapture}:{}),onApplyPrompt:prompt=>applied.push(prompt)})));
const mark=(name,value)=>{check(value,name);checks.push(name)};
const button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes(text));
const click=async el=>{el.scrollIntoView({block:'nearest'});await paint();const b=el.getBoundingClientRect(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);check(el.contains(document.elementFromPoint(x,y)),'Pointer target reachable');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});await paint()};
runRendererAudit(async()=>{
 render();await paint();mark('mount performs no inspection or submission',calls.length===0&&saved===0);
 hold=new Promise(resolve=>release=resolve);await click(button('Interpret context'));
 mark('Canvas inspection waits for save acknowledgement',calls.length===0);release();hold=undefined;
 await wait(()=>button('Start context'),'saved inspection');mark('Canvas sends acknowledged identity only',calls[0].source.expectedNodeRevision===1&&Object.keys(calls[0].source).sort().join(',')==='expectedNodeRevision,kind,nodeId,workflowId');
 confirm=false;await click(button('Start context'));mark('declining never starts paid operation',calls.length===1);
 confirm=true;await click(button('Start context'));await wait(()=>button('Query known'),'known receipt');await click(button('Query known'));await wait(()=>host.querySelector('textarea'),'preview');
 mark('successful interpretation only previews and records usage',applied.length===0&&host.textContent.includes('42 tokens')&&host.querySelector('textarea').value==='Enhanced synthetic coast');
 const starts=calls.filter(r=>r.operation==='interpret').length;await click(button('Apply to current'));await wait(()=>applied.length===1,'explicit apply');
 mark('apply rechecks saved source and receipt without resubmitting',saved===3&&applied[0]==='Enhanced synthetic coast'&&calls.filter(r=>r.operation==='interpret').length===starts);
 await auditBridge().capture('h3-context-canvas-en');
 guard='new-chat';receipt=undefined;unknown=true;render('zh',chat);await paint();await click(button('理解上下文'));await wait(()=>button('开始上下文'),'chat inspect');await click(button('开始上下文'));await wait(()=>host.textContent.includes('受理结果不明'),'unknown');
 mark('unknown acceptance has no retry or query without task ID',!button('开始上下文')&&!button('查询原任务'));
 await auditBridge().capture('h3-context-chat-zh-unknown');
 unknown=false;long=true;receipt=undefined;guard='long';render('en',chat);await paint();await click(button('Interpret context'));await wait(()=>button('Start context'),'long inspect');await click(button('Start context'));await wait(()=>button('Query known'),'long receipt');await click(button('Query known'));await wait(()=>host.querySelector('textarea'),'long preview');
 mark('long output is retained in full and never silently applied',host.querySelector('textarea').value.length===10001&&button('Apply to current').disabled&&applied.length===1);
 long=false;receipt={receiptId:'context-receipt',state:'succeeded',prompt:'Enhanced synthetic coast'};guard='scope';scopeValid=true;render('en',chat);await paint();await click(button('Interpret context'));await wait(()=>button('Apply to current'),'scope preview');scopeValid=false;await click(button('Apply to current'));await wait(()=>host.querySelector('[role=alert]'),'scope failure');
 mark('changed account or input scope blocks application',applied.length===1);
 scopeValid=true;receipt=undefined;guard='late';hold=new Promise(resolve=>release=resolve);render('en',canvas);await paint();await click(button('Interpret context'));guard='changed-draft';render('en',canvas);await paint();const before=calls.length;release();hold=undefined;await paint();
 mark('late save cannot inspect or overwrite a newer draft',calls.length===before&&!host.querySelector('[data-h3-context-panel]'));
 flushSync(()=>root.unmount());return{checks};
});
`
it('ContextIR explicit Chat and Canvas interactions preserve drafts and wait for saved inputs',async()=>{
 const audit=await runElectronRendererAudit<{checks:string[]}>({label:'h3-context-action',module,width:1100,height:850,graphics:'warp',timeoutMs:90000})
 expect(audit.result.checks).toHaveLength(10)
},100000)
