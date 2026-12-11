import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h, Fragment} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasToolbar} from '/src/renderer/src/features/canvas/components/CanvasToolbar.tsx';
import {CanvasTemplateSaveButton} from '/src/renderer/src/features/templates/CanvasTemplateSaveButton.tsx';
import {ProjectTransferManager} from '/src/renderer/src/features/projects/ProjectTransferManager.tsx';
import {CanvasProjectExportButton} from '/src/renderer/src/features/projects/CanvasProjectExportButton.tsx';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100dvh;min-width:0;background:var(--surface-app)';document.body.append(host);const root=createRoot(host);
let currentZoom=1;const workflow=createPrimaryWorkflow('current-canvas','2026-10-01T00:00:00.000Z');
const api={async getCanvasTemplateEditContext(){return {workspaceItemId:workflow.projectId,templateId:'template-current',templateRevision:1,baseTemplateVersion:1,savedGraphRevision:workflow.revision}},onProjectTransferProgress(){return()=>{}},async listCanvasProjectImports(){return []},async listCanvasProjectExports(){return []},async listPendingCanvasProjectExports(){return []}};
const labels={undo:'Undo',redo:'Redo'};
const render=async(language='zh')=>{flushSync(()=>root.render(h('section',{className:'canvas-workbench'},h(CanvasToolbar,{language,labels,persistenceStatus:'idle',persistenceLabel:language==='zh'?'已保存':'Saved',activeRunsLabel:'0 tasks',mutationsDisabled:false,pastCount:0,futureCount:0,execute(){},projectActions:h(Fragment,null,h(CanvasTemplateSaveButton,{api,language,workspaceItemId:workflow.projectId,title:workflow.name,graphRevision:workflow.revision,flushWorkflow:async()=>workflow}),h(ProjectTransferManager,{api,language,onPublished:async()=>{},onOpenCanvas:async()=>{},exportAction:h(CanvasProjectExportButton,{api,language,workspaceItemId:workflow.projectId,flushWorkflow:async()=>workflow})}))}))));await paint()};
async function click(element){element.scrollIntoView({block:'center'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Toolbar target occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*currentZoom,y:y*currentZoom,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;for(const language of ['zh','en']){await render(language);for(const zoom of [1,1.25,1.5]){currentZoom=zoom;await auditBridge().viewport({width:980,height:640,zoom});await paint();const save=visible('.canvas-save-indicator'),r=save.getBoundingClientRect();check(r.bottom<=innerHeight&&r.right<=innerWidth,'Toolbar action outside window');const bar=visible('.canvas-toolbar'),barRect=bar.getBoundingClientRect();check(!bar.querySelector('.canvas-template-save-state'),'Permanent template status still displayed');check(bar.querySelectorAll('.canvas-view-island button').length===3,'Left island missing Undo/Redo/Reload');for(const control of [...bar.querySelectorAll(':scope>button,:scope>output,.canvas-operations-island button')].filter(item=>item.getClientRects().length)){const cr=control.getBoundingClientRect();check(cr.top>=barRect.top&&cr.bottom<=barRect.bottom+1&&cr.right<=innerWidth,'Wrapped toolbar clipped an action');}const projectSummary=visible('.canvas-project-menu>button');const iconBox=projectSummary.querySelector('svg').getBoundingClientRect(),textBox=projectSummary.querySelector('span').getBoundingClientRect();check(textBox.left>iconBox.left&&Math.abs(textBox.top-iconBox.top)<5,'Project menu label wraps below its icon');check(visible('.canvas-operations-island>.canvas-project-action>span'),'Save template label hidden at supported zoom');await click(projectSummary);const menu=visible('.project-command-menu'),mr=menu.getBoundingClientRect();check(mr.left>=0&&mr.right<=innerWidth&&mr.bottom<=innerHeight,'Project menu outside viewport');await click(button(language==='zh'?'打开画板工程':'Open Canvas project',menu));const transfer=await wait(()=>visible('.project-transfer-panel'),'toolbar import opened');check(button(language==='zh'?'打开':'Open',transfer).disabled,'Opening without a selected project became actionable');await click(button(language==='zh'?'取消操作':'Cancel operation',transfer));await wait(()=>!visible('.project-transfer-panel'),'toolbar import closed');check(document.activeElement===projectSummary,'Import modal did not return focus to visible project summary');await auditBridge().capture('canvas-toolbar-'+theme+'-'+language+'-'+Math.round(zoom*100));}}}

check(!visible('.canvas-recovery-toolbar-button')&&!visible('.canvas-recovery-notice'),'Recovery UI returned');flushSync(()=>root.render(null));return{cases:12};
});
`

it('keeps Canvas toolbar and project actions usable without recovery controls at supported zoom', async () => {
  const { result } = await runElectronRendererAudit({ label: 'canvas-current-toolbar', module, graphics: 'warp', width: 1264, height: 781, evidenceDirectory: 'ui-optimization', timeoutMs: 120_000 })
  expect(result).toEqual({ cases: 12 })
}, 150_000)
