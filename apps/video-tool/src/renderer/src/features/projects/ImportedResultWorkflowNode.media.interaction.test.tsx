import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createCanvasPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImportedCanvasResultsProvider} from '/src/renderer/src/features/projects/ImportedCanvasResultsContext.tsx';
import {ImportedResultWorkflowNode} from '/src/renderer/src/features/projects/ImportedResultWorkflowNode.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const host=document.createElement('main');
host.className='canvas-workbench';host.style.cssText='padding:80px 40px;min-height:100dvh';
document.body.append(host);
const root=createRoot(host),checks=[],failures=[];
let graph,scenario,canvasZoom=1;
const forbidden=()=>{throw Error('Read-only node thumbnails must not mutate or generate');};
const api={
 listImportedCanvasResults:async()=>[],
 previewImportedCanvasResult:async(_workflowId,reference)=>({
  reference,availability:'available',mediaKind:'image',name:scenario.name,sourceLabel:'Director import',
  mediaUrl:'hoodmagic-image://workbench/'+scenario.contentId,
  ...(scenario.noMetadata?{}:{width:scenario.width,height:scenario.height}),
 }),
 getChatResultCanvasLegacySource:async()=>undefined,onChatResultCanvasTransferred:()=>()=>{},
 getWorkflowForCanvasItem:forbidden,selectImportedCanvasResult:forbidden,exportImportedCanvasResult:forbidden,
};
function render(){
 const node=graph.nodes[0];
 flushSync(()=>root.render(h(ReactFlowProvider,null,
  h(ImportedCanvasResultsProvider,{api,workflow:graph,language:'en',readWorkflow:()=>graph,flushWorkflow:forbidden,adoptWorkflow:forbidden},
   h(WorkflowNodeActionsProvider,{value:{language:'en',workflow:graph,mutationsDisabled:false,
    runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),onRunNode:forbidden}},
    h('div',{className:'react-flow__node react-flow__node-imported_result',style:{position:'relative',width:320,transform:'scale('+canvasZoom+')',transformOrigin:'top left'}},
     h(ImportedResultWorkflowNode,{id:node.id,type:node.type,data:node.data,selected:false})))))));
}
async function waitForHoverShadow(node,media,expected,label){
 let previousShadow,stableFrames=0,lastSample;
 try{
  await wait(()=>node.matches(':hover')===expected,label+' native hover state',2000);
  // Native input can precede style recalculation. Paint before inspecting the transition.
  await paint();
  return await wait(()=>{
   const shadow=getComputedStyle(media).boxShadow;
   const transitions=media.getAnimations().filter(animation=>animation.transitionProperty==='box-shadow'&&
    (animation.pending||animation.playState==='running')).map(animation=>({pending:animation.pending,playState:animation.playState}));
   lastSample={hovered:node.matches(':hover'),shadow,transitions};
   const ready=lastSample.hovered===expected&&transitions.length===0&&(expected?shadow!=='none':shadow==='none');
   if(!ready){previousShadow=undefined;stableFrames=0;return null;}
   stableFrames=shadow===previousShadow?stableFrames+1:1;previousShadow=shadow;
   return stableFrames>=2?lastSample:null;
  },label+' stable completed box-shadow transition',2000);
 }catch(error){
  throw Error(String(error instanceof Error?error.message:error)+'; hover sample '+JSON.stringify({expected,lastSample,stableFrames}));
 }
}
runRendererAudit(async()=>{
 for(const setting of [
  {theme:'dark',zoom:1,canvasZoom:1},{theme:'dark',zoom:1,canvasZoom:0.65},
  {theme:'light',zoom:1.25,canvasZoom:1},{theme:'light',zoom:1.25,canvasZoom:0.8},
 ]){
  document.documentElement.dataset.theme=setting.theme;
  canvasZoom=setting.canvasZoom;
  await auditBridge().viewport({width:1266,height:813,zoom:setting.zoom});
  for(const value of [
   {name:'keyframe',width:1280,height:720,contentId:'a'.repeat(64)+'.png'},
   {name:'trajectory',width:1280,height:720,contentId:'b'.repeat(64)+'.png'},
   {name:'portrait',width:720,height:1280,contentId:'c'.repeat(64)+'.png'},
   {name:'legacy-portrait',width:720,height:1280,contentId:'c'.repeat(64)+'.png',noMetadata:true},
   {name:'square',width:960,height:960,contentId:'d'.repeat(64)+'.png'},
  ]){
   flushSync(()=>root.render(null));scenario=value;
   graph={...createCanvasPrimaryWorkflow('thumbnail-'+value.name),nodes:[{
    id:'imported-'+value.name,type:'imported_result',position:{x:0,y:0},
    data:{name:value.name,mediaKind:'image',reference:{snapshotId:'snapshot-'+value.name,outputId:'output-'+value.name}},
   }],edges:[]};
   render();
   const image=await wait(()=>{
    const element=host.querySelector('.workflow-imported-result-preview img');
    return element?.complete&&element.naturalWidth>0?element:null;
   },value.name+' actual image decode');
   await paint();
   const box=image.getBoundingClientRect(),surface=image.closest('.workflow-imported-result-preview').getBoundingClientRect();
   const fits=box.width>0&&box.height>0&&box.left>=surface.left-1&&box.top>=surface.top-1&&
    box.right<=surface.right+1&&box.bottom<=surface.bottom+1&&getComputedStyle(image).objectFit==='contain';
   check(image.naturalWidth===value.width&&image.naturalHeight===value.height,value.name+' original changed');
   check(image.currentSrc.endsWith(value.contentId),value.name+' source identity changed');
   const node=host.querySelector('.workflow-node-imported-result');
   const media=node.querySelector('.workflow-imported-result-media');
   const port=node.querySelector('.react-flow__handle.source').getBoundingClientRect();
   const centered=Math.abs(port.x+port.width/2-surface.right)<1&&
    Math.abs(port.y+port.height/2-(surface.y+surface.height/2))<1;
   const clean=node.querySelector('.workflow-imported-result-caption')===null;
   const historyRetained=!!node.querySelector('.imported-history-trigger[data-imported-active="true"]');
   const ratioFits=Math.abs(surface.width/surface.height-value.width/value.height)<0.01&&
    Math.abs(Math.max(surface.width,surface.height)/canvasZoom-256)<1;
   await auditBridge().input({type:'mouseMove',x:10*setting.zoom,y:10*setting.zoom});
   const idleSample=await waitForHoverShadow(node,media,false,value.name+' idle');
   const idleShadow=idleSample.shadow;
   await auditBridge().input({type:'mouseMove',x:(surface.x+surface.width/2)*setting.zoom,y:(surface.y+surface.height/2)*setting.zoom});
   const hoverSample=await waitForHoverShadow(node,media,true,value.name+' hover');
   const hoverShadow=hoverSample.shadow,hovered=hoverSample.hovered;
   const hoveredSurface=image.closest('.workflow-imported-result-preview').getBoundingClientRect();
   const hoverStable=hoveredSurface.width===surface.width&&hoveredSurface.height===surface.height;
   await auditBridge().capture(value.name+'-'+setting.theme+'-hover-'+String(setting.zoom).replace('.','-')+'-'+String(canvasZoom).replace('.','-'));
   await auditBridge().input({type:'mouseMove',x:10*setting.zoom,y:10*setting.zoom});
   const leaveSample=await waitForHoverShadow(node,media,false,value.name+' leave');
   const hoverFits=hovered&&idleShadow==='none'&&hoverShadow!=='none'&&getComputedStyle(media).boxShadow==='none'&&hoverStable;
   const label=value.name+'-'+setting.theme+'-page-'+String(setting.zoom).replace('.','-')+'-canvas-'+String(canvasZoom).replace('.','-');
   checks.push({label,fits,centered,clean,historyRetained,ratioFits,hoverFits,idleShadow,hoverShadow,leaveShadow:leaveSample.shadow,natural:[image.naturalWidth,image.naturalHeight],
    image:box.toJSON(),surface:surface.toJSON(),port:port.toJSON()});
   if(!fits)failures.push(label+': original image is rendered outside and clipped by the node surface');
   if(!centered)failures.push(label+': output port is not centered on the media right edge');
   if(!clean)failures.push(label+': redundant permanent import description is still visible');
   if(!historyRetained)failures.push(label+': imported history entry was removed');
   if(!ratioFits)failures.push(label+': media window does not use the actual ratio and shared long edge');
   if(!hoverFits)failures.push(label+': native pointer hover does not use a stable, reversible node shadow; '+JSON.stringify({idleSample,hoverSample,leaveSample,hoverStable}));
   await auditBridge().capture(label);
  }
 }
 scenario={name:'legacy-source-switch',width:720,height:1280,contentId:'c'.repeat(64)+'.png',noMetadata:true};
 graph={...graph,nodes:[{...graph.nodes[0],data:{...graph.nodes[0].data,name:scenario.name,
  reference:{snapshotId:'switched-snapshot',outputId:'switched-output'}}}]};render();
 const switched=await wait(()=>{
  const image=host.querySelector('.workflow-imported-result-preview img');
  return image?.complete&&image.currentSrc.endsWith(scenario.contentId)&&image.naturalHeight===scenario.height?image:null;
 },'new source decoded without dimensions');await paint();
 const switchedSurface=switched.closest('.workflow-imported-result-preview').getBoundingClientRect();
 if(Math.abs(switchedSurface.width/switchedSurface.height-720/1280)>=0.01)
  failures.push('previous source dimensions leaked into the new imported media');
 console.info('[imported-thumbnail-regression] '+JSON.stringify({checks,failures}));
 root.unmount();host.remove();
 check(failures.length===0,failures.join('; '));
 return{checks,classification:'Real Electron rendering of imported nodes with fixture Main metadata and actual image files'};
});
`

it('adapts imported media ratios and hover shadows while preserving centered ports and the history badge', async () => {
  const repository = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const temporary = resolve(repository, 'tmp/imported-node-thumbnail-fixtures')
  await mkdir(temporary, { recursive: true })
  const mediaFixtures: Record<string, { filePath: string; mimeType: string }> = {}
  for (const [index, [width, height]] of (
    [
      [1280, 720],
      [1280, 720],
      [720, 1280],
      [960, 960],
    ] as const
  ).entries()) {
    const contentId = `${String.fromCharCode(97 + index).repeat(64)}.png`
    const filePath = resolve(temporary, contentId)
    const image = await sharp(
      Buffer.from(
        `<svg width="${width}" height="${height}"><rect width="100%" height="100%" fill="#dae2e5"/>` +
          `<rect x="${width * 0.3}" y="${height * 0.3}" width="${width * 0.4}" height="${height * 0.4}" fill="#bc5926"/>` +
          '<rect x="0" y="0" width="40" height="40" fill="#246a46"/></svg>',
      ),
    )
      .png()
      .toBuffer()
    await writeFile(filePath, image)
    mediaFixtures[`hoodmagic-image://workbench/${contentId}`] = { filePath, mimeType: 'image/png' }
  }
  const audit = await runElectronRendererAudit<{
    checks: readonly {
      fits: boolean
      centered: boolean
      clean: boolean
      historyRetained: boolean
      ratioFits: boolean
      hoverFits: boolean
    }[]
  }>({
    label: 'imported-node-ratio-hover',
    module,
    mediaFixtures,
    graphics: 'warp',
    width: 1266,
    height: 813,
    timeoutMs: 40_000,
  })
  expect(audit.result.checks).toHaveLength(20)
  expect(
    audit.result.checks.every(
      (value) =>
        value.fits && value.centered && value.clean && value.historyRetained && value.ratioFits && value.hoverFits,
    ),
  ).toBe(true)
}, 50_000)
