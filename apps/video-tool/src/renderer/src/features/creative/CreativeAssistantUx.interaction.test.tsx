import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('uses real session identities for models, references, queue, controls and streamed messages in the production React UI', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-session-composer-and-stream', evidenceDirectory: 'creative-conversation-2026-11-19/renderer-followup-2026-11-20/electron', width: 1280, height: 820, graphics: 'warp', timeoutMs: 90_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-09T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at},project={...base,kind:'project',id:'P',value:{title:'Creative project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const makeSession=id=>({...base,kind:'session',id,projectId:'P',value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',draft:'',draftContext:[],messages:[]}});
const state={projects:[project],sessions:[makeSession('A'),makeSession('B')],tasks:[],documents:[],work:[],links:[],events:[{sequence:1,projectId:'P',type:'project_updated',data:{privateLog:'Do not show project raw log'},createdAt:at}],lastSequence:1};
state.work=['running','paused','succeeded','failed','cancelled','reconciliation_required'].map((status,index)=>({...base,kind:'work',id:'work-'+status,projectId:'P',value:{sessionId:'A',objective:'Work '+status,state:status,targetRefs:['actual-native-target-'+index]}}));
const opened=[],calls=[],events=[],queue=[],runs={A:'idle',B:'running'},turns={B:'turn-B'},models=[{modelConfigId:'model-a',label:'Model Alpha',providerLabel:'Fixture Provider',state:'ready'},{modelConfigId:'model-b',label:'Model Beta',providerLabel:'Fixture Provider',state:'ready'},{modelConfigId:'unsupported',label:'Unsupported protocol',providerLabel:'Fixture Provider',state:'unsupported'}];let listener,sequence=2,language='en',failSend=false,answerEffects=[];const failureDetail={code:'creative_submission_unknown',messageZh:'提交结果待核对。',messageEn:'The submission outcome requires reconciliation.',retryable:false,scope:'session'},failureError=new Error(creativeBridgeError(failureDetail).message);
const reference={kind:'extension',id:'skill-real-id',label:'Script helper',version:'commit-version',contentHash:'a'.repeat(64)};
const api={onCreativeConversation:fn=>{listener=fn;return()=>{listener=undefined}},animation:{listCatalog:async()=>({items:[],total:0})},listStoryboardBooks:async()=>({items:[],total:0}),listDirectorScenes:async()=>({items:[]}),creative:async request=>{calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='readiness'){const session=state.sessions.find(row=>row.id===request.sessionId)??state.sessions[0],model=models.find(row=>row.modelConfigId===(session.value.modelId||'model-a'));return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:model.modelConfigId,label:model.label,source:session.value.modelId?'session':'settings'},model:{state:'ready'},models,canSubmit:true,blockers:[],run:{state:runs[session.id],turnId:turns[session.id],answerEffectOperationIds:session.id==='A'?answerEffects:[]},queue:queue.filter(row=>row.sessionId===session.id&&row.state==='queued'),withdrawnInputs:queue.filter(row=>row.sessionId===session.id&&row.state==='withdrawn')}};}
 if(request.type==='conversationEvents'){const after=request.afterSequence??0,page=events.filter(event=>event.sessionId===request.sessionId&&event.sequence>after).slice(0,request.limit??200);return{result:{events:structuredClone(page),lastSequence:page.at(-1)?.sequence??after}};}
 if(request.type==='reviewLocations')return{result:{items:[]}};
 if(request.type==='effectGates'||request.type==='toolApprovals'||request.type==='nativeContinuations')return{result:[]};
 if(request.type==='artifactPresentation'){check(request.projectId==='P'&&request.refs[0].id==='actual-animation-target'&&request.refs[0].revision===7,'Tool target query retains Main-projected identity and version');return{result:request.refs.map(ref=>({ref,title:'Actual native animation',state:'available',openable:true,readOnly:false,sourceRevision:7}))};}
 if(request.type==='inputReferences')return{result:[reference]};
 if(request.type==='saveSessionDraft'){const session=state.sessions.find(row=>row.id===request.sessionId);check(session.revision===request.expectedRevision,'Draft CAS must use actual session revision');session.revision++;session.value.draft=request.draft;session.value.draftContext=request.context??[];return{result:{sessionId:session.id,revision:session.revision}};}
 if(request.type==='updateSession'){const session=state.sessions.find(row=>row.id===request.sessionId);check(session.revision===request.expectedRevision,'Model choice uses session CAS');session.revision++;Object.assign(session.value,request.modelId!==undefined?{modelId:request.modelId}:{title:request.title});return{result:{sessionId:session.id,revision:session.revision}};}
 if(request.type==='send'){if(failSend)throw failureError;const session=state.sessions.find(row=>row.id===request.sessionId);session.revision++;session.value.draft='';session.value.draftContext=[];session.value.messages.push({id:'user-'+request.operationId,turnId:request.operationId,role:'user',text:request.text,inputReferences:request.context??[],editOfMessageId:request.editOfMessageId,createdAt:at});if(runs[session.id]==='running'){queue.push({id:request.operationId,operationId:request.operationId,revision:1,sessionId:session.id,text:request.text,context:request.context??[],state:'queued',createdAt:at});return{result:{accepted:true,operationId:request.operationId,queued:true}};}runs[session.id]='running';turns[session.id]=request.operationId;return{result:{accepted:true,operationId:request.operationId}};}
 if(request.type==='reanswer'){
   runs[request.sessionId]='running';turns[request.sessionId]=request.operationId;
   return{result:{accepted:true,operationId:request.operationId}};
 }
 if(request.type==='inputQueue')return{result:structuredClone(queue.filter(row=>row.sessionId===request.sessionId&&(row.state==='queued'||request.includeWithdrawn)))};
 if(request.type==='updateQueuedInput'){const input=queue.find(row=>row.operationId===request.inputOperationId&&row.sessionId===request.sessionId);check(input&&input.revision===request.expectedRevision,'Queue mutation retains actual input and revision');input.revision++;const session=state.sessions.find(row=>row.id===request.sessionId);session.revision++;if(request.remove){input.state='withdrawn';session.value.messages=session.value.messages.filter(message=>message.turnId!==input.operationId);}else{input.text=request.text;session.value.messages=session.value.messages.map(message=>message.turnId===input.operationId?{...message,text:request.text}:message);}return{result:{operationId:input.operationId,state:request.remove?'withdrawn':'queued'}};}
 if(request.type==='restoreQueuedDraft'){const session=state.sessions.find(row=>row.id===request.sessionId),input=queue.find(row=>row.operationId===request.inputOperationId);check(session.revision===request.expectedSessionRevision&&input.revision===request.expectedInputRevision&&input.state==='withdrawn'&&!session.value.draft&&!session.value.draftContext.length,'Restore preserves exact withdrawn input and empty current draft CAS');session.revision++;session.value.draft=input.text;session.value.draftContext=structuredClone(input.context);input.revision++;input.recoveredAt=at;return{result:{sessionId:session.id,inputOperationId:input.operationId,revision:session.revision,draft:input.text,context:input.context,restored:true}};}
 if(request.type==='control'){if(request.scope==='work'){const work=state.work.find(row=>row.id===request.workItemId);check(work&&request.sessionId==='A','Worker action retains current session and actual work identity');work.value.state=request.action==='pause'?'paused':'running';return{result:{accepted:true}};}check(request.scope==='session'&&request.sessionId,'Composer must send explicit session scope');runs[request.sessionId]=request.action==='pause'?'paused':request.action==='resume'?'running':'idle';return{result:{accepted:true}};}
 if(request.type==='saveDocument'){state.documents.push({...base,kind:'document',id:request.documentId,projectId:'P',value:{title:request.title,text:request.text}});return{result:{documentId:request.documentId,revision:1}};}
 if(request.type==='sessionMessages')return{result:{items:[]}};
 throw Error('Unexpected UI fixture request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);const root=createRoot(host),errors=[],duplicateKeys=[];
const originalConsoleError=console.error;
console.error=(...args)=>{
 if(String(args[0]).includes('Encountered two children with the same key'))duplicateKeys.push(args.map(String).join(' '));
 originalConsoleError(...args);
};
let settingsOpened=0;let reanswerEnabled=false;const render=()=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language,reanswerEnabled,items:[],onOpenTask:async()=>{},onOpenSettings(){settingsOpened++},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(...args){opened.push(args)}})));
const input=()=>host.querySelector('.creative-composer textarea'),composer=()=>host.querySelector('.creative-composer'),find=text=>[...host.querySelectorAll('button')].find(element=>element.getClientRects().length&&(element.textContent.trim()===text||element.getAttribute('aria-label')===text));
const emit=(event)=>{events.push({projectId:'P',sessionId:'A',turnId:turns.A,sequence:sequence++,...event});listener?.({sessionId:event.sessionId??'A'})};
runRendererAudit(async()=>{
 render();await wait(()=>find('Send')&&composer()?.dataset.sessionId==='A'&&composer().textContent.includes('Model Alpha'),'initial idle composer');await paint();check(find('Send').disabled,'Blank draft must not be sent');
 check(!composer().querySelector('[aria-label=\"Model and assistant settings\"]')&&settingsOpened===0&&!input().value,'Composer keeps global settings as the single normal settings entry');
 const projectSearch=host.querySelector('input[aria-label="Search projects and chats"]'),projectMenu=()=>button('Creative project · Project menu',host);await value(projectSearch,'Creative');await click(projectMenu());const menu=document.querySelector('[role=menu]'),up=button('Move project up',menu),down=button('Move project down',menu);check(up.disabled&&down.disabled&&up.title==='Clear search to reorder projects'&&up.getAttribute('aria-description')===up.title&&down.title===up.title,'Search disables reordering with the actual recoverable reason');const beforeReorder=calls.filter(call=>call.type==='updateProject').length;flushSync(()=>{up.click();down.click()});await paint();check(calls.filter(call=>call.type==='updateProject').length===beforeReorder,'Disabled sorted search never submits a project reorder');await click(projectMenu());await value(projectSearch,'');
 check(!host.querySelector('.creative-context')&&!host.querySelector('[data-work-id]'),'task details stay out of transcript');
 await click(button('Task panel',host));await wait(()=>host.querySelector('[data-worker-id="work-running"]'),'worker details in right panel');
 await click(host.querySelector('[data-worker-id="work-running"] summary'));
 for(const status of ['succeeded','failed','cancelled','reconciliation_required'])check(!host.querySelector('[data-work-id="work-'+status+'"]').querySelector('button'),'Terminal/unknown work has no pause, resume or takeover action: '+status);
 const runningWork=host.querySelector('[data-work-id="work-running"]');await click(button('Pause task',runningWork));await wait(()=>runningWork.querySelector('button')?.textContent==='Continue task','actual running worker pauses');await click(button('Continue task',runningWork));await wait(()=>runningWork.querySelector('button')?.textContent==='Pause task','only paused worker resumes');
 await click(button('Close',host.querySelector('.creative-context')));await wait(()=>!host.querySelector('.creative-context'),'task panel closed');check(!find('Stop this chat')&&!find('Continue chat'),'Idle must not show stop and continue');check(!host.textContent.includes('Do not show project raw log'),'Project logs must not enter a new conversation');
 await click(button('Chat model',host));check(document.querySelector('input[aria-label="Search models and providers"]'),'Model picker must support search');await click(button('Model Beta',document.querySelector('[role=listbox]')));await wait(()=>state.sessions[0].value.modelId==='model-b','session model saved');await wait(()=>composer().textContent.includes('Model Beta'),'actual effective model name displayed');check(!state.sessions[1].value.modelId,'Choosing A model must not change B');await click(button('Chat model',host));
 await click(button('Add',host));await wait(()=>document.querySelector('.creative-add-menu__panel [data-reference-id="skill-real-id"]'),'Main references loaded directly in Add');const addPanel=document.querySelector('.creative-add-menu__panel');check(addPanel.dataset.addCategory==='all'&&button('Add local files',addPanel)&&button('Choose assets',addPanel)&&button('Reference existing work',addPanel),'One Add menu contains file, asset, work actions and directly available extensions');await click(addPanel.querySelector('[data-reference-id="skill-real-id"]'));check(composer().querySelector('.creative-context-chips')?.textContent.includes('Script helper'),'Structured extension chip added');check(!input().value.includes('Script helper'),'Extension selection must not append a fake prompt');
 await value(input(),'Write the script');await click(button('Send',host));await wait(()=>composer().dataset.runState==='running','real run state after acceptance');const first=calls.find(call=>call.type==='send');check(first.context[0].id==='skill-real-id'&&first.context[0].version==='commit-version'&&first.context[0].contentHash==='a'.repeat(64),'Send contains immutable extension identity/version/hash');check(!find('Send')&&!find('Continue chat')&&find('Stop this chat'),'Running state exposes stop without idle/continue');
 const answerId='answer-stable', toolId='tool-stable', opening='**Opening**', closing='Final script';
 const answer=()=>host.querySelector('[data-message-id="'+answerId+'"]');
 const tool=()=>answer()?.querySelector('[data-testid="creative-turn-activity"]');
 const actions=()=>answer()?.querySelectorAll('[data-testid="creative-answer-actions"]');
 const target={kind:'animation',id:'actual-animation-target',revision:7};
 const textPart=(partId,text,final=false)=>emit({type:'assistant_text',messageId:answerId,partId,text,ordered:true,final});
 const toolEvent={messageId:answerId,partId:toolId,state:'waiting_tool',messageZh:'正在建立作品',messageEn:'Creating work'};
 const checkAnswerOrder=settled=>{
   const row=answer();
   const nodes=[row.querySelector('strong'),tool(),[...row.querySelectorAll('p')].find(paragraph=>paragraph.textContent===closing)];
   if(settled)nodes.push(row.querySelector('.creative-artifact-card[data-object-id="actual-animation-target"]'),actions()[0]);
   check(nodes.every(Boolean)&&nodes.slice(1).every((node,index)=>nodes[index].compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING),'Answer keeps prose A → tool → prose B'+(settled?' → final artifact → actions':''));
   check(actions().length===(settled?1:0),'Only a settled turn exposes one answer action group');
 };
 textPart('text-opening',opening);
 await wait(()=>answer()?.querySelector('strong')?.textContent==='Opening','stream visible before completion');
 const initialActivity=tool();emit({type:'tool_position',...toolEvent});
 await wait(()=>tool()!==initialActivity&&tool()?.querySelector('summary')?.textContent==='Running','one compact progress row during streaming');
 check(!calls.some(call=>call.type==='artifactPresentation'),'Collapsed tool does not load target previews');
 const toolRow=tool();
 await click(toolRow.querySelector('summary'));
 await wait(()=>toolRow.textContent.includes('Awaiting receipt'),'expanded tool shows pending receipt');
 emit({type:'tool_summary',...toolEvent,state:'completed',text:'Raw bilingual tool label',messageZh:'作品已建立',messageEn:'Work created',targetRefs:[target]});
 await wait(()=>toolRow.querySelector('.creative-execution-step[data-step-state="completed"]'),'receipt updates the existing tool group');
 await click(toolRow.querySelector('.creative-execution-receipts > summary'));
 await wait(()=>toolRow.querySelector('.creative-activity summary')?.textContent==='Work created','operation receipts show the safe English label');
 check(tool()===toolRow&&toolRow.open&&answer().querySelectorAll('[data-testid="creative-turn-activity"]').length===1&&!host.textContent.includes('Raw bilingual tool label'),'Tool receipt keeps disclosure identity, expansion and safe label');
 language='zh';render();await paint();
 check(toolRow.querySelector('.creative-activity summary')?.textContent==='作品已建立','Expanded summary retains safe Chinese tool label');
 language='en';render();await paint();
 await click(toolRow.querySelector('.creative-activity summary'));
 await wait(()=>toolRow.querySelector('[data-object-id="actual-animation-target"]')?.textContent.includes('Actual native animation'),'expanded summary reads its exact actual target');
 await click(button('Open to edit',toolRow));
 check(JSON.stringify(opened)===JSON.stringify([['animation','actual-animation-target','P',target]]),'Tool detail native open retains the Main target identity');
 await click(toolRow.querySelector(':scope > summary'));
 textPart('text-closing',closing,true);
 await wait(()=>answer()?.textContent.includes(closing),'second prose part appears while the run is active');
 checkAnswerOrder(false);
 await auditBridge().capture('assistant-ordered-stream');
 events.push({projectId:'P',sessionId:'B',turnId:'turn-B',sequence:sequence++,type:'assistant_text',messageId:'foreign-answer',text:'Foreign B answer'});listener?.({sessionId:'B'});await paint();check(!host.textContent.includes('Foreign B answer'),'Background session reply must remain isolated');
 await value(input(),'Queued direction');await click(button('Queue input',host));await wait(()=>host.querySelector('.creative-queue-card'),'durable queued input card');const queuedRow=host.querySelector('.creative-queue-card'),transcript=host.querySelector('.creative-messages');check(!queuedRow.closest('.creative-messages')&&queuedRow.closest('.creative-composer-dock')===composer().parentElement,'Queue and composer form one dock outside transcript');check(!transcript.querySelector('[data-turn-id="'+queue[0].operationId+'"]')&&state.sessions[0].value.messages.some(message=>message.turnId===queue[0].operationId),'Queued input appears once while its original Main user record remains durable');await click(button('Edit',host.querySelector('.creative-queue-card')));await value(host.querySelector('.creative-queue-card textarea'),'Edited queued direction');await click(button('Save queued input',host));await wait(()=>queue[0].text==='Edited queued direction'&&host.querySelector('.creative-queue-card')?.dataset.draftState==='queued','queue edit acknowledged');await click(button('Withdraw',host.querySelector('.creative-queue-card')));await wait(()=>!host.querySelector('.creative-queue-card'),'queue withdrawal reflected');
 await wait(()=>host.querySelector('.creative-withdrawn-inputs'),'withdrawn input retained in its conversation');await click(host.querySelector('.creative-withdrawn-inputs summary'));const recoveredCard=host.querySelector('[data-testid=creative-withdrawn-input]'),recover=()=>recoveredCard.querySelector('[data-testid=creative-withdrawn-recover]');await value(input(),'Keep this different draft');check(recover().disabled,'Recover never overwrites a current human draft');await value(input(),'');const sendsBeforeRestore=calls.filter(call=>call.type==='send').length,withdrawnOperation=queue[0].operationId;await click(recover());await wait(()=>input().value==='Edited queued direction','withdrawn text restored as editable draft');check(calls.filter(call=>call.type==='send').length===sendsBeforeRestore&&queue[0].state==='withdrawn','Recover performs no submission and leaves original input withdrawn');await click(button('Queue input',host));await wait(()=>queue.length===2,'explicit send creates a new frozen queue entry');check(queue[1].operationId!==withdrawnOperation&&queue[0].state==='withdrawn','New input receives a new operation without reviving original queue identity');await click(button('Withdraw',host.querySelector('.creative-queue-card')));await wait(()=>!host.querySelector('.creative-queue-card'),'new queue entry withdrawn separately');
 // Deliver terminal state and the durable assistant row before notifying the subscriber.
 const sourceTurn=first.operationId;
 check(turns.A===sourceTurn,'Queue operations must not replace the running turn identity');
 const sourceSession=state.sessions[0];
 sourceSession.revision++;
 sourceSession.value.messages.push({id:answerId,turnId:sourceTurn,role:'assistant',text:[opening,closing].join('\\n'),refs:[target],status:'completed',createdAt:at});
 runs.A='completed';
 emit({type:'status',state:'completed',final:true});
 await wait(()=>actions()?.length===1&&answer()?.querySelector('.creative-artifact-card'),'final answer calibration');
 check(host.querySelectorAll('[data-message-id="'+answerId+'"]').length===1,'Final snapshot and stream must not duplicate answer');
 checkAnswerOrder(true);
 await auditBridge().capture('assistant-ordered-final');
 const selectSession=id=>click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+id+'"]'));
 await selectSession('B');
 await wait(()=>composer().dataset.sessionId==='B'&&host.textContent.includes('Foreign B answer'),'switch to B with the independent stream');
 check(!answer(),'Switched session does not retain A answer');
 await selectSession('A');
 await wait(()=>composer().dataset.sessionId==='A'&&actions()?.length===1,'return to persisted A answer');
 checkAnswerOrder(true);
 await click(button('More answer actions',answer()));
 await click(button('Save as project document',document));
 await wait(()=>host.querySelector('[data-context-kind="materials"]'),'save answer opens actual project materials');
 check(state.documents.length===1&&state.documents[0].value.text===[opening,closing].join('\\n'),'Saved document has both prose parts and excludes tool details');
 check(host.querySelector('[data-document-id]'),'Saved document is editable in project materials');
 await click(button('Close',host.querySelector('[data-context-kind=materials]')));
 check(!find('Re-answer'),'Production defaults to no re-answer affordance until the IPC gate is verified');
 check(calls.filter(call=>call.type==='reanswer').length===0,'Closed re-answer gate submits nothing');
 reanswerEnabled=true;render();
 answerEffects=['accepted-original-effect-22'];
 const invalidateReadiness=()=>window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'));
 invalidateReadiness();
 const pendingEvidence=()=>host.querySelector('[data-answer-effect-receipts]');
 await wait(()=>pendingEvidence(),'scoped original effect appears while final receipt is withheld');
 await click(pendingEvidence().querySelector('summary'));
 check(pendingEvidence().querySelector('code')?.textContent===answerEffects[0],'Original identity is unchanged while actions are held');
 const unsupportedAnswerActions=()=>calls.filter(call=>['reanswer','continueAnswer'].includes(call.type));
 const scopedReadCount=()=>calls.filter(call=>call.type==='readiness'&&call.sessionId==='A').length;
 let reads=scopedReadCount();
 await click(button('Re-answer',answer()));
 await wait(()=>scopedReadCount()>reads,'re-answer only refreshes the original status');
 reads=scopedReadCount();
 await click(button('Continue writing',answer()));
 await wait(()=>scopedReadCount()>reads,'continue writing only refreshes the original status');
 check(!unsupportedAnswerActions().length,'Pending original forbids new answer IPC actions');
 answerEffects=[];invalidateReadiness();
 await wait(()=>!pendingEvidence(),'original effect receipt clears the scope without a new action');
 const sendCountBeforeReanswer=calls.filter(call=>call.type==='send').length;
 const reanswer=button('Re-answer',answer());
 flushSync(()=>{reanswer.click();reanswer.click()});
 await wait(()=>composer().dataset.runState==='running','re-answer starts a separately identified run');
 const reanswerCalls=calls.filter(call=>call.type==='reanswer'), retry=reanswerCalls[0];
 check(reanswerCalls.length===1&&retry.sourceTurnId===sourceTurn&&retry.sessionId==='A'&&retry.operationId!==sourceTurn&&calls.filter(call=>call.type==='send').length===sendCountBeforeReanswer,'Re-answer submits once with the original turn and a fresh operation ID');
 await click(button('Stop this chat',host));
 await wait(()=>composer().dataset.runState==='idle','session stopped');
 const stop=calls.findLast(call=>call.type==='control');
 check(stop.scope==='session'&&stop.sessionId==='A'&&runs.B==='running','Stopping A must not control B');
 const userMessageId='user-'+sourceTurn, userMessage=()=>host.querySelector('[data-message-id="'+userMessageId+'"]');
 await click(button('Edit',userMessage()));
 const editBox=userMessage().querySelector('textarea[aria-label="Edit message text"]');
 check(editBox.value===first.text&&button('Send revision',userMessage()).disabled,'Editing starts from original text and unchanged revision is disabled');
 await value(editBox,'Write the revised script');
 await click(button('Send revision',userMessage()));
 const revision=calls.findLast(call=>call.type==='send');
 check(revision.editOfMessageId===userMessageId&&revision.sessionId==='A'&&revision.operationId!==sourceTurn&&revision.text==='Write the revised script','Edit resend preserves original message identity and uses a fresh operation ID');
 const revisedMessage=await wait(()=>host.querySelector('[data-message-id="user-'+revision.operationId+'"]'),'separate revised message appears');
 check(userMessage().textContent.includes(first.text)&&answer()?.querySelector('.creative-artifact-card'),'Original message and its answer artifact remain accessible');
 await click(button('Previous version',revisedMessage));
 check(document.activeElement===userMessage(),'Prior-version navigation focuses the original message');
 runs.A='queued';emit({type:'status',state:'queued',final:true});
 await wait(()=>composer().dataset.runState==='queued','queued state comes from Main projection');
 check(find('Continue queue')&&!find('Stop this chat')&&!find('Continue chat')&&!composer().querySelector('[aria-label="Chat run menu"]'),'Queued has an explicit queue continuation without pretending to be running or paused');
 const sendsBeforeQueueResume=calls.filter(call=>call.type==='send').length;
 await click(button('Continue queue',composer()));
 await wait(()=>composer().dataset.runState==='running','queue resumes through explicit session control');
 check(calls.filter(call=>call.type==='send').length===sendsBeforeQueueResume,'Queue continuation does not create a hidden input');
 runs.A='idle';emit({type:'status',state:'idle',final:true});
 await wait(()=>composer().dataset.runState==='idle','explicit idle projection restored');
 const sendCount=calls.filter(call=>call.type==='send').length;await value(input(),'中文输入法草稿');flushSync(()=>{input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'草稿'}));input().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true}));});await paint();check(calls.filter(call=>call.type==='send').length===sendCount&&input().value==='中文输入法草稿','IME confirmation must preserve draft without sending');await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="B"]'));await wait(()=>host.querySelector('.creative-error[role=alert]')?.textContent.includes('Finish composing before leaving.'),'IME barrier keeps its explicit localized reason');check(composer().dataset.sessionId==='A'&&input().value==='中文输入法草稿','Composition barrier preserves session and draft');language='zh';render();await paint();check(host.querySelector('.creative-error[role=alert]').textContent.includes('请先完成输入法编辑。'),'Existing safe composition error follows Chinese locale');language='en';render();await paint();await click(button('Dismiss error',host));flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'草稿'})));await paint();
 runs.A='reconciliation_required';emit({type:'status',state:'reconciliation_required'});await wait(()=>composer().dataset.runState==='reconciliation_required','unknown receipt gate reflected');flushSync(()=>{input().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));composer().requestSubmit();});await paint();check(calls.filter(call=>call.type==='send').length===sendCount&&!find('Send')&&!find('Continue chat'),'Unknown outcome cannot be resent by keyboard or form submission');
 runs.A='paused';emit({type:'status',state:'paused'});await wait(()=>composer().dataset.runState==='paused','paused status reflected');check(find('Continue chat')&&!find('Send'),'Paused chat must show Continue');flushSync(()=>input().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})));await paint();check(calls.filter(call=>call.type==='send').length===sendCount,'Enter must not submit paused chat');await click(button('Continue chat',host));await wait(()=>composer().dataset.runState==='running','explicit session resume');await click(button('Stop this chat',host));await wait(()=>composer().dataset.runState==='idle','resumed chat stopped');
 failSend=true;for(const locale of ['en','zh']){language=locale;render();await paint();await value(input(),'Preserved failure draft '+locale);await click(button(locale==='zh'?'发送':'Send',host));await wait(()=>host.querySelector('.creative-error[role=alert]'),'structured send failure');const alert=host.querySelector('.creative-error[role=alert]').textContent;check(alert.includes(locale==='zh'?failureDetail.messageZh:failureDetail.messageEn)&&!alert.includes(locale==='zh'?failureDetail.messageEn:failureDetail.messageZh),'Error must display only current locale after nested send catch');check(input().value==='Preserved failure draft '+locale&&failureError.assistantError===undefined,'Failed send must preserve draft after bridge drops custom Error properties');language=locale==='zh'?'en':'zh';render();await paint();const translated=host.querySelector('.creative-error[role=alert]').textContent;check(translated.includes(language==='zh'?failureDetail.messageZh:failureDetail.messageEn)&&!translated.includes(language==='zh'?failureDetail.messageEn:failureDetail.messageZh),'Existing structured error must follow current UI language');language=locale;render();await paint();await click(button(locale==='zh'?'关闭错误提示':'Dismiss error',host));}failSend=false;
 const matrix=[];for(const theme of ['dark','light'])for(const locale of ['en','zh'])for(const viewport of [{width:1280,height:820,zoom:1},{width:1024,height:768,zoom:1.25},{width:800,height:768,zoom:1}]){language=locale;document.documentElement.dataset.theme=theme;render();await auditBridge().viewport(viewport);await paint();check(document.documentElement.scrollWidth<=window.innerWidth+1,'Whole-window horizontal overflow '+JSON.stringify({theme,locale,viewport,scrollWidth:document.documentElement.scrollWidth,innerWidth:window.innerWidth}));check(composer().getBoundingClientRect().right<=window.innerWidth+1,'Composer escapes narrow window');check(!composer().querySelector('.creative-composer-hint')&&!composer().textContent.includes('Shift+Enter'),'Composer must not show permanent shortcut or rule descriptions');matrix.push({theme,locale,...viewport});}await auditBridge().capture('assistant-composer-zh-light-narrow');
 check(!errors.length,'Unexpected app errors '+errors.join(','));check(!duplicateKeys.length,'Duplicate React keys: '+duplicateKeys.join(','));root.unmount();console.error=originalConsoleError;return{orderedStreamAndFinal:true,orderedAfterSessionSwitch:true,reanswerRequestOnce:true,editedVersionNavigation:true,noDuplicateReactKeys:true,withdrawnRestoreWithoutSubmit:true,withdrawnDraftProtected:true,newInputUsesNewOperation:true,queuedIsNotRunning:true,terminalWorkerActionsHidden:true,unknownWorkerActionsHidden:true,scopedWorkerControl:true,toolTargetProjected:true,toolTargetNativeOpen:true,sessionModelIsolation:true,structuredExtensionReference:true,noPromptMutation:true,persistentQueueEditWithdraw:true,sessionStopIsolation:true,streamBeforeCompletion:true,noCrossSessionText:true,finalMessageDeduplicated:true,answerSavedAsDocument:true,defaultRightClosed:true,rawLogsHidden:true,syntheticImeDraftPreserved:true,unknownOutcomeCannotResubmit:true,explicitPausedResume:true,oneLocalizedToolCard:true,activeToolFeedbackReadable:true,toolReceiptUpdatesInPlace:true,expandedToolLabelsBilingual:true,localizedStructuredSendError:true,failedDraftPreserved:true,noPermanentComposerHints:true,layoutCases:matrix,evidence:'Production React components in isolated Electron, controlled public API fixture and synthetic UI events; production Main/runtime, paid providers and physical IME are separate evidence.'};
});`,
  })
  expect(result).toMatchObject({ sessionModelIsolation: true, structuredExtensionReference: true, persistentQueueEditWithdraw: true, sessionStopIsolation: true, streamBeforeCompletion: true, noCrossSessionText: true, finalMessageDeduplicated: true, orderedStreamAndFinal: true, orderedAfterSessionSwitch: true, reanswerRequestOnce: true, editedVersionNavigation: true, noDuplicateReactKeys: true, answerSavedAsDocument: true, defaultRightClosed: true })
}, 105_000)
