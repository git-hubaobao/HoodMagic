import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps native Canvas results compact without losing separate work, media, original navigation or unknown state', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-final-canvas-result-compaction', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    width: 1000, height: 800, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeConversationMessages} from '/src/renderer/src/features/creative/CreativeConversationMessages.tsx';
import {creativeObjectLocateRequest} from '/src/renderer/src/features/creative/creativeObjectNavigation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-11T00:00:00Z',calls=[],opened=[],located=[],graph={kind:'workflow',id:'real-workflow',revision:4},createdGraph={kind:'workflow',id:graph.id},native={kind:'task',id:'real-native-task'},nodes=['reference','prompt','generation'].map(id=>({kind:'canvas_node',id,parentId:graph.id,revision:4})),createdThenApplied=[native,createdGraph,graph,...nodes];let language='en';
const api={creative:async request=>{calls.push(structuredClone(request));check(request.type==='artifactPresentation'&&request.projectId==='P','Only Main-scoped read projections are allowed');return{result:request.refs.map(ref=>({ref,title:ref.kind==='workflow'?'Actual editable Canvas':ref.kind==='task'?'Same name as a canvas':ref.id,sourceRevision:ref.revision,state:ref.id==='unknown-media'?'outcome_unknown':ref.id==='missing-node'?'unavailable':'available',readOnly:false,openable:!['unknown-media','missing-node'].includes(ref.id),...(ref.id==='actual-image'?{mediaKind:'image',mediaUrl:'hoodmagic-image://original/image'}:ref.id==='actual-audio'?{mediaKind:'audio',mediaUrl:'hoodmagic-media://original/audio'}:{})}))}}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;width:100vw;display:block;overflow:auto;box-sizing:border-box';const root=createRoot(host);
const answer=()=>host.querySelector('[data-message-id="answer"]');
const render=(refs=createdThenApplied)=>flushSync(()=>root.render(h('div',{className:'creative-messages',style:{height:'100vh',boxSizing:'border-box'}},h(CreativeConversationMessages,{messages:[{id:'input',role:'user',text:'Create an editable image-to-image Canvas',createdAt:at,turnId:'turn'},{id:'answer',role:'assistant',text:'The editable workflow is ready. Add your reference image to continue.',createdAt:at,turnId:'turn',refs}],events:[{projectId:'P',sessionId:'A',turnId:'turn',sequence:1,partId:'original',type:'tool_summary',state:'reconciliation_required',messageZh:'请核对原操作',messageEn:'Check the original action'}],projectId:'P',sessionId:'A',api,language,onCopy(){},onSave(){},onOpen:(...args)=>{opened.push(args);located.push(creativeObjectLocateRequest(...args))}}))));
const ready=()=>wait(()=>[...answer().querySelectorAll('[data-object-id]')].every(element=>element.dataset.artifactState),'authoritative Main projections');
runRendererAudit(async()=>{
 render();await ready();const anchor=answer();check(answer().querySelectorAll('.creative-artifact-card').length===1,'Create then apply receipts produce one precise Canvas card');check(answer().querySelectorAll('.creative-result-objects').length===2&&!answer().querySelector('.creative-artifact-locator'),'Node/task locators are truly on demand');check(calls.length===1&&calls[0].refs[0].id===graph.id&&calls[0].refs[0].revision===4,'Closed groups only read the precise captured parent, not its unversioned alias or hidden nodes');check(createdThenApplied.length===6&&createdGraph.revision===undefined,'Presentation does not mutate the original create/apply references');check(answer().textContent.includes('Needs reconciliation')&&answer().textContent.includes('The editable workflow is ready.'),'Unknown and readable body stay visible');
 const group=answer().querySelector('.creative-result-objects');await click(group.querySelector('summary'));await wait(()=>group.querySelectorAll('.creative-artifact-locator').length===3,'actual node locators');await ready();check(group.querySelectorAll('.creative-artifact-card').length===0,'Expanded nodes stay compact');for(const node of nodes)check(calls.some(call=>call.refs.some(ref=>ref.id===node.id&&ref.parentId===graph.id&&ref.revision===4)),'Projection retains exact parent/revision for '+node.id);await click(group.querySelector('[data-object-id="prompt"] button'));check(JSON.stringify(opened)===JSON.stringify([['canvas_node','prompt','P',nodes[1]]]),'Node opens its original native identity');check(JSON.stringify(located[0])===JSON.stringify({type:'locateObject',projectId:'P',objectKind:'canvas_node',objectId:'prompt',parentId:graph.id,revision:4}),'Native request keeps exact original workflow and captured version');
 const taskGroup=answer().querySelectorAll('.creative-result-objects')[1];await click(taskGroup.querySelector('summary'));await ready();check(taskGroup.querySelector('[data-object-id="real-native-task"]'),'Unproven task alias is retained separately');await click(taskGroup.querySelector('button'));check(opened[1][0]==='task'&&opened[1][1]===native.id,'Task retains its own native action');await click(group.querySelector('summary'));await click(taskGroup.querySelector('summary'));await paint();check(!answer().querySelector('.creative-artifact-locator'),'Collapsing unmounts the low-level locators');
 const layouts=[];for(const theme of ['dark','light'])for(const locale of ['zh','en']){language=locale;document.documentElement.dataset.theme=theme;render();await auditBridge().viewport({width:720,height:800,zoom:1});await paint();check(answer()===anchor,'Theme/locale retains message anchor');check(!answer().querySelector('.creative-artifact-locator')&&answer().querySelectorAll('.creative-artifact-card').length===1,'Locale/theme cannot unfold results');const message=answer().getBoundingClientRect(),user=host.querySelector('.creative-message.user').getBoundingClientRect();check(user.left>message.left+40&&message.height<420,'Role alignment or compact message height regressed');check(document.documentElement.scrollWidth<=innerWidth+1&&host.scrollWidth<=host.clientWidth+1,'No narrow horizontal overflow');layouts.push({theme,language:locale,answerHeight:message.height});await auditBridge().capture('canvas-results-'+theme+'-'+locale);}
 language='en';await auditBridge().viewport({width:1000,height:800,zoom:1});
 const second={kind:'workflow',id:'independent-workflow',revision:4},secondNode={kind:'canvas_node',id:'prompt',parentId:second.id,revision:4},missing={kind:'canvas_node',id:'missing-node',parentId:graph.id,revision:4},documentRef={kind:'document',id:'separate-script',revision:2},image={kind:'library_entry',id:'actual-image'},audio={kind:'generation_run',id:'actual-audio'},unknown={kind:'generation_run',id:'unknown-media'};
 render([native,{kind:'task',id:'unrelated-task'},graph,...nodes,missing,second,secondNode,documentRef,image,audio,unknown]);await ready();check(answer().querySelectorAll('.creative-artifact-card').length===6,'Independent workflows/documents/media retain complete cards');check(answer().querySelector('img')&&answer().querySelector('audio'),'Real image and audio previews remain full');check(answer().querySelector('[data-object-id="unknown-media"]').textContent.includes('Outcome requires reconciliation'),'Unknown media state must remain visible');const groups=[...answer().querySelectorAll('.creative-result-objects')];check(groups.length===3&&groups[2].textContent.includes('(2)'),'Distinct tasks are retained, never guessed away by title');await click(groups[0].querySelector('summary'));await click(groups[1].querySelector('summary'));await click(groups[2].querySelector('summary'));await ready();check(groups[0].querySelectorAll('.creative-artifact-locator').length===4&&groups[1].querySelectorAll('.creative-artifact-locator').length===1&&groups[2].querySelectorAll('.creative-artifact-locator').length===2,'Each actual parent and task is independently accessible');check(groups[0].querySelector('[data-object-id="missing-node"] button').disabled&&groups[0].textContent.includes('Object or original unavailable'),'Compact Main-unavailable node remains readable and disabled');check(calls.some(call=>call.refs.some(ref=>ref.id==='prompt'&&ref.parentId===second.id)),'Same-ID node in another Canvas retains parent-scoped projection');await click(groups[0].querySelector('[data-object-id=prompt] button'));await click(groups[1].querySelector('[data-object-id=prompt] button'));check(located.at(-2).objectId===located.at(-1).objectId&&located.at(-2).parentId===graph.id&&located.at(-1).parentId===second.id&&located.at(-1).revision===4,'Same-ID nodes in different Canvas objects retain distinct native locate requests');await auditBridge().capture('independent-workflows-and-media-preserved');
 check(calls.every(call=>call.type==='artifactPresentation'),'Result layout never writes or resubmits unknown work');root.unmount();return{oneCanvasCard:true,createApplyParentRefined:true,durableRefsUnchanged:true,nodesOnDemand:true,taskNotGuessedAway:true,originalNativeActions:true,parentVersionProjection:true,independentResultsRetained:true,mediaPreviewsRetained:true,unknownVisible:true,mainOpenableEnforced:true,messageAnchorRetained:true,userRoleAligned:true,layouts,readOnly:true,boundary:'Production Renderer components and CSS in isolated Electron with controlled public Main projections; real packaged App and Main/runtime are separately verified by root.'};
});`,
  })
  expect(result).toMatchObject({ oneCanvasCard: true, nodesOnDemand: true, taskNotGuessedAway: true, originalNativeActions: true, parentVersionProjection: true, independentResultsRetained: true, mediaPreviewsRetained: true, unknownVisible: true, mainOpenableEnforced: true, messageAnchorRetained: true, userRoleAligned: true, readOnly: true })
}, 70_000)

it('puts the real Chat image before secondary receipts and locates its exact task by keyboard', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-chat-image-reply-navigation', evidenceDirectory: 'creative-assistant-result-delivery',
    width: 900, height: 800, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeConversationMessages} from '/src/renderer/src/features/creative/CreativeConversationMessages.tsx';
import {creativeObjectLocateRequest} from '/src/renderer/src/features/creative/creativeObjectNavigation.ts';
import {requestCreativeNativeTargetReveal,CreativeChatTextRevealStore} from '/src/renderer/src/features/creative/CreativeNativeTargetReveal.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-12-10T00:00:00Z',image={kind:'image_task',id:'original-image-task',parentId:'actual-chat'},chat={kind:'task',id:image.parentId},other={kind:'task',id:'unrelated-chat'};
const calls=[],located=[],focused=[];
const api={creative:async request=>{calls.push(request);return{result:request.refs.map(ref=>({ref,title:'Black Shiba Inu',state:'available',openable:true,readOnly:true,...(ref.kind==='image_task'?{mediaKind:'image',mediaUrl:'hoodmagic-image://artifact/ui-image-0',imageDelivery:{requestedCount:1,originals:[{id:'verified-avatar',outputIndex:0,mediaUrl:'hoodmagic-image://artifact/ui-image-0'}]}}:{})}))}}};
const onOpen=(...args)=>{const request=creativeObjectLocateRequest(...args);located.push(request);
 const source={available:true,owner:{kind:'chat',workspaceItemId:request.parentId,messageId:request.objectId},legacyTaskId:request.objectId};
 const reveal=requestCreativeNativeTargetReveal({id:request.parentId,targetId:request.objectId,media:'image',source},'chat',{
  text:new CreativeChatTextRevealStore(),generation:{requestFocus:result=>focused.push(result),snapshot:()=>undefined,consume(){}}
 });check(reveal==='generation','Uses native generation result focus');
};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;display:block;overflow:auto';const root=createRoot(host);
const messages=[{id:'input',role:'user',text:'用 Chat 生成一张黑色柴犬头像',createdAt:at,turnId:'turn'},{id:'answer',role:'assistant',text:'Black Shiba Inu avatar',createdAt:at,turnId:'turn',status:'completed',refs:[chat,other,image]}];
const events=[{projectId:'P',sessionId:'S',turnId:'turn',sequence:1,type:'status',state:'completed'}];
const render=language=>flushSync(()=>root.render(h(CreativeConversationMessages,{messages,events,projectId:'P',sessionId:'S',api,language,onCopy(){},onOpen})));
const press=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint();};
runRendererAudit(async()=>{
 render('en');const answer=host.querySelector('[data-message-id="answer"]');
 const original=await wait(()=>{const img=answer.querySelector('img');return img?.complete&&img.naturalWidth>0&&img;},'managed original decoded within the reply');
 const media=original.closest('.creative-artifact-card'), activity=answer.querySelector('[data-testid="creative-turn-activity"]');
 check(answer.querySelector('.creative-artifact-card')===media,'Primary Chat image follows neither the workspace shell nor unrelated work');
 check(!answer.querySelector('.creative-artifact-card[data-object-id="actual-chat"]')&&answer.querySelector('[data-object-id="unrelated-chat"]'),'Only the proven Chat shell becomes secondary');
 check(media.compareDocumentPosition(activity)&Node.DOCUMENT_POSITION_FOLLOWING,'Verified result precedes secondary operation receipts');
 check(media.textContent.includes('1 original image available')&&media.querySelectorAll('img').length===1,'Display exactly one verified original; the legacy alias is not a second image');
 const open=media.querySelector('button');check(open.textContent==='Open in Chat','Native destination is explicit');
 open.focus();await press('Enter');check(document.activeElement===open,'A settled fixture action does not move focus to an unrelated chat');
 check(JSON.stringify(located)===JSON.stringify([{type:'locateObject',projectId:'P',objectKind:'image_task',objectId:image.id,parentId:chat.id}]),'One activation locates the exact unversioned native task and its parent');
 check(focused[0].owner.workspaceItemId===chat.id&&focused[0].legacyTaskId===image.id,'Reveal routes back to the same Chat and image task');
 check(calls.every(call=>call.type==='artifactPresentation')&&!calls.some(call=>call.refs.some(ref=>ref.id===chat.id)),'Never generate or eagerly read the closed shell');
 render('zh');await auditBridge().viewport({width:800,height:640,zoom:1.25});await paint();check(media.querySelector('button').textContent==='在 Chat 中打开'&&document.activeElement===open,'Locale switch preserves the exact focused result entry');
 check(host.scrollWidth<=host.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'Result and its button fit the minimum zoomed window');
 await auditBridge().capture('chat-image-result');return {navigationCount:located.length,workspaceItemId:chat.id,taskId:image.id,decoded:original.naturalWidth>0};
});`,
  })
  expect(result).toEqual({ navigationCount: 1, workspaceItemId: 'actual-chat', taskId: 'original-image-task', decoded: true })
}, 65_000)

it('keeps the concrete preflight rejection visible without offering a shell Chat as a result', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-chat-image-preflight-rejection', evidenceDirectory: 'creative-assistant-result-delivery',
    width: 900, height: 800, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeConversationMessages} from '/src/renderer/src/features/creative/CreativeConversationMessages.tsx';
import {auditBridge,assertAudit as check,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-12-10T00:00:00Z',refs=[{kind:'task',id:'empty-chat'}],calls=[];
const error={code:'image_input_unsupported',scope:'input',retryable:false,messageEn:'This model does not support 500 × 500. Choose a supported size.',messageZh:'当前模型不支持 500 × 500，请选择受支持的尺寸。'};
const api={creative:async request=>{calls.push(request);return {result:[]};}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;display:block;overflow:auto';const root=createRoot(host);
const messages=[{id:'input',role:'user',text:'用 Chat 生成一张 500 × 500 黑色柴犬头像',createdAt:at,turnId:'turn'},{id:'answer',role:'assistant',text:'I could not generate this image.',createdAt:at,turnId:'turn',status:'failed_before_submit',refs}];
const events=[{projectId:'P',sessionId:'S',turnId:'turn',sequence:1,type:'tool_summary',partId:'generation-rejected',tool:'chat_image_generate',state:'failed_before_submit',activity:{category:'generate',action:{en:'Generate Chat image',zh:'生成 Chat 图片'},detail:{en:'Image · 500 × 500',zh:'图片 · 500 × 500'},result:{en:'Generation was not submitted: '+error.messageEn,zh:'未提交生成：'+error.messageZh}}},{projectId:'P',sessionId:'S',turnId:'turn',sequence:2,type:'status',state:'completed'}];
const render=language=>flushSync(()=>root.render(h(CreativeConversationMessages,{messages,events,projectId:'P',sessionId:'S',api,language,onCopy(){},onOpen(){throw new Error('Unexpected native open');}})));
runRendererAudit(async()=>{
 for(const [language,reason,other] of [['en',error.messageEn,error.messageZh],['zh',error.messageZh,error.messageEn]]){
  render(language);const answer=host.querySelector('[data-message-id="answer"]');
  check(answer.textContent.includes(reason)&&!answer.textContent.includes(other),'A concrete safe reason is already visible in the active language');
  check(!answer.querySelector('.creative-artifact-card')&&!answer.querySelector('img'),'An empty Chat cannot be displayed as the missing avatar');
  check(!answer.querySelector('[data-testid="creative-turn-activity"]').open,'Detailed operation history stays collapsed');
 }
 check(calls.length===0,'No artifact is read for the closed shell and the Renderer never submits');
 await auditBridge().capture('chat-image-preflight');return {requests:calls.length,reasonVisible:true};
});`,
  })
  expect(result).toEqual({ requests: 0, reasonVisible: true })
}, 65_000)
