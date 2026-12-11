import {expect,it} from 'vitest'
import {runElectronRendererAudit} from '../../../../test-support/runElectronRendererAudit'
const module=`
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {H3RegenerationAction,capturedChatH3RegenerationSource} from '/src/renderer/src/components/generation/H3RegenerationAction.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);host.style.padding='24px';
const root=createRoot(host),calls=[],checks=[];let confirm=true,unknown=false,receipt,hold,resolveHeld;
window.confirm=()=>confirm;
window.videoTool={miniMaxRegeneration:async request=>{
 calls.push(structuredClone(request));
 if(request.operation==='inspect'){if(hold)await hold;return{kind:'inspection',sourceTaskEligible:true,baseVideoEligible:true,receipts:receipt?[receipt]:[]}}
 if(request.operation==='start'){receipt={receiptId:'opaque-receipt',method:request.method,state:unknown?'submission_unknown':'queued'};if(unknown)throw Error('lost mock response');return receipt}
 receipt={...receipt,state:'succeeded',result:{kind:'video_task',taskId:'new-local-task',conversationId:'chat-1'}};return receipt;
}};
const task={id:'original',conversationId:'chat-1',provider:'minimax',adapterId:'minimax.h3',model:'MiniMax-H3',mode:'text_only',status:'succeeded',createdAt:'2026-10-16',updatedAt:'2026-10-16',acceptedRecipe:{version:1,inputSnapshot:{prompt:'Frozen',references:[]},configurationSnapshot:{provider:'minimax',model:'MiniMax-H3',modelConfigId:'model-1',generationMode:'text_only',resolution:'768p',ratio:'16:9',duration:5,generateAudio:false}}};
const source=capturedChatH3RegenerationSource(task),mark=(name,value)=>{check(value,name);checks.push(name)};
const render=(language='en',s=source)=>{flushSync(()=>root.render(h(H3RegenerationAction,{source:s,language})))};
const button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes(text));
const click=async el=>{el.scrollIntoView({block:'nearest'});await paint();const b=el.getBoundingClientRect(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);check(el.contains(document.elementFromPoint(x,y)),'Pointer target reachable');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});await paint()};
runRendererAudit(async()=>{
 render();await paint();mark('mount does not inspect upload or submit',calls.length===0);
 await click(button('Regenerate original'));await wait(()=>button('Use original task'),'inspection controls');
 mark('opening inspects only local ownership',calls.length===1&&calls[0].operation==='inspect'&&Object.keys(calls[0].source).sort().join(',')==='conversationId,kind,taskId');
 confirm=false;await click(button('Use original task'));mark('declining action never starts',calls.length===1);
 confirm=true;await click(button('Use original task'));await wait(()=>button('Query known'),'known receipt');
 mark('one explicit start preserves original local source',calls.filter(r=>r.operation==='start').length===1&&calls.at(-1).method==='source_task'&&calls.at(-1).source.taskId==='original');
 await click(button('Query known'));await wait(()=>host.textContent.includes('original project history'),'adopted result');
 mark('known task recovery does not repeat generation',calls.filter(r=>r.operation==='start').length===1);
 await auditBridge().capture('h3-regeneration-chat-en');
 render('zh',{...source,taskId:'second'});receipt=undefined;unknown=true;await paint();
 await click(button('按原请求'));await wait(()=>button('使用原视频'),'Chinese controls');
 await click(button('使用原视频'));await wait(()=>host.textContent.includes('受理结果不明'),'unknown receipt');
 mark('uncertain acceptance blocks alternate path',!button('使用原视频')&&!button('使用 7 天')&&!button('查询原任务'));
 const starts=calls.filter(r=>r.operation==='start').length;
 await click(button('按原请求'));await click(button('按原请求'));await paint();
 mark('reopen uses inspection instead of automatic retry',calls.filter(r=>r.operation==='start').length===starts);
 await auditBridge().capture('h3-regeneration-chat-zh-unknown');
 receipt=undefined;unknown=false;hold=new Promise(resolve=>{resolveHeld=resolve});
 render('en',{...source,taskId:'late-old'});await paint();await click(button('Regenerate original'));
 render('en',{...source,taskId:'newer'});await paint();resolveHeld();hold=undefined;await paint();
 mark('late inspection cannot overwrite newer source panel',!host.querySelector('[data-h3-regeneration-panel]'));
 mark('non-original H3 Max and 2K are ineligible',!capturedChatH3RegenerationSource({...task,model:'MiniMax-H3-Max'})&&!capturedChatH3RegenerationSource({...task,acceptedRecipe:{...task.acceptedRecipe,configurationSnapshot:{...task.acceptedRecipe.configurationSnapshot,resolution:'2k'}}}));
 flushSync(()=>root.unmount());return{checks,starts};
});
`
it('H3 explicit result action is isolated, bilingual and never retries an unknown generation',async()=>{
 const audit=await runElectronRendererAudit<{checks:string[];starts:number}>({label:'h3-regeneration-result-action',module,width:1100,height:760,graphics:'warp',timeoutMs:90000})
 expect(audit.result.checks).toHaveLength(9)
},100000)
