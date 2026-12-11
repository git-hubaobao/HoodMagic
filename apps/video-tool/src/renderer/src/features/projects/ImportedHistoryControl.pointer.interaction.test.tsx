import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type ImportedHistoryPointerAudit = Readonly<{
  cases: readonly { mediaKind: string; language: string; zoom: number; nativeClick: boolean }[]
  decorativeTitlesPreserved: boolean
  stableSources: boolean
  previews: readonly { workflowId: string; reference: { snapshotId: string; outputId: string } }[]
  mutations: number
  canvasGestureLeaks: number
}>

// Real node, Provider, CSS, portal and native Electron input. The read-only
// original metadata bridge is a fixture, not production Main/package acceptance.
const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createCanvasPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImportedCanvasResultsProvider} from '/src/renderer/src/features/projects/ImportedCanvasResultsContext.tsx';
import {ImportedResultWorkflowNode} from '/src/renderer/src/features/projects/ImportedResultWorkflowNode.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {projectCopy} from '/src/renderer/src/features/projects/projectUi.ts';
import {auditBridge as bridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import {realClick,key,viewport} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
const host=document.createElement('main');host.className='canvas-workbench';
host.style.cssText='position:relative;padding:100px 40px;min-height:100dvh';
document.body.append(host);const root=createRoot(host),cases=[],previews=[],trustedClicks=[],ownedWorkflowIds=new Set();
let workflow,language='zh',mutations=0,canvasGestureLeaks=0;
const forbidden=()=>{mutations++;throw Error('History navigation must not mutate, export, convert or generate');};
const api={
  async listImportedCanvasResults(){return []},
  async previewImportedCanvasResult(workflowId,reference){
    previews.push({workflowId,reference:structuredClone(reference)});
    return {reference,availability:'missing',mediaKind:reference.outputId==='image-output'?'image':'video',name:'Preserved original',sourceLabel:'Imported project'};
  },
  async getChatResultCanvasLegacySource(){return undefined},
  exportImportedCanvasResult:forbidden,selectImportedCanvasResult:forbidden,
  convertChatResultCanvasNode:forbidden,getChatResultCanvasTransferReceipt:forbidden,
  getWorkflowForCanvasItem:forbidden,onChatResultCanvasTransferred(){return()=>{}},
};
const reference=mediaKind=>({snapshotId:'snapshot-'+mediaKind,outputId:mediaKind+'-output'});
const render=()=>flushSync(()=>root.render(
  h(ReactFlowProvider,null,
    h(WorkflowNodeActionsProvider,{value:{language,workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),onRunNode:forbidden,onRenameNode:forbidden}},
      h(ImportedCanvasResultsProvider,{api,workflow,language,readWorkflow:()=>workflow,flushWorkflow:forbidden,adoptWorkflow:forbidden},
        h('div',{style:{display:'flex',gap:40},onPointerDown:()=>canvasGestureLeaks++,onClick:()=>canvasGestureLeaks++,onDoubleClick:()=>canvasGestureLeaks++,onKeyDown:()=>canvasGestureLeaks++},
          ...workflow.nodes.map(node=>h('div',{key:node.id,'data-history-node':node.id},
            h(ImportedResultWorkflowNode,{id:node.id,type:'imported_result',data:node.data,selected:false})))))))));
const node=mediaKind=>document.querySelector('[data-history-node="imported-'+mediaKind+'"]');
const trigger=mediaKind=>node(mediaKind).querySelector('.imported-history-trigger');
runRendererAudit(async()=>{
  for(const settings of [{language:'zh',theme:'dark',zoom:1},{language:'en',theme:'light',zoom:1.5}]){
    flushSync(()=>root.render(null));language=settings.language;
    document.documentElement.dataset.theme=settings.theme;document.documentElement.lang=language;
    await viewport(1264,781,settings.zoom);
    workflow={...createCanvasPrimaryWorkflow('imported-history-'+language),revision:7,nodes:['image','video'].map(mediaKind=>({
      id:'imported-'+mediaKind,type:'imported_result',position:{x:0,y:0},data:{name:'Imported '+mediaKind,mediaKind,reference:reference(mediaKind)},
    }))};
    ownedWorkflowIds.add(workflow.id);const original=JSON.stringify(workflow);render();
    await wait(()=>trigger('image')&&trigger('video')&&previews.some(entry=>entry.workflowId===workflow.id&&entry.reference.outputId==='video-output'),'imported source controls ready');await paint();
    for(const mediaKind of ['image','video']){
      const control=trigger(mediaKind),header=node(mediaKind).querySelector('.workflow-node-header');
      check(getComputedStyle(header).pointerEvents==='none'&&getComputedStyle(header.querySelector(':scope > svg')).pointerEvents==='none','Decorative title/icon became an interactive Canvas surface');
      check(control.getAttribute('aria-label')===projectCopy(language).importedResult,'History action lost its accessible name');
      const initialClicks=trustedClicks.length;
      control.addEventListener('click',event=>trustedClicks.push({nodeId:'imported-'+mediaKind,isTrusted:event.isTrusted}));
      await bridge().capture('imported-history-before-'+mediaKind+'-'+language);
      // realClick requires document.elementFromPoint to hit this control and
      // dispatches mouseDown/mouseUp through Electron, never HTMLElement.click().
      await realClick(control);
      const dialog=await wait(()=>document.querySelector('.project-transfer-panel[role="dialog"]'),'native pointer opens imported '+mediaKind+' history');
      check(trustedClicks.length===initialClicks+1&&trustedClicks.at(-1).isTrusted,'History was not opened by a trusted native click');
      check(dialog.querySelector('h2').textContent===projectCopy(language).importedResult&&dialog.textContent.includes(projectCopy(language).missingResult),'Historical original/status not rendered');
      check(!dialog.querySelector('.project-transfer-footer'),'Standalone history unexpectedly exposed selection mutations');
      check(document.querySelectorAll('[aria-modal="true"][role="dialog"]').length===1,'History created duplicate modal ownership');
      await bridge().capture('imported-history-open-'+mediaKind+'-'+language);
      await key('Escape');await wait(()=>!document.querySelector('.project-transfer-panel'),'history closes with Escape');await paint();
      check(document.activeElement===control,'Escape failed to restore the exact imported trigger');
      await key('Space');await wait(()=>document.querySelector('.project-transfer-panel'),'keyboard reopens history');
      await key('Escape');await paint();
      check(document.activeElement===control&&JSON.stringify(workflow)===original,'History keyboard navigation changed focus/source/workflow');
      cases.push({mediaKind,language,zoom:settings.zoom,nativeClick:true});
    }
  }
  const stableSources=previews.every(entry=>ownedWorkflowIds.has(entry.workflowId)&&JSON.stringify(entry.reference)===JSON.stringify(reference(entry.reference.outputId==='image-output'?'image':'video')));
  check(stableSources&&[...ownedWorkflowIds].every(workflowId=>['image','video'].every(mediaKind=>previews.some(entry=>entry.workflowId===workflowId&&JSON.stringify(entry.reference)===JSON.stringify(reference(mediaKind))))),'History mixed or lost fixed original identity: '+JSON.stringify(previews));
  check(mutations===0&&canvasGestureLeaks===0,'History interactions leaked Canvas gestures or business writes');
  flushSync(()=>root.unmount());host.remove();
  return {cases,decorativeTitlesPreserved:true,stableSources,previews,mutations,canvasGestureLeaks};
});
`

it('opens imported image/video history by native hit-tested pointer while retaining decorative titles, source and focus', async () => {
  const { result } = await runElectronRendererAudit<ImportedHistoryPointerAudit>({
    label: 'imported-history-native-pointer',
    module,
    graphics: 'warp',
    width: 1264,
    height: 781,
    timeoutMs: 35_000,
  })
  expect(result.cases).toEqual([
    { mediaKind: 'image', language: 'zh', zoom: 1, nativeClick: true },
    { mediaKind: 'video', language: 'zh', zoom: 1, nativeClick: true },
    { mediaKind: 'image', language: 'en', zoom: 1.5, nativeClick: true },
    { mediaKind: 'video', language: 'en', zoom: 1.5, nativeClick: true },
  ])
  expect(result.decorativeTitlesPreserved).toBe(true)
  expect(result.stableSources).toBe(true)
  expect(result.mutations).toBe(0)
  expect(result.canvasGestureLeaks).toBe(0)
}, 45_000)
