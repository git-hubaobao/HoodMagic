import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('invalidates a port attachment when the same menu switches to another source', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-port-attachment-ownership', width: 900, height: 650, graphics: 'warp', timeoutMs: 25_000,
    module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasPortCreateMenu } from '/src/renderer/src/components/workflow/CanvasPortCreateMenu.tsx';
import { CanvasAssistantSelectionContext } from '/src/renderer/src/features/canvas/hooks/canvasAssistantSelection.ts';
import { assertAudit as check, auditButton as button, clickAudit as click, nextPaint as paint, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/canvas.css';
const host=document.body.appendChild(document.createElement('main')); const root=createRoot(host);
const requests=[]; let closed=0;
const attach=intent=>new Promise(resolve=>requests.push({intent,resolve}));
const state=id=>({originNodeId:id,handleId:'text',handleType:'source',assistantAttachmentAvailable:true,clientPoint:{x:100,y:100},flowPoint:{x:100,y:100}});
const first=state('source-a'), second=state('source-b');
const render=current=>flushSync(()=>root.render(h(CanvasAssistantSelectionContext.Provider,{value:attach},h(CanvasPortCreateMenu,{
 language:'en',state:current,options:[],onClose(){closed++},onSelect(){}
}))));
render(first);
runRendererAudit(async()=>{
 await paint(); await click(button('Attach this port'));
 check(requests.length===1&&requests[0].intent.canContinue('source-a'),'Original source is owned while its menu is current');
 const oldMenu=document.querySelector('[role=menu]');
 render(second); await paint();
 check(document.querySelector('[role=menu]')===oldMenu,'Test reuses the mounted menu rather than hiding it');
 check(!requests[0].intent.canContinue('source-a'),'A replaced menu must invalidate the old in-flight source');
 requests[0].resolve(true); await paint();
 check(closed===0,'A late success cannot close the replacement menu');
 await click(button('Attach this port'));
 check(requests.length===2&&requests[1].intent.nodeId==='source-b'&&requests[1].intent.canContinue('source-b'),'The new source can attach independently');
 render(first); render(second); await paint();
 check(!requests[1].intent.canContinue('source-b'),'Switching away and back cannot revive a former intent');
 requests[1].resolve(false); await paint();
 await click(button('Attach this port')); requests[2].resolve(true); await paint();
 check(closed===1,'Only the live operation may close its menu');
 root.unmount();return { staleSourceRejected:true, lateCloseRejected:true, returnVisitIsNew:true };
});`,
  })
  expect(result).toMatchObject({ staleSourceRejected: true, lateCloseRejected: true, returnVisitIsNew: true })
}, 35_000)
