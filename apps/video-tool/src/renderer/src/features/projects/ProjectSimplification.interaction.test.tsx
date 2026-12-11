import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ProjectTransferManager} from '/src/renderer/src/features/projects/ProjectTransferManager.tsx';
import {CanvasProjectExportButton} from '/src/renderer/src/features/projects/CanvasProjectExportButton.tsx';
import {projectCopy} from '/src/renderer/src/features/projects/projectUi.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,clickAudit as click,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.padding='24px';document.body.append(host);const root=createRoot(host);
let inspections=[],preparations=[],published=[],exported=[],currentInspection;
const base={title:'Fixture project',nodeCount:3,outputCount:4,originalBytes:2048,externalDependencies:[],runtimeBindingHints:[{nodeId:'one',modelLabel:'Fixture model',mediaKind:'image',requiredCapabilities:['image-generation']}]};
const api={onProjectTransferProgress(){return()=>{}},async listCanvasProjectImports(){return[]},async listCanvasProjectExports(){return[]},async listPendingCanvasProjectExports(){return[]},
 async getCanvasProjectImport(){return currentInspection},async inspectCanvasProject(request){inspections.push(request);return currentInspection={...base,operationId:request.operationId,state:'inspected',destination:request.destination,originalCount:2}},
 async getCanvasProjectExport(){return undefined},async prepareCanvasProjectExport(request){preparations.push(request);return{...base,...request,graphRevision:7,format:request.format,offlineComplete:true,fileCount:2,totalBytes:2048,state:'captured'}},
 async publishCanvasProject(request){published.push(request);throw Error('Fixture failure')},async exportCanvasProject(request){exported.push(request);return{cancelled:true}},async cancelProjectTransfer(){}};
const flushWorkflow=async()=>({id:'workflow',projectId:'canvas',revision:7,nodes:[],edges:[],title:'Current Canvas'});
runRendererAudit(async()=>{
 for(const language of ['zh','en']){
 const c=projectCopy(language);flushSync(()=>root.render(h(ProjectTransferManager,{api,language,currentCanvas:{workspaceItemId:'canvas',workflowId:'workflow',title:'Current Canvas',flushWorkflow},onPublished:async()=>{},onOpenCanvas:async()=>{},exportAction:h(CanvasProjectExportButton,{api,language,workspaceItemId:'canvas',flushWorkflow})})));await paint();
 const trigger=visible('.canvas-project-menu>button');await click(trigger);const menu=await wait(()=>visible('.project-command-menu'),'menu');
 const primary=[...menu.querySelectorAll('.project-command-list>button[role=menuitem]')].map(item=>item.textContent.trim());check(primary.join('|')===[c.mergeProject,c.importProject,c.exportProject,c.records].join('|'),'Engineering menu should expose export history beside import and export');
 check(!menu.querySelector('details'),'Export history is still hidden in More');
 await click(button(c.mergeProject,menu));await wait(()=>visible('[role=dialog]'),'merge dialog');check(document.querySelector('[role=dialog]').textContent.includes('Current Canvas'),'Merge target name missing');
 await click(button(c.chooseZip));await wait(()=>visible('[data-project-import]'),'inspection');check(inspections.at(-1).destination.workspaceItemId==='canvas','Merge changed captured destination');
 check(!visible('[data-project-import]').innerText.includes('image-generation'),'Technical binding detail leaked into summary');
 const backdrop=document.querySelector('.project-transfer-backdrop');backdrop.click();await paint();check(visible('[role=dialog]'),'Project backdrop dismissed inspection');await escape();check(document.activeElement===trigger,'Project focus did not return');
 await click(trigger);await click(button(c.exportProject,visible('.project-command-menu')));const exportDialog=await wait(()=>visible('[role=dialog]'),'export');
 check(!exportDialog.querySelector('fieldset')?.getClientRects().length,'Default flow exposes container format');
 const exportButton=button(c.exportAction,exportDialog);check(exportButton,'Export is not the primary action');await click(exportButton);await wait(()=>visible('[data-project-export]'),'prepared export');
 check(preparations.at(-1).format==='zip','Default export format is not .hoodproject');
 check(!visible('[data-project-export]').innerText.includes(c.revision),'Revision exposed in normal export flow');
 await escape();await auditBridge().viewport({width:1024,height:768,zoom:1.25});document.documentElement.dataset.theme=language==='en'?'light':'dark';await click(trigger);await auditBridge().capture('project-menu-'+language+'-125');await escape();currentInspection=undefined;
 }
 return {primary:true,details:true,target:true,backdrop:true,format:true,technicalDetails:true};
});
`

it('offers direct export history with import and export commands, named merge target and progressive details in Electron', async () => {
  const { result } = await runElectronRendererAudit({ label: 'project-simplification-repair', module, graphics: 'warp', evidenceDirectory: 'library-storyboard-polish-2026-10-19' })
  expect(result).toEqual({ primary: true, details: true, target: true, backdrop: true, format: true, technicalDetails: true })
}, 90_000)
