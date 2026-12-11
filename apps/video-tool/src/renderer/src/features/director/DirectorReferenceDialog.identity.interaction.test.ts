import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Actual React dialog and owned Electron DOM. Main IPC is an explicit local
// identity fixture; this suite does not claim packaged-App or provider evidence.
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {DirectorReferenceDialog} from '/src/renderer/src/features/director/DirectorReferenceDialog.tsx';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,clickAudit as click,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/director/director.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host),calls=[];
const task={id:'native-canvas-task',workflowOwnerId:'retained-legacy-owner',kind:'canvas',title:'Legacy Canvas'};
let mismatch=false;
const api={
 async getSessionState(){return{workspaceItems:[task]};},
 async getWorkflowForCanvasItem(id){check(id===task.id,'Dialog queried a graph owner as if it were a task');return{id:'workflow-retained-legacy-owner',projectId:mismatch?'foreign-owner':task.workflowOwnerId,revision:17,nodes:[],edges:[]};},
 async attachDirectorExport(request){calls.push(structuredClone(request));return{operationId:request.operationId,workspaceItemId:task.id,nodeId:'attached-original'};},
};
const open=key=>flushSync(()=>root.render(h(DirectorReferenceDialog,{key,api,exportId:'real-local-export',title:'Original',language:'en',onClose(){},onPublished:async()=>{}})));
runRendererAudit(async()=>{
 open('valid');await wait(()=>visible('.director-target-list button'),'destinations loaded');
 await click(button('Legacy CanvasCanvas',visible('.director-target-list')));
 await wait(()=>visible('.director-dialog-body')?.textContent.includes('Canvas r17'),'actual task revision captured');
 check(!button('Add to selected destination').disabled,'Legacy task cannot be selected');
 await auditBridge().capture('director-legacy-canvas-reference-ready');
 await click(button('Add to selected destination'));await wait(()=>visible('.director-success'),'local original acknowledged');
 check(calls.length===1&&calls[0].target.workspaceItemId===task.id&&calls[0].target.expectedGraphRevision===17,'Reference used owner identity or wrong revision');
 flushSync(()=>root.render(null));await paint();mismatch=true;open('wrong-owner');
 await wait(()=>visible('.director-target-list button'),'second destinations loaded');
 await click(button('Legacy CanvasCanvas',visible('.director-target-list')));
 await wait(()=>visible('.director-error'),'foreign graph owner refused');
 check(button('Add to selected destination').disabled,'Foreign graph was actionable');check(calls.length===1,'Foreign owner submitted an attachment');
 await auditBridge().capture('director-legacy-canvas-reference-owner-refused');
 flushSync(()=>root.render(null));await paint();
 return{distinctTaskAndOwner:true,capturedGraphRevision:17,referenceCalls:calls.length,foreignOwnerRefused:true};
});
`

describe('Director reference identity in the actual Renderer', () => {
  it('captures the true Canvas task and refuses a graph returned for another owner', async () => {
    const { result } = await runElectronRendererAudit<{ distinctTaskAndOwner: boolean; capturedGraphRevision: number; referenceCalls: number; foreignOwnerRefused: boolean }>({
      label: 'director-reference-legacy-identity', module, evidenceDirectory: 'creative-harness', width: 950, height: 750, focusIsolation: true, timeoutMs: 45_000,
    })
    expect(result).toMatchObject({ distinctTaskAndOwner: true, capturedGraphRevision: 17, referenceCalls: 1, foreignOwnerRefused: true })
  }, 60_000)
})
