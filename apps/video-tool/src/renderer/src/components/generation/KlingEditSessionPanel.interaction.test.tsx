import {expect,it} from 'vitest'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {runElectronRendererAudit} from '../../../../test-support/runElectronRendererAudit'
import {createKlingEditSessionMedia} from '../../../../test-support/klingEditSessionMedia'
const scenario=(sourcePreview:string)=>`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {KlingEditSessionPanel} from '/src/renderer/src/components/generation/KlingEditSessionPanel.tsx';
import {KlingVideoControls} from '/src/renderer/src/components/generation/KlingVideoControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:20px;max-width:760px;margin:auto';const root=createRoot(host),calls=[],checks=[],applied=[];
let confirm=true,receipt,unknown=false,hold,release,guard='original',saved=0,valid=true,value;const preview=${JSON.stringify(sourcePreview)};
window.confirm=()=>confirm;
window.videoTool={klingEditSession:async request=>{
 calls.push(structuredClone(request));
 if(request.operation==='inspect')return{kind:'inspection',receipt:valid?receipt:undefined};
 if(request.operation==='initialize'){receipt={receiptId:'local-receipt',state:unknown?'initialization_unknown':'ready',expiresAt:new Date(Date.now()+86400000).toISOString(),selectionRevision:0,fps:24,totalFrames:48,sourcePreview:preview,selections:[]};if(unknown)throw Error('lost');return structuredClone(receipt)}
 if(request.operation==='preview'){receipt={...receipt,previewRevision:receipt.selectionRevision,selectionPreview:preview};return structuredClone(receipt)}
 const selections=structuredClone(receipt.selections);
 if(request.operation==='add'){let selection=selections.find(x=>x.frameIndex===request.frameIndex);if(!selection){selection={frameIndex:request.frameIndex,points:[]};selections.push(selection)}selection.points.push(...request.points)}
 if(request.operation==='delete'){for(const s of selections)s.points=s.points.filter(p=>!request.points.some(q=>q.x===p.x&&q.y===p.y))}
 receipt={...receipt,selectionRevision:receipt.selectionRevision+1,selections:request.operation==='clear'?[]:selections.filter(s=>s.points.length),selectionPreview:undefined,previewRevision:undefined};return structuredClone(receipt);
}};
const canvas={kind:'canvas',workflowId:'workflow',nodeId:'video',expectedNodeRevision:0},chat={kind:'chat',conversationId:'chat',modelConfigId:'model',video:{kind:'asset',assetId:'source'}};
const beforeCapture=async()=>{if(hold)await hold;return{...canvas,expectedNodeRevision:++saved}};
const render=(language='en',source=canvas)=>flushSync(()=>root.render(h(KlingEditSessionPanel,{source,language,guardKey:guard,...(source?.kind==='canvas'?{beforeCapture}:{}),value,onChange:next=>{value=next;applied.push(next)}})));
const mark=(name,v)=>{check(v,name);checks.push(name)},button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent.includes(text));
const click=async el=>{check(el,'target exists');el.scrollIntoView({block:'center'});await paint();const b=el.getBoundingClientRect(),x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2);check(el.contains(document.elementFromPoint(x,y)),'target reachable');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});await paint()};
runRendererAudit(async()=>{
 render();await paint();mark('mount makes no network or storage action',calls.length===0&&saved===0);
 hold=new Promise(resolve=>release=resolve);await click(button('Multimodal selection'));mark('Canvas inspection waits for explicit save',calls.length===0);release();hold=undefined;await wait(()=>button('Initialize source'),'saved inspect');
 mark('Canvas sends acknowledged identity not URLs',calls[0].source.expectedNodeRevision===1&&!JSON.stringify(calls[0]).includes('http'));
 confirm=false;await click(button('Initialize source'));mark('cancel blocks initialization',calls.length===1);
 confirm=true;await click(button('Initialize source'));await wait(()=>host.querySelector('video')?.videoWidth===720,'local source decoded');
 const source=host.querySelector('video');mark('renderer source is local Blob not remote transport',source.src.startsWith('blob:'));
 const before=calls.length;await click(source);mark('point picking is local and normalized',calls.length===before&&host.textContent.includes('0.500,0.500'));
 await click(button('Submit add'));await wait(()=>button('Delete point'),'saved point');mark('point mutation uses opaque receipt/revision/action',calls.at(-1).operation==='add'&&calls.at(-1).points[0].x===.5&&calls.at(-1).expectedRevision===0&&!!calls.at(-1).actionId);
 await click(button('Preview selection'));await wait(()=>host.querySelector('video[aria-label="Selection preview"]')?.readyState>=2,'masked preview');mark('preview does not create or apply generation',!applied.some(Boolean)&&calls.every(r=>r.operation!=='create'));
 await click(button('Use this selection'));await wait(()=>applied.some(Boolean),'explicit apply');mark('apply re-inspects before storing safe settings',calls.at(-1).operation==='inspect'&&Object.keys(value).sort().join(',')==='editMode,quality,receiptId,selectionRevision');
 await auditBridge().capture('kling-selection-ready-en');
 const mutations=calls.filter(r=>r.operation!=='inspect').length;await setAuditValue(host.querySelector('textarea'),'flicker');mark('editing native options invalidates applied receipt without paid actions',value===undefined&&calls.filter(r=>r.operation!=='inspect').length===mutations);await click(button('Use this selection'));await wait(()=>value?.negativePrompt==='flicker','reapply options');mark('changed native options require explicit reapplication',value.negativePrompt==='flicker'&&calls.at(-1).operation==='inspect');
 await click(button('Delete point'));await wait(()=>!button('Delete point'),'deleted exact point');mark('delete invalidates selection preview and applied receipt',!host.querySelector('video[aria-label="Selection preview"]')&&value===undefined);
 await click(button('Add local point'));await click(button('Submit add'));await wait(()=>button('Delete point'),'new saved point');await click(button('Clear remote'));await wait(()=>!button('Delete point'),'clear');mark('clear is explicit and keeps source',!!host.querySelector('video')&&calls.at(-1).operation==='clear');
 const paid=calls.filter(r=>r.operation!=='inspect').length;guard='new-model';render('zh',chat);await paint();mark('model or source switch does not auto-call',calls.filter(r=>r.operation!=='inspect').length===paid&&!host.querySelector('[data-kling-edit-panel]'));
 receipt=undefined;unknown=true;await click(button('多模态选区'));await wait(()=>button('初始化原视频'),'chat inspect');await click(button('初始化原视频'));await wait(()=>host.textContent.includes('受理结果不明'),'unknown');mark('unknown acceptance has no automatic resubmit',!button('初始化原视频')&&calls.filter(r=>r.operation==='initialize').length===2);
 await auditBridge().capture('kling-selection-unknown-zh');
 unknown=false;receipt={receiptId:'local-receipt',state:'ready',expiresAt:new Date(Date.now()+86400000).toISOString(),selectionRevision:1,fps:24,totalFrames:48,sourcePreview:preview,selections:[{frameIndex:0,points:[{x:.5,y:.5}]}],previewRevision:1,selectionPreview:preview};guard='narrow';document.documentElement.dataset.theme='dark';await auditBridge().viewport({width:480,height:900,zoom:1});render('zh',chat);await paint();await click(button('多模态选区'));await wait(()=>button('使用此选区'),'narrow');
 mark('narrow panel has no horizontal overflow',host.scrollWidth<=host.clientWidth+1&&document.documentElement.scrollWidth<=window.innerWidth+1);await click(button('使用此选区'));await auditBridge().capture('kling-selection-narrow-dark-zh');
 valid=false;const count=applied.filter(Boolean).length;await click(button('使用此选区'));await wait(()=>host.querySelector('[role=alert]'),'changed scope');mark('changed ownership blocks applying',applied.filter(Boolean).length===count);
 valid=true;receipt=undefined;guard='late';hold=new Promise(resolve=>release=resolve);render('en',canvas);await paint();await click(button('Multimodal selection'));guard='newer';render('en',canvas);await paint();const old=calls.length;release();hold=undefined;await paint();mark('late saved input cannot inspect a newer draft',calls.length===old&&!host.querySelector('[data-kling-edit-panel]'));
 const settings={receiptId:'r',selectionRevision:0,editMode:'removal',quality:'std'};
 flushSync(()=>root.render(h(KlingVideoControls,{mode:'edit',supportsEditSession:true,value:{editSession:settings},onChange:()=>{},chinese:false})));await paint();mark('exact safe capability does not misclassify receipt',!host.querySelector('[role=status]'));
 flushSync(()=>root.render(h(KlingVideoControls,{mode:'edit',supportsEditSession:false,value:{editSession:settings},onChange:()=>{},chinese:false})));await paint();mark('other models preserve unsupported receipt warning',!!host.querySelector('[role=status]'));
 flushSync(()=>root.unmount());return{checks};
});
`
it('Kling edit session explicit point/preview/apply interactions in actual Electron preserve source and never auto-submit',async()=>{
 const root=join(process.cwd(),'../../tmp/kling-edit-ui');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'case-'))
 try{const media=await createKlingEditSessionMedia(dir);const audit=await runElectronRendererAudit<{checks:string[]}>({label:'kling-edit-session',module:scenario('data:video/mp4;base64,'+media.sourceBytes.toString('base64')),width:1000,height:950,graphics:'warp',timeoutMs:90000});expect(audit.result.checks).toHaveLength(20)}finally{await rm(dir,{recursive:true,force:true})}
},100000)
