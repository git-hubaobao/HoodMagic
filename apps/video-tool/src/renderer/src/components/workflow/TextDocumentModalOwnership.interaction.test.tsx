import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('registers native text document dialogs and releases their notification, focus and background ownership', async () => {
  const { result } = await runElectronRendererAudit<{
    nativeModalRegistered: boolean
    backgroundErrorDeferred: boolean
    cancelFocusRestored: boolean
    saveFocusRestored: boolean
    escapeFocusRestored: boolean
    contextChangeReleased: boolean
    unmountReleased: boolean
    savedBodies: string[]
    nativeActions: number
  }>({
    label: 'text-document-modal-ownership',
    width: 980,
    height: 760,
    graphics: 'warp',
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {NotificationCard,NotificationHost} from '/src/renderer/src/app/NotificationHost.tsx';
import {activeModalRoot} from '/src/renderer/src/hooks/modalBackground.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue} from '/src/test-support/rendererAuditClient.ts';
const base=createPrimaryWorkflow('native-text-modal'),savedBodies=[];
const originalOverflow=document.body.style.overflow;
let control,nativeActions=0;
function Surface(){
 const [mounted,setMounted]=useState(true),[context,setContext]=useState(base.id),[error,setError]=useState(false);
 const [data,setData]=useState({label:'Native modal owner',prompt:'Keep generation prompt',providerId:'fixture',model:'fixture',temperature:0.5,maxTokens:64,documentText:'Saved document'});
 control={setMounted,setContext,setError};
 const workflow={...base,id:context,nodes:[{id:'text-owner',type:'text_generation',position:{x:0,y:0},data}],edges:[]};
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,onUpdateText:async(id,patch)=>{check(id==='text-owner','Save escaped its original node');if(typeof patch.documentText==='string'){savedBodies.push(patch.documentText);setData(value=>({...value,...patch}))}}};
 return h(WorkflowNodeActionsProvider,{value:actions},
  h('main',{className:'canvas-workbench',style:{height:'100%',width:'100%'}},
   h('button',{id:'outside-document',type:'button',style:{position:'fixed',left:24,top:24}},'Unrelated background action'),
   h('div',{style:{position:'absolute',left:40,top:100,width:400}},mounted?h(TextGenerationWorkflowNode,{id:'text-owner',data,selected:true}):null)),
  error?h(NotificationHost,null,h(NotificationCard,{message:'Background generation failed',error:true,announcementId:'native-document-background-error',closeLabel:'Dismiss background failure',onDismiss:()=>setError(false)})):null);
}
const host=document.createElement('div');document.body.append(host);
const root=createRoot(host);root.render(h(ReactFlowProvider,null,h(Surface)));
const dialog=()=>document.querySelector('dialog[open].workflow-text-document-dialog');
const opener=()=>host.querySelector('.workflow-node-keyboard-activation');
const notice=()=>document.querySelector('.notification-card.error-toast');
async function pointer(element){
 check(element&&!element.disabled,'Enabled native modal action');element.scrollIntoView({block:'nearest'});await paint();
 const rect=element.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
 check(element.contains(document.elementFromPoint(x,y))&&!element.closest('[inert]'),'Modal action is covered or inert');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});
 nativeActions++;await paint();
}
const footerButton=text=>[...dialog().querySelectorAll('footer button')].find(button=>button.textContent.trim()===text);
async function open(){opener().focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});nativeActions++;await wait(()=>dialog(),'actual native document modal');check(dialog().matches(':modal'),'Native showModal contract was lost');check(activeModalRoot(document)===dialog(),'Native document modal is absent from shared ownership');check(document.getElementById('outside-document').closest('[inert]'),'Unrelated background action is not locked');check(!dialog().closest('[inert]'),'Native modal acquired its own background lock');check(dialog().querySelector('textarea')===document.activeElement,'Document editor did not retain initial focus')}
async function closed(label,restoreFocus=true){await wait(()=>!dialog()&&!activeModalRoot(document),label+' released modal root');check(!document.querySelector('[inert]'),'Closing native modal leaked an inert branch');check(document.body.style.overflow===originalOverflow,'Closing native modal leaked overflow lock');if(restoreFocus)await wait(()=>document.activeElement===opener(),label+' returns focus to original node')}
runRendererAudit(async()=>{
 await wait(()=>opener(),'native document opener');await paint();
 await open();flushSync(()=>control.setError(true));await paint();await paint();
 check(!notice(),'Background generation error entered an unrelated native document modal');
 for(let index=0;index<8;index++){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});check(dialog().contains(document.activeElement),'Native document Tab escaped its owner')}
 await auditBridge().capture('native-document-background-notification-deferred');
 await pointer(footerButton('Cancel'));await closed('Cancel');check(notice()?.textContent.includes('Background generation failed'),'Closing native modal lost the deferred background failure');
 await pointer(document.querySelector('.notification-dismiss'));check(!notice(),'Deferred background failure was not dismissible');
 await open();await setAuditValue(dialog().querySelector('textarea'),'Explicit saved document');
 flushSync(()=>control.setError(true));await paint();check(!notice(),'A newly arriving background failure entered the saving modal');
 await pointer(footerButton('Save and close'));await closed('Save');check(savedBodies.length===1&&savedBodies[0]==='Explicit saved document','Explicit save lost the original body target');
 check(notice(),'Save lost deferred background failure');
 await open();check(!notice(),'Existing background error entered reopened native modal');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});
 await closed('Escape');check(savedBodies.length===1,'Escape saved a document');
 await open();flushSync(()=>control.setContext('switched-context'));await closed('Context change',false);
 check(notice(),'Context change retained the old modal notification owner');
 await open();flushSync(()=>control.setMounted(false));await closed('Unmount',false);
 check(notice(),'Unmount lost the deferred background error');await pointer(document.getElementById('outside-document'));check(document.activeElement===document.getElementById('outside-document'),'Unmount left native interaction locked');
 await auditBridge().capture('native-document-owner-released-after-context-and-unmount');
 root.unmount();check(!activeModalRoot(document)&&!document.querySelector('[inert]'),'Whole host unmount retained modal ownership');
 return{nativeModalRegistered:true,backgroundErrorDeferred:true,cancelFocusRestored:true,saveFocusRestored:true,escapeFocusRestored:true,contextChangeReleased:true,unmountReleased:true,savedBodies,nativeActions};
});
`,
  })
  expect(result).toMatchObject({
    nativeModalRegistered: true,
    backgroundErrorDeferred: true,
    cancelFocusRestored: true,
    saveFocusRestored: true,
    escapeFocusRestored: true,
    contextChangeReleased: true,
    unmountReleased: true,
    savedBodies: ['Explicit saved document'],
  })
  expect(result.nativeActions).toBeGreaterThanOrEqual(9)
}, 60_000)
