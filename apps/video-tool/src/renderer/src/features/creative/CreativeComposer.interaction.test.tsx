import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('reuses the shared chat composer surface and actions while preserving readiness, IME, references and unknown input boundaries', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-shared-composer',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    graphics: 'warp', width: 1280, height: 820, timeoutMs: 50_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx';
import {ChatComposerShell} from '/src/renderer/src/components/generation/ChatComposerShell.tsx';
import {MediaComposer,ComposerPrompt,ComposerSubmit} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='width:100vw;height:100vh;display:block;overflow:auto';const root=createRoot(host);
const at='2026-11-11T00:00:00Z',session={id:'session-A',projectId:'project-A',kind:'session',revision:7,createdAt:at,updatedAt:at,value:{title:'Chat A',workspaceId:'workspace-A',role:'primary',lifecycle:'active',draft:'',messages:[]}};
const ready={runtime:{state:'ready'},effectiveModel:{modelConfigId:'actual-model',label:'Actual default model with a long display name',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'actual-model',label:'Actual default model with a long display name',providerLabel:'Local provider',state:'ready'},{modelConfigId:'second-model',label:'Other model',providerLabel:'Local provider',state:'untested'},{modelConfigId:'unavailable',label:'Unavailable model',providerLabel:'Local provider',state:'unavailable'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]};
const original={kind:'library_entry',id:'actual-reference',revision:8,placementId:'actual-placement',placementRevision:4,contentHash:'a'.repeat(64),label:'Actual reference with a deliberately long filename.png',inputSupport:'tool_reference'};
let language='en',draft='A preserved creative request',state='idle',readiness=ready,busy=false,submitting=false,context=[original],sendFailure=false;const sends=[],controls=[],models=[],adds=[],compositions=[],previews=[];let settings=0;
const c=(zh,en)=>language==='zh'?zh:en;
const props=()=>({session,readiness:readiness?{...readiness,run:{state}}:undefined,draft,language,busy,submitting,context,projectSlot:h(SelectMenu,{className:'media-composer__choice',appearance:'text',value:'project-A',ariaLabel:c('当前项目','Current project'),options:[{value:'project-A',label:c('当前长名称创作项目','Current project with a long title')}],onChange(){}}),onDraft:text=>{draft=text;render()},onSend:async()=>{sends.push({sessionId:session.id,draft,context:structuredClone(context)});if(sendFailure)throw Error('fixture submission outcome is unknown')},onModel:id=>models.push(id),onAdd:kind=>adds.push(kind),onPreviewReference:reference=>previews.push(reference),onRemoveContext:index=>{context=context.filter((_,i)=>i!==index);render()},onControl:action=>controls.push({sessionId:session.id,action}),onOpenSettings:()=>settings++,onComposition:(active,text)=>compositions.push({active,text})});
const render=()=>flushSync(()=>root.render(h('section',null,h(CreativeComposer,props()),h('div',{'data-control-composer':true,style:{width:'min(600px,calc(100vw - 48px))',margin:'0 auto'}},h(ChatComposerShell,{mediaKind:'image',statusSlot:h('output',null,'Shared host status')},h(MediaComposer,{variant:'chat',prompt:h(ComposerPrompt,{value:draft,readOnly:true,'aria-label':'Shared control prompt'}),parameters:null,submit:h(ComposerSubmit,{label:'Shared control send',onClick(){}})}))))));
const form=()=>host.querySelector('.creative-composer'),input=()=>form().querySelector('textarea'),send=()=>form().querySelector('button[type=submit]');
const key=async init=>{flushSync(()=>input().dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init})));await paint()};
const submitForm=async()=>{flushSync(()=>form().dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await paint()};
const transparent=element=>getComputedStyle(element).backgroundColor==='rgba(0, 0, 0, 0)';
runRendererAudit(async()=>{
 const layout=[];
 for(const theme of ['light','dark'])for(const locale of ['zh','en'])for(const width of [1280,800,420]){
  language=locale;document.documentElement.dataset.theme=theme;await auditBridge().viewport({width,height:820,zoom:1});render();await paint();
  const card=form().querySelector('.dream-composer-card'),composer=card.querySelector('.media-composer[data-composer-variant=chat]'),field=input(),reference=host.querySelector('[data-control-composer] .media-composer__textarea'),sharedSend=host.querySelector('[data-control-composer] .media-composer__send'),action=send();
  check(!card.querySelector('.dream-composer-status-slot')&&host.querySelector('[data-control-composer] .dream-composer-status-slot')?.textContent==='Shared host status','Only the Creative host omits the shared status slot');
  check(card&&composer&&field.classList.contains('media-composer__textarea'),'Creative input must mount actual shared composer components');
  check(button(c('当前项目','Current project'),form()).compareDocumentPosition(button(c('添加','Add'),form()))&Node.DOCUMENT_POSITION_FOLLOWING,'Project slot precedes Add within the shared identity controls');
  check(transparent(form())&&transparent(field)&&transparent(composer),'Only the shared outer card may paint the input surface');
  check(getComputedStyle(card).backgroundColor===getComputedStyle(host.querySelector('[data-control-composer] .dream-composer-card')).backgroundColor,'Creative and media chat use the same owning surface');
  for(const property of ['resize','padding','borderRadius','fontSize','lineHeight'])check(getComputedStyle(field)[property]===getComputedStyle(reference)[property],'Prompt property diverged from shared component: '+property);
  check(getComputedStyle(field).resize==='none'&&field.clientHeight>=72&&field.clientHeight<=160,'Shared prompt controls height without a native resize grip');
  field.focus();await paint();check(transparent(field),'Focusing the prompt must not paint a second surface');
  for(const property of ['backgroundColor','color','width','height','borderRadius','opacity'])check(getComputedStyle(action)[property]===getComputedStyle(sharedSend)[property],'Send property diverged from shared component: '+property);
  const fb=form().getBoundingClientRect(),ab=action.getBoundingClientRect(),ib=field.getBoundingClientRect();check(fb.left>=0&&fb.right<=innerWidth+1&&ab.right<=fb.right+1&&ib.right<=fb.right+1,'Input and reserved send column must fit the actual width');check(document.documentElement.scrollWidth<=innerWidth+1,'No whole-window horizontal overflow');
  check(button(c('会话模型','Chat model'),form()).textContent.includes(ready.effectiveModel.label),'Show the actual resolved model, without substituting a placeholder');
  const chip=form().querySelector('.creative-input-reference'),preview=button(c('预览引用','Preview reference')+': '+original.label,form());check(chip.textContent===original.label&&!chip.querySelector('button button'),'Reference name and removal are separate buttons without standing capability/version text');check(preview.title.includes('r8')&&preview.title.includes(c('工具引用','Tool reference')),'Exact version and capability remain available on demand');
  layout.push({theme,language,width,resize:getComputedStyle(field).resize,height:field.clientHeight,surface:getComputedStyle(card).backgroundColor});
  if(width===800)await auditBridge().capture('composer-'+theme+'-'+locale+'-'+width);
 }
 language='en';await auditBridge().viewport({width:800,height:820,zoom:1});render();await paint();
 const work={kind:'object',id:'native-canvas',label:'Native canvas',revision:5,objectKind:'canvas'},extension={kind:'extension',id:'exact-skill',label:'Writing skill',revision:3,version:'exact-version',contentHash:'b'.repeat(64)};context=[original,work,extension];render();await paint();
 for(const reference of context){await click(button('Preview reference: '+reference.label,form()));check(previews.at(-1)===reference&&sends.length===0&&draft==='A preserved creative request','Preview passes the original reference DTO without sending or removing it');}
 context=[original];render();await paint();
 await click(button('Add',form()));await click(button('Add local files',document.querySelector('[role=menu]')));check(adds.at(-1)==='file'&&draft==='A preserved creative request','Shared add menu preserves text');
 await click(button('Chat model',form()));check(document.querySelector('input[aria-label="Search models and providers"]'),'Model chooser retains provider search');const unavailable=document.querySelector('[role=option][data-value=unavailable]');check(unavailable.disabled,'Unavailable model cannot become the next input model');await click(document.querySelector('[role=option][data-value=second-model]'));check(models.at(-1)==='second-model','Model action uses the real configuration ID');
 check(!form().querySelector('[aria-label="Model and assistant settings"]')&&settings===0,'Composer does not add a duplicate settings entry');
 await value(input(),'Long editable request\\n'.repeat(25));check(input().clientHeight===160&&input().scrollHeight>input().clientHeight,'Shared prompt grows to its cap and keeps long drafts scrollable');
 readiness={...ready,model:{state:'untested'},controls:{canStart:true,canQueue:false,canResume:false,canStop:false}}
 render();await value(input(),'我需要一张猫猫头像图')
 const beforeSend=sends.length
 check(!send().disabled,'An untested model must allow sending')
 await key({key:'Enter'})
 check(sends.length===beforeSend+1&&sends.at(-1).draft==='我需要一张猫猫头像图','Enter submits natural-language media requests')
 readiness=ready;render()
 await value(input(),'Final complete input');const beforeIme=sends.length;flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));await key({key:'Enter'});check(sends.length===beforeIme,'Composition must not send');
 flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'入'})));await key({key:'Enter',keyCode:229});await key({key:'Enter',shiftKey:true});await key({key:'Enter',ctrlKey:true,shiftKey:true});check(sends.length===beforeIme,'IME 229, Shift+Enter and Ctrl+Shift+Enter must not send');
 await key({key:'Enter',ctrlKey:true});check(sends.length===beforeIme+1&&sends.at(-1).context[0].id===original.id&&sends.at(-1).context[0].revision===8&&sends.at(-1).context[0].placementRevision===4,'Ctrl+Enter preserves complete text and exact reference identity');check(compositions[0].active&&compositions.at(-1).active===false&&compositions.at(-1).text===draft,'Composition callbacks preserve the final DOM value');
 sendFailure=true;await click(button('Send',form()));check(input().value==='Final complete input'&&context[0]===original,'Rejected send retains the editable text and exact references');sendFailure=false;
 readiness=undefined;render();await paint();const blocked=sends.length;check(send().disabled&&button('Chat model',form()).disabled&&button('Chat model',form()).textContent==='Loading model…','Unresolved readiness is explicit and cannot choose a false model');await submitForm();await key({key:'Enter'});check(sends.length===blocked&&draft==='Final complete input','Unknown readiness blocks both form and shortcut while retaining draft');
 readiness=ready;busy=true;render();await submitForm();await key({key:'Enter'});check(sends.length===blocked&&send().disabled,'Form and keyboard respect the same busy/disabled contract');busy=false;
 state='running';render();await paint();check(button('Stop this chat',form())&&button('Queue input',form())&&!form().querySelector('[aria-label=Send]'),'Running chat exposes its scoped stop and queue');await click(button('Queue input',form()));await key({key:'Enter'});check(sends.length===blocked+2,'Queue button and Enter both require the same explicit submission');
 submitting=true;busy=true;render();await paint();check(form().dataset.runState==='running'&&button('Queue input',form()).disabled&&button('Queue input',form()).getAttribute('aria-busy')==='true'&&!button('Stop this chat',form()).disabled,'Admitting queued input retains the independent live-turn Stop');await value(input(),'Editable while the next input is admitted');await key({key:'Enter'});await submitForm();check(draft==='Editable while the next input is admitted'&&sends.length===blocked+2&&!button('Chat model',form()).disabled&&!button('Add',form()).disabled,'Admission protects duplicate submission while draft, model and reference entry remain editable');await click(button('Stop this chat',form()));check(controls.at(-1).sessionId==='session-A'&&controls.at(-1).action==='stop','Stop keeps actual session scope during admission');submitting=false;busy=false;await value(input(),'Final complete input');
 state='queued';render();await paint();check(!form().querySelector('.dream-composer-status-slot,[role=status],output')&&!form().querySelector('[aria-label="Stop this chat"]'),'Queued input has no composer status row or running Stop');const beforeResume=sends.length;await click(button('Continue queue',form()));check(controls.at(-1).action==='resume'&&sends.length===beforeResume,'Continue queue explicitly resumes without manufacturing a new input');await click(button('Queue menu',form()));await click(button('Stop queue',document.querySelector('[role=menu]')));check(controls.at(-1).action==='stop','Queue cancellation remains an explicit scoped menu action');
 readiness={...ready,canSubmit:false,blockers:[{code:'side_effect_unknown',messageZh:'请先核对结果',messageEn:'Reconcile the result first',scope:'session',retryable:false}]};render();await paint();check(button('Continue queue',form()).disabled&&button('Queue input',form()).disabled,'Actual Main blockers disable both queue admission and resume');await submitForm();await key({key:'Enter'});check(sends.length===beforeResume,'Blocked queue cannot submit through a shortcut');readiness=ready;draft='';render();await paint();check(button('Continue queue',form())&&!send(),'Continue queue is available without entering another message');draft='Final complete input';
 state='paused';readiness={...ready,canSubmit:false};render();await key({key:'Enter'});check(sends.length===beforeResume&&!send()&&!button('Continue chat',form()).disabled,'Paused chat cannot submit but pause itself does not block explicit resume');await click(button('Continue chat',form()));check(controls.at(-1).action==='resume','Continue is an explicit scoped control');const beforeBlockedResume=controls.length;readiness={...ready,canSubmit:false,blockers:[{code:'runtime_missing',messageZh:'缺少助手环境',messageEn:'Assistant environment missing',scope:'runtime',retryable:true}]};render();await paint();await click(button('Continue chat',form()));check(button('Continue chat',form()).disabled&&controls.length===beforeBlockedResume,'A real setup blocker prevents paused resume');readiness=ready;
 for(const next of ['waiting_user','interrupted','reconciliation_required']){state=next;render();await submitForm();await key({key:'Enter'});check(!send()&&!form().querySelector('[aria-label="Queue input"]')&&sends.length===beforeResume,'Pending or unknown work cannot be resubmitted: '+next);check(!form().querySelector('.dream-composer-status-slot,[role=status],output'),'No duplicate composer status for '+next);}
 state='idle';submitting=true;render();await paint();check(send().disabled&&send().getAttribute('aria-busy')==='true'&&button('Submitting…',form())&&!form().querySelector('.dream-composer-status-slot,[role=status],output'),'Admission before a turn is shown on the button only');submitting=false;
 session.value.lifecycle='archived';render();await submitForm();check(send().disabled&&sends.length===beforeResume&&draft==='Final complete input'&&!form().querySelector('.dream-composer-status-slot,[role=status],output'),'Archive preserves the draft and disables Send without adding a status row');session.value.lifecycle='active';
 render();await click(button('Remove reference: '+original.label,form()));check(context.length===0&&draft==='Final complete input'&&original.id==='actual-reference'&&document.activeElement===input(),'Removing a chip edits references without deleting originals or text and returns focus to the prompt');
 root.unmount();return{sharedComponents:true,oneSurface:true,sharedPromptAndSubmitStyles:true,layoutCases:layout.length,autoHeight:true,actualModelAndMenus:true,exactReferencePreserved:true,referencePreview:true,independentStopDuringAdmission:true,explicitQueueResume:true,syntheticImePreserved:true,readinessAndBusyBlocked:true,scopedStopAndQueue:true,unknownNeverResubmits:true,failedDraftPreserved:true,archivePreserved:true,boundary:'Production React components and actual shared CSS in isolated Electron with controlled callback/API state; no production Main, packaged App, provider request or physical Windows IME claim'};
});`,
  })
  expect(result).toMatchObject({ sharedComponents: true, oneSurface: true, sharedPromptAndSubmitStyles: true, layoutCases: 12, autoHeight: true, actualModelAndMenus: true, referencePreview: true, independentStopDuringAdmission: true, explicitQueueResume: true, syntheticImePreserved: true, readinessAndBusyBlocked: true, scopedStopAndQueue: true, unknownNeverResubmits: true, failedDraftPreserved: true, archivePreserved: true })
}, 65_000)

it('keeps execution feedback in its owning transcript turn without duplicating it in the composer', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-composer-turn-feedback',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    graphics: 'warp', width: 420, height: 820, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx';
import {CreativeConversationMessages} from '/src/renderer/src/features/creative/CreativeConversationMessages.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;display:block;overflow:auto';const root=createRoot(host);
const at='2026-11-12T00:00:00Z',turnId='original-input-A',raw='RAW_RUNTIME_PAYLOAD C:/private/runtime token-secret';
const makeSession=id=>({id,projectId:'project-A',kind:'session',revision:7,createdAt:at,updatedAt:at,value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',lifecycle:'active',draft:'',messages:id==='A'?[{id:'user-A',role:'user',turnId,text:'Original request',createdAt:at},{id:'private-runtime-detail',turnId,role:'system',text:raw,createdAt:at}]:[]}});
const ready={runtime:{state:'ready'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]};
const detail={code:'runtime_connection_failed',messageZh:'助手本地执行连接未能启动，输入和已有作品已保留。请重新打开应用后重试；这不是模型能力测试失败。',messageEn:'The local assistant connection could not start. Your input and saved work are preserved. Reopen the app and retry; this is not a model capability test failure.',scope:'runtime',retryable:true};
const reference={kind:'object',id:'native-canvas',objectKind:'canvas',revision:5,label:'Editable native canvas'},drafts={A:'Human draft must survive a local runtime failure',B:'Separate chat B draft'};
let session=makeSession('A'),readiness=ready,language='en',requests=0;
const sends=[],controls=[],noop=()=>{},api={creative:async()=>{throw Error('Unexpected Main request')}};
const render=()=>flushSync(()=>root.render(h('section',null,
 h(CreativeConversationMessages,{key:session.id,messages:session.value.messages,events:[],sessionId:session.id,projectId:session.projectId,execution:readiness.run.turnId?{sessionId:session.id,...readiness.run}:undefined,turnReviews:readiness.run.state==='waiting_user'?[{id:'A-review',turnId,content:h('p',null,'Review the proposed action')}]:[],api,language,onCopy:noop,onSave:noop,onOpen:noop}),
 h(CreativeComposer,{session,readiness,draft:drafts[session.id],language,busy:false,submitting:false,context:[reference],onDraft:text=>{drafts[session.id]=text;render()},onSend:async()=>{sends.push({sessionId:session.id,text:drafts[session.id]})},onModel:noop,onAdd:noop,onRemoveContext:noop,onControl:action=>controls.push(action),onOpenSettings:noop,onComposition:noop}))));
const form=()=>host.querySelector('.creative-composer'),input=()=>form().querySelector('textarea'),activity=()=>host.querySelector('[data-testid=creative-turn-activity]'),error=()=>activity()?.querySelector('.creative-execution-error');
const noComposerExecution=()=>!form().querySelector('.dream-composer-status-slot,output,[role=status],[role=alert]');
const change=async(state,fields={})=>{readiness={...ready,run:{state,turnId},...fields};render();await paint()};
runRendererAudit(async()=>{
 render();await paint();const originalForm=form(),originalInput=input();check(noComposerExecution()&&!activity(),'Idle composer has no status row or placeholder');
 for(const [state,phase] of [['submitting','submitting'],['running','running'],['waiting_tool','waiting_tool'],['waiting_media','waiting_media'],['waiting_user','approval'],['stopping','stopping'],['paused','stopped'],['failed','failed']]){
  await change(state,{run:{state,turnId,...(state==='waiting_user'?{waitingReason:'approval'}:state==='paused'?{outcome:'stopped'}:{})}});
  check(noComposerExecution()&&activity()?.dataset.executionPhase===phase&&activity().dataset.turnId===turnId&&host.querySelectorAll('[role=status]').length===1,'Only the owning turn reports '+state);
  if(state==='waiting_user'){await click(button('View requests · 1',activity()));check(document.activeElement?.dataset.reviewId==='A-review','Review shortcut still points to the request in its owning turn');requests++;}
 }
 const failed={state:'failed_before_submit',turnId,error:detail,rawRuntimePayload:raw};
 await change('failed_before_submit',{run:failed});
 check(noComposerExecution()&&!button('Retry',form()).disabled&&form()===originalForm&&input()===originalInput,'Failed-before-submit preserves the same editor and the enabled Retry action');
 await click(activity().querySelector('summary'));check(error()?.textContent===detail.messageEn,'The original safe reason is available in the owning turn');
 const layouts=[];for(const theme of ['dark','light'])for(const locale of ['zh','en']){
  language=locale;document.documentElement.dataset.theme=theme;render();await paint();const expected=language==='zh'?detail.messageZh:detail.messageEn,other=language==='zh'?detail.messageEn:detail.messageZh;
  check(error()?.textContent===expected&&host.textContent.split(expected).length===2&&!host.textContent.includes(other)&&!host.textContent.includes('token-secret'),'Only the intended safe reason appears, once, in the current language');
  const box=error().getBoundingClientRect();check(box.left>=0&&box.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,'Turn error wraps inside the narrow viewport');
  check(input().value===drafts.A&&noComposerExecution()&&sends.length===0&&controls.length===0,'Theme and language do not change the draft or replay input');
  layouts.push({theme,locale,width:innerWidth});await auditBridge().capture('turn-error-'+theme+'-'+locale+'-420');
 }
 await value(input(),'Human corrected draft after the failure');check(drafts.A==='Human corrected draft after the failure'&&error(),'Editing the draft does not hide the owning turn’s failure');
 for(const state of ['interrupted','reconciliation_required']){
  await change(state,{canSubmit:false,run:{state,turnId,error:detail}});
  check(noComposerExecution()&&activity().dataset.executionPhase===state&&error()?.textContent===detail.messageEn&&!form().querySelector('button[type=submit]'),'Unresolved work keeps its reason and offers no Retry: '+state);
 }
 session=makeSession('B');readiness=ready;render();await paint();check(!activity()&&noComposerExecution()&&input().value===drafts.B,'Other sessions do not inherit the activity, reason or draft');
 session=makeSession('A');await change('failed_before_submit',{run:failed});check(input().value===drafts.A&&form().querySelector('.creative-input-reference')?.textContent===reference.label,'Returning to A preserves the corrected draft and its exact native reference');
 await click(activity().querySelector('summary'));check(error()?.textContent===detail.messageEn&&sends.length===0,'Reading a failure does not replay the input');
 await click(button('Retry',form()));check(sends.length===1&&sends[0].sessionId==='A'&&sends[0].text===drafts.A,'Retry is explicit and sends the currently edited input to its owning session');
 await change('completed');check(!error()&&noComposerExecution()&&sends.length===1&&controls.length===0,'A confirmed recovery retires the reason without automatically sending');
 root.unmount();return{turnFeedbackOnly:true,localizedSafeError:true,editableDraftPreserved:true,unknownNeverRetries:true,sessionScopeIsolated:true,explicitRetry:true,reviewShortcuts:requests,layoutCases:layouts.length};
});`,
  })
  expect(result).toMatchObject({ turnFeedbackOnly: true, localizedSafeError: true, editableDraftPreserved: true, unknownNeverRetries: true, sessionScopeIsolated: true, explicitRetry: true, reviewShortcuts: 1, layoutCases: 4 })
}, 45_000)

it('accepts native paste/drop references without replacing text or submitting an incomplete draft', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-composer-file-transfer',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    graphics: 'warp', width: 800, height: 640, timeoutMs: 25_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';const root=createRoot(host);
const base={id:'session',projectId:'project',kind:'session',revision:1,value:{title:'Chat',workspaceId:'workspace',role:'primary',draft:'',messages:[]}};
let session=base,language='en';
const ready={runtime:{state:'ready'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]};
const text='Keep this draft', original=new File(['fixture'],'sample.png',{type:'image/png'}), refs=[], accepted=[];
let sendCount=0, resolveImport, rejectImport;
const pendingBySession=new Map();let pickerCount=0;
const render=()=>flushSync(()=>root.render(h(CreativeComposer,{session,readiness:ready,draft:text,language,busy:false,submitting:false,context:refs,onDraft(){},async onSend(){sendCount++},onModel(){},onAdd(kind){check(kind==='file','Picker action keeps correct kind');pickerCount++;return new Promise((resolve,reject)=>pendingBySession.set(session.id,{resolve,reject}));},addSlot:pickFiles=>h('button',{type:'button',id:'inline-picker',onClick:pickFiles},'Picker'),onRemoveContext(){},onControl(){},onOpenSettings(){},onComposition(){},onImportFiles(files){accepted.push(files);return new Promise((resolve,reject)=>{resolveImport=resolve;rejectImport=reject;pendingBySession.set(session.id,{resolve,reject});});}})));
const transfer=(file)=>{const payload=new DataTransfer(); if(file)payload.items.add(file);else payload.setData('text/plain','ordinary text');return payload};
const paste=(field,payload)=>field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:payload}));
const drop=(form,payload)=>form.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:payload}));
runRendererAudit(async()=>{
 render();await paint();const form=host.querySelector('form'),field=form.querySelector('textarea'),button=form.querySelector('button[type=submit]');
 check(paste(field,transfer())===true&&accepted.length===0,'Ordinary text paste remains native');
 check(paste(field,transfer(original))===false,'Native file paste is consumed once for importer');await paint();
 check(accepted.length===1&&accepted[0][0].name==='sample.png'&&button.disabled&&form.querySelector('output')?.textContent==='Adding attachments…'&&!form.querySelector('.dream-composer-status-slot'),'Attachment admission keeps its own live feedback and blocks submission until ready');
 form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));check(sendCount===0,'No submission enters while attachment admission is pending');
 drop(form,transfer(original));check(accepted.length===1,'Rapid second transfer does not replay or replace the active batch');
 rejectImport(new Error('fixture import failure'));await paint();
 check(form.querySelector('[role=alert]')?.textContent.includes('Your draft is kept')&&field.value===text,'Failure is visible in the same unmodified draft');
 check(drop(form,transfer(original))===false&&accepted.length===2,'Explicit new drop starts its own action');
 resolveImport();await paint();check(!button.disabled&&!form.querySelector('[role=alert]'),'Successful explicit import clears only attachment error and re-enables submit');
 drop(form,transfer(original));await paint();check(button.disabled,'A is awaiting its second import');
 session={...base,id:'other'};render();await paint();check(!button.disabled,'B does not inherit A import admission');
 drop(form,transfer(original));await paint();check(button.disabled,'B has independent import admission');
 session=base;render();await paint();check(button.disabled,'Returning to A still renders A lock after B starts');
 pendingBySession.get('other').reject(new Error('B fixture failure'));await paint();
 check(button.disabled&&!form.querySelector('[role=alert]'),'B error does not replace A pending state');
 pendingBySession.get(base.id).resolve();await paint();check(!button.disabled,'A becomes actionable after A settles');
 session={...base,id:'other'};language='zh';render();
 check(form.querySelector('[role=alert]')?.textContent.includes('草稿已保留'),'B feedback remains scoped and follows the current language');
 session=base;language='en';render();
 form.querySelector('#inline-picker').click();await paint();check(pickerCount===1&&button.disabled,'Native picker uses the same session-scoped submission lock');
 form.querySelector('#inline-picker').click();check(pickerCount===1,'Double picker click does not start another mutation');
 session={...base,id:'other'};render();await paint();
 pendingBySession.get(base.id).reject(new Error('creative_attachment_scope_changed'));await paint();
 check(!form.textContent.includes('not added automatically'),'A stale picker warning does not cross into B');
 session=base;render();
 check(form.querySelector('[role=alert]')?.textContent.includes('not added automatically')&&!button.disabled,'A shows specific stale picker feedback without keeping the lock');
 field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));check(paste(field,transfer(original))===true&&accepted.length===4,'IME composition retains control of its paste');
 root.unmount();return{nativePaste:true,nativeDrop:true,ordinaryPaste:true,oneInFlight:true,draftRetained:true,imePreserved:true,sessionImportsIndependent:true};
});`,
  })
  expect(result).toMatchObject({ nativePaste: true, nativeDrop: true, ordinaryPaste: true, oneInFlight: true, draftRetained: true, imePreserved: true, sessionImportsIndependent: true })
}, 35_000)
