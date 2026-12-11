import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('does not turn an adopted text result into a manual edit when attaching a range', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'text-range-attachment-preserves-adoption', width: 1100, height: 800, graphics: 'warp', timeoutMs: 25_000,
    module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { createPrimaryWorkflow } from '@hoodmagic/video-core';
import { ReactFlowProvider } from '@xyflow/react';
import { TextGenerationWorkflowNode } from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import { WorkflowNodeActionsProvider } from '/src/renderer/src/components/workflow/WorkflowNodes.tsx';
import { CanvasAssistantSelectionContext } from '/src/renderer/src/features/canvas/hooks/canvasAssistantSelection.ts';
import { assertAudit as check, auditButton as button, clickAudit as click, setAuditValue as value, runRendererAudit, waitForAudit as wait, nextPaint as paint } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/canvas.css';
const workflow=createPrimaryWorkflow('attachment-owner','2026-11-22T00:00:00Z'), updates=[], attached=[];
const data={label:'Text',prompt:'',documentText:'Older editable fallback',temperature:0.5,maxTokens:256};
const selection={revision:3,runId:'run-adopted',artifactId:'artifact-adopted',availability:'available'};
let currentSelection={revision:3,runId:'run-adopted',artifactId:'artifact-adopted'};
const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[],
  textGenerationViews:new Map([['text-1',{runtimeV2Enabled:true,activeText:'Adopted generated answer',selection,artifacts:[],runs:[]}]]),
  getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange(){},onPromptMentionSelect:()=>false,onRunNode(){},getRunDisabledReason:()=>undefined,
  onUpdateText:async (...args)=>{
    updates.push(args);
    check(JSON.stringify(args[2])===JSON.stringify(currentSelection),'Every edit must use the current exact selection guard');
    currentSelection=currentSelection.runId?{revision:currentSelection.revision+1}:currentSelection;
    data.documentText=args[1].documentText;
    actions.textGenerationViews.set('text-1',{runtimeV2Enabled:true,selection:currentSelection,artifacts:[],runs:[]});
  }
};
const root=createRoot(document.body.appendChild(document.createElement('main')));
flushSync(()=>root.render(h(ReactFlowProvider,null,h(WorkflowNodeActionsProvider,{value:actions},h(CanvasAssistantSelectionContext.Provider,{value:async intent=>{
  attached.push(intent.target);
  check(intent.canContinue('text-1'),'Current range keeps ownership and offsets');
  await intent.commitEditor();
  return false;
}},h(TextGenerationWorkflowNode,{id:'text-1',data,selected:true}))))));
runRendererAudit(async()=>{
  const keyboardOpen=await wait(()=>document.querySelector('.workflow-node-keyboard-activation'),'text node keyboard activator');
  await paint(); keyboardOpen.focus(); flushSync(()=>keyboardOpen.click());
  const editor=await wait(()=>document.querySelector('dialog textarea'),'adopted text editor');
  check(editor.value==='Adopted generated answer','Editor initially displays the adopted result');
  editor.setSelectionRange(0,7);
  const attach=()=>button('Attach selected text',document.querySelector('dialog'));
  await click(attach());
  check(document.querySelector('dialog [role=alert]')?.textContent.includes('not the saved editable document'),'Explains explicit save rather than changing an adopted result');
  check(updates.length===0&&attached.length===0&&editor.value==='Adopted generated answer','Read-only attach cannot flatten current adopted result');
  await value(editor,'Edited explicitly');
  editor.setSelectionRange(0,6);
  await click(attach());
  await wait(()=>document.querySelector('dialog [role=alert]')?.textContent.includes('was not attached'),'Local feedback on rejection');
  check(updates.length===1&&updates[0][1].documentText==='Edited explicitly'&&updates[0][2].artifactId==='artifact-adopted','Actual edit still saves against original editable selection');
  check(attached.length===1&&attached[0].start===0&&attached[0].end===6&&editor.value==='Edited explicitly','Rejected attachment retains edited text and exact requested range');
  await value(editor,'Second explicit edit');
  await click(button('Save and close',document.querySelector('dialog')));
  await wait(()=>!document.querySelector('dialog'),'Save after a failed attachment');
  check(updates.length===2&&updates[1][3]==='Edited explicitly','Retry history starts from the last acknowledged edit rather than the old adopted output');
  check(updates[1][2].revision===4&&!updates[1][2].runId&&updates[1][4]===null,'The saved edit uses Main clear-selection postcondition and retains CAS');
  root.unmount();return { readOnlyAdoptionPreserved:true, editedSavedOnce:true, localFailureVisible:true, editAfterRejectedAttach:true };
});`,
  })
  expect(result).toMatchObject({ readOnlyAdoptionPreserved: true, editedSavedOnce: true, localFailureVisible: true, editAfterRejectedAttach: true })
}, 35_000)
