import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';import '/src/renderer/src/canvas.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core';
import {ReactFlowProvider,useReactFlow} from '@xyflow/react';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {CanvasNodePickingLayer} from '/src/renderer/src/features/canvas/components/CanvasNodePickingLayer.tsx';
import {useCanvasReferencePickerActions} from '/src/renderer/src/features/canvas/hooks/useCanvasReferencePickerActions.ts';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
let zoomFactor=1,api,sourceClicks=0,portalClicks=0,activeTarget='video-1';const focusFrames=[];const seed=createPrimaryWorkflow('pick-electron');
seed.nodes=[{...seed.nodes.find(n=>n.id==='video-1'),data:{...seed.nodes.find(n=>n.id==='video-1').data,generationMode:'reference'}},...['a','b'].map(id=>({id,type:'image_asset',position:{x:0,y:0},data:{name:id,assetId:id,namespace:'hoodmagic',status:'Active',assetUrl:'asset://'+id}}))];seed.edges=[];
const flowNodes=seed.nodes.map((n,i)=>({id:n.id,type:'fixture',position:{x:20+i*130,y:100},width:110,height:100,style:{width:110,height:100},data:{}}));
const noop=()=>{};
const types={fixture:({id})=>h('button',{onClick:()=>{sourceClicks++;activeTarget=id},style:{width:110,height:100}},id==='video-1'?'Target composer':h('img',{src:'hoodmagic-image://artifact/ui-image-'+(id==='a'?0:1),style:{width:90,height:75}}))};
function App(){const flow=useReactFlow();const[language,setLanguage]=useState('zh');const languageRef=useRef(language);languageRef.current=language;const historyRef=useRef(createHistory(seed));const[workflow,setWorkflow]=useState(seed);const stageRef=useRef(null);const persistence=useRef({status:'idle',acknowledgedRevision:0});
 const commit=(next,ops)=>{historyRef.current=commitHistory(historyRef.current,next,ops);setWorkflow(next);return true};
 const actions=useCanvasReferencePickerActions({api:{applyCanvasCommand:async envelope=>{const next={...reduceCanvasOperations(historyRef.current.present,envelope.operations).workflow,revision:historyRef.current.present.revision+1};return {ok:true,result:{commandId:envelope.commandId,graphRevision:next.revision,workflow:next,changedNodeIds:[],changedEdgeIds:[],duplicate:false}}}},publishHistory:next=>{historyRef.current=next;setWorkflow(next.present)},synchronizeAuthoritativeWorkflow:()=>true,assetsRef:useRef([]),canvasElementRef:stageRef,closeCanvasMenu:noop,commitDocument:commit,historyRef,languageRef,mutationsDisabled:false,onError:noop,persistenceRef:persistence,workflow});
 api={actions,setLanguage,setZoom:zoom=>flow.setViewport({x:0,y:0,zoom}),getViewport:()=>flow.getViewport(),reset:()=>{historyRef.current=createHistory(seed);setWorkflow(seed)},get history(){return historyRef.current},undo:()=>{historyRef.current=undoHistory(historyRef.current);setWorkflow(historyRef.current.present)},redo:()=>{historyRef.current=redoHistory(historyRef.current);setWorkflow(historyRef.current.present)},switchProject:()=>{const next={...historyRef.current.present,projectId:'new'};historyRef.current=createHistory(next);setWorkflow(next)},removeTarget:()=>{const next={...historyRef.current.present,nodes:historyRef.current.present.nodes.filter(n=>n.id!=='video-1')};historyRef.current=createHistory(next);setWorkflow(next)}};
 return h('main',{style:{height:'100vh',display:'flex',flexDirection:'column'}},h('button',{id:'add',onClick:e=>actions.openContextPickerForNode('video-1','referenceImages','Image',e.currentTarget)},'添加素材'),h('div',{className:'canvas-workbench',style:{flex:1,position:'relative',minHeight:0,gridTemplateRows:'0px minmax(0,1fr)',gridTemplateColumns:'1fr'}},h(CanvasFlowStage,{stageRef,spacePanActive:false,stageAriaLabel:'画板',stageOnKeyDown:noop,nodes:flowNodes,edges:[],nodeTypes:types,nodesDraggable:!actions.referencePickerIntent,nodesConnectable:false,elementsSelectable:false,defaultViewport:{x:0,y:0,zoom:1}},h(CanvasNodePickingLayer,{actions,stageRef,workflow}))),actions.referencePickerIntent?createPortal(h('button',{id:'pick-portal',style:{position:'fixed',left:12,top:'50%',zIndex:60},onClick:()=>portalClicks++},'Portal action'),document.body):null);}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(ReactFlowProvider,null,h(App)));
const pointer=async(el,dx=0)=>{const r=el.getBoundingClientRect(),p={x:(r.x+r.width/2)*zoomFactor,y:(r.y+r.height/2)*zoomFactor};await auditBridge().input({type:'mouseMove',...p});await auditBridge().input({type:'mouseDown',...p,button:'left'});if(dx)await auditBridge().input({type:'mouseMove',x:p.x+dx,y:p.y});await auditBridge().input({type:'mouseUp',x:p.x+dx,y:p.y,button:'left'});await paint()};
const stage=()=>document.querySelector('.canvas-stage');
const focusStyle=()=>getComputedStyle(stage().querySelector(':scope > .react-flow'),'::after');
const inactiveFocus=()=>{check(!stage().dataset.nodePicking&&['none','normal'].includes(focusStyle().content),'Picking focus remained after mode cleanup')};
const activeFocus=()=>{
 check(stage().dataset.nodePicking==='true','Focus must follow the real stage picking dataset');
 const focus=focusStyle(),bounds=stage().getBoundingClientRect();
 check(focus.content==='""'&&focus.position==='absolute','Missing stage-owned picking focus');
 check(focus.pointerEvents==='none'&&focus.transform==='none','Focus intercepts input or inherits the flow viewport transform');
 check(['top','right','bottom','left'].every(side=>focus[side]==='0px')&&Math.abs(parseFloat(focus.width)-bounds.width)<1&&Math.abs(parseFloat(focus.height)-bounds.height)<1,'Focus is not fixed to the visible stage edges');
 check(parseFloat(focus.borderTopWidth)>0&&focus.backgroundImage.includes('linear-gradient'),'Picking focus needs a border and an inward fade');
 const probe=document.createElement('span');probe.style.color='var(--brand-solid)';stage().append(probe);const brand=getComputedStyle(probe).color;probe.remove();
 check(focus.borderTopColor===brand,'Picking border bypasses the semantic brand color');
 check(Number(focus.zIndex)<Number(getComputedStyle(document.querySelector('.canvas-node-picking')).zIndex),'Focus covers the existing status bar');
 return {bounds:bounds.toJSON(),border:focus.borderTopWidth,backgroundSize:focus.backgroundSize,brand};
};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('[data-id="a"] button'),'real flow nodes');inactiveFocus();await clickAudit(document.querySelector('#add'));
 await wait(()=>document.querySelector('[data-canvas-node-picking]'),'green selection mode');
 activeFocus();await pointer(document.querySelector('#pick-portal'));check(portalClicks===1&&document.activeElement===document.querySelector('#pick-portal'),'Picking focus blocked the body portal');
 check(!document.querySelector('.canvas-reference-picker'),'No old library picker');
 const source=document.querySelector('[data-id="a"] button');await pointer(source,12);check(api.history.present.edges.length===0,'Drag must not select');
 check(source.getBoundingClientRect().height>50,'Node must have visible size '+JSON.stringify(source.getBoundingClientRect()));await pointer(source);check(!api.actions.nodePickError,'Pick error: '+api.actions.nodePickError);await wait(()=>api.history.present.edges.length===1,'first edge');
 check(sourceClicks===0&&activeTarget==='video-1','Source click must not activate or play');check(api.history.present.nodes.length===3,'Picking cannot add nodes');check(api.history.present.edges[0].binding.assetId==='a','Fixed exact asset');
 await pointer(source);check(api.history.present.edges.length===1,'Duplicate click idempotent');
 const stage=document.querySelector('.canvas-stage');stage.focus();for(const keyCode of ['Right','Right','Enter']){await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});}await wait(()=>api.history.present.edges.length===2,'keyboard second source');
 await auditBridge().capture('green-canvas-picking');stage.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait(()=>!document.querySelector('[data-canvas-node-picking]'),'escape cleanup');inactiveFocus();check(api.history.present.edges.length===2,'Exit retains selected edges');
 api.undo();await paint();check(api.history.present.edges.length===1,'Undo each pick');api.redo();await paint();check(api.history.present.edges.length===2,'Redo without importing');
 await clickAudit(document.querySelector('#add'));api.switchProject();await wait(()=>!document.querySelector('[data-canvas-node-picking]'),'Project invalidates session');inactiveFocus();
 api.reset();await paint();await clickAudit(document.querySelector('#add'));api.removeTarget();await wait(()=>!document.querySelector('[data-canvas-node-picking]'),'Target deletion invalidates session');inactiveFocus();
 let scenarios=0;
 for(const theme of ['dark','light'])for(const language of ['zh','en'])for(const [width,height,zoom] of [[980,640,1.25],[1264,781,1.5]]) {
  document.documentElement.dataset.theme=theme;api.setLanguage(language);zoomFactor=zoom;await auditBridge().viewport({width,height,zoom});
  for(const canvasZoom of [.5,1,1.5]) {api.reset();await paint();await api.setZoom(canvasZoom);await paint();await clickAudit(document.querySelector('#add'));await paint();
   const pinned=activeFocus(),bar=document.querySelector('.canvas-node-picking'),r=bar.getBoundingClientRect();check(r.left>=0&&r.right<=innerWidth&&r.top>=0,'selection bar escapes viewport');check(bar.textContent.includes(language==='zh'?'从画板选择':'Choose from canvas'),'selection language');
   const source=document.querySelector('[data-id="a"] button');await pointer(source,12);check(api.history.present.edges.length===0,'scaled drag selected');
   const sr=source.getBoundingClientRect(),sp={x:(sr.x+sr.width/2)*zoomFactor,y:(sr.y+sr.height/2)*zoomFactor};await auditBridge().input({type:'mouseDown',...sp,button:'left'});source.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true}));await auditBridge().input({type:'mouseUp',...sp,button:'left'});await paint();check(api.history.present.edges.length===0,'cancelled pointer selected');
   await pointer(source);await wait(()=>api.history.present.edges.length===1,'scaled exact click');
   const before=api.getViewport();const pane=document.querySelector('.react-flow__pane'),pr=pane.getBoundingClientRect(),point={x:(pr.left+30)*zoomFactor,y:(pr.bottom-55)*zoomFactor};
   await auditBridge().input({type:'mouseDown',...point,button:'left'});await auditBridge().input({type:'mouseMove',x:point.x+20,y:point.y,modifiers:['leftButtonDown']});await auditBridge().input({type:'mouseUp',x:point.x+20,y:point.y,button:'left'});await paint();check(api.getViewport().x!==before.x,'pan unavailable in pick mode');const wz=api.getViewport().zoom;await auditBridge().input({type:'mouseWheel',...point,deltaY:100,modifiers:['control']});await wait(()=>api.getViewport().zoom!==wz,'native ctrl wheel zoom while picking');const ordinaryZoom=api.getViewport().zoom;await auditBridge().input({type:'mouseWheel',...point,deltaY:-80});await wait(()=>api.getViewport().zoom!==ordinaryZoom,'native wheel zoom while picking');const z=api.getViewport().zoom;await pointer(document.querySelector('.react-flow__controls-zoomin'));await wait(()=>api.getViewport().zoom!==z,'zoom control in picking');
   const afterNavigation=activeFocus();check(JSON.stringify(pinned)===JSON.stringify(afterNavigation),'Pan or zoom moved/scaled the picking focus');
   const stage=document.querySelector('.canvas-stage');stage.focus();await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await wait(()=>!document.querySelector('[data-canvas-node-picking]'),'native escape');inactiveFocus();check(document.activeElement===document.querySelector('#add'),'exit focus not restored');scenarios++;
  }await clickAudit(document.querySelector('#add'));const focus=activeFocus(),active='picking-'+theme+'-'+language+'-'+Math.round(zoom*100),bar=document.querySelector('.canvas-node-picking__bar').getBoundingClientRect().toJSON();await auditBridge().capture(active);
  stage.dataset.nodePicking='false';await paint();check(['none','normal'].includes(focusStyle().content)&&document.querySelector('[data-canvas-node-picking]'),'Focus did not follow the stage dataset independently of the status bar');const unfocused=active+'-no-focus';await auditBridge().capture(unfocused);stage.dataset.nodePicking='true';await paint();activeFocus();
  api.actions.closeReferencePicker();await paint();inactiveFocus();const inactive=active+'-inactive';await auditBridge().capture(inactive);focusFrames.push({active,inactive,unfocused,stage:focus.bounds,bar,width:innerWidth,height:innerHeight,brand:focus.brand});
 }
 check(sourceClicks===0,'scaled input activated source content');return {nodes:3,edges:2,sourceClicks,scenarios,portalClicks,focusFrames};
});`
type FocusFrame = {
  active: string
  inactive: string
  unfocused: string
  stage: { x: number; y: number; width: number; height: number }
  bar: { x: number; y: number; width: number; height: number }
  width: number
  height: number
  brand: string
}

it('keeps picking focus at the stage edges across themes and zoom without intercepting pointer, keyboard or portals', async () => {
  const result = await runElectronRendererAudit<{
    nodes: number
    edges: number
    sourceClicks: number
    scenarios: number
    portalClicks: number
    focusFrames: FocusFrame[]
  }>({
    label: 'canvas-picking-edge-focus',
    module,
    width: 980,
    height: 640,
    zoom: 1,
    graphics: 'warp',
    timeoutMs: 60_000,
  })
  expect(result.result).toMatchObject({ nodes: 3, edges: 2, sourceClicks: 0, scenarios: 24, portalClicks: 1 })
  expect(result.result.focusFrames).toHaveLength(8)
  const projectRoot = fileURLToPath(new URL('../../../../../../../../', import.meta.url))
  for (const frame of result.result.focusFrames) {
    const readCapture = (name: string) =>
      sharp(resolve(projectRoot, result.directory, `${name}.png`))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
    const [active, inactive, unfocused] = await Promise.all([
      readCapture(frame.active),
      readCapture(frame.inactive),
      readCapture(frame.unfocused),
    ])
    expect(active.info.width).toBe(inactive.info.width)
    expect(active.info.height).toBe(inactive.info.height)
    const scaleX = active.info.width / frame.width
    const scaleY = active.info.height / frame.height
    const pixel = (image: typeof active, x: number, y: number) => {
      const offset = (Math.floor(y * scaleY) * image.info.width + Math.floor(x * scaleX)) * image.info.channels
      return [image.data.readUInt8(offset), image.data.readUInt8(offset + 1), image.data.readUInt8(offset + 2)] as const
    }
    const pixelDifference = (left: readonly [number, number, number], right: readonly [number, number, number]) =>
      Math.max(Math.abs(left[0] - right[0]), Math.abs(left[1] - right[1]), Math.abs(left[2] - right[2]))
    const delta = (x: number, y: number) => pixelDifference(pixel(active, x, y), pixel(inactive, x, y))
    const { x, y, width, height } = frame.stage
    const sampleY = y + height * 0.8
    const near = delta(x + 8, sampleY)
    const middle = delta(x + 24, sampleY)
    const inner = delta(x + 80, sampleY)
    expect(near, `${frame.active}: edge tint`).toBeGreaterThan(10)
    expect(near, `${frame.active}: inward fade`).toBeGreaterThan(middle + 4)
    expect(middle, `${frame.active}: fade reaches the unchanged interior`).toBeGreaterThan(inner + 3)
    expect(inner, `${frame.active}: interior stays unchanged`).toBeLessThanOrEqual(1)
    expect(delta(x + width / 2, sampleY), `${frame.active}: canvas center stays unchanged`).toBeLessThanOrEqual(1)
    const brandChannels = (frame.brand.match(/\d+/g) ?? []).map(Number)
    expect(brandChannels).toHaveLength(3)
    const brand = brandChannels as [number, number, number]
    const borderPoints: readonly (readonly [number, number])[] = [
      [x + 1, sampleY],
      [x + width - 1, sampleY],
      [x + width * 0.8, y + 1],
      [x + width * 0.8, y + height - 1],
    ]
    for (const [borderX, borderY] of borderPoints) {
      expect(
        pixelDifference(pixel(active, borderX, borderY), brand),
        `${frame.active}: semantic brand border`,
      ).toBeLessThanOrEqual(2)
    }
    for (let barX = frame.bar.x + 16; barX < frame.bar.x + frame.bar.width - 16; barX++) {
      const barY = frame.bar.y + frame.bar.height / 2
      expect(
        pixelDifference(pixel(active, barX, barY), pixel(unfocused, barX, barY)),
        `${frame.active}: status bar remains above the focus effect`,
      ).toBeLessThanOrEqual(1)
    }
  }
}, 75_000)
