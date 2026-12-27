import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,useNodesState,useEdgesState,addEdge,NodeResizer} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {UnifiedNodeHandles} from '/src/renderer/src/components/workflow/WorkflowNodeMediaPresentation.tsx';
import {CanvasContextMenu} from '/src/renderer/src/components/workflow/CanvasContextMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='position:fixed;inset:0';document.body.append(host);
let closeCount=0;
function App(){const [state,setState]=useState(null);return h('div',{tabIndex:0,className:'canvas-stage',style:{position:'absolute',inset:0},onContextMenu:event=>{event.preventDefault();setState({target:{kind:'pane'},clientPoint:{x:event.clientX,y:event.clientY},flowPoint:{x:0,y:0}})}},state?h(CanvasContextMenu,{language:'en',mutationsDisabled:false,state,stageElement:host,onCommand:()=>{},onClose:()=>{closeCount++;setState(null);host.querySelector('.canvas-stage').focus()}}):null)}
createRoot(host).render(h(App));
let flowApi, graph, liveNodes=[], connectionCount=0, heldButton;
const diagnostics={requested:[],delivered:[],geometry:[],connections:[]};
const remember=(key,value,limit=120)=>{diagnostics[key].push(value);if(diagnostics[key].length>limit)diagnostics[key].shift()};
const identify=el=>el?{tag:el.tagName,classes:el.getAttribute("class"),nodeId:el.closest(".react-flow__node")?.getAttribute("data-id")}:null;
for(const type of ["pointerdown","pointermove","pointerup","mousedown","mousemove","mouseup"])document.addEventListener(type,event=>remember("delivered",{type,trusted:event.isTrusted,x:event.clientX,y:event.clientY,button:event.button,buttons:event.buttons,target:identify(event.target),viewport:flowApi?.getViewport()}),{capture:true,passive:true});
const Node=({id,selected})=>h('article',{className:'workflow-node workflow-node-unified', 'data-selected':String(selected),style:{width:220,height:130}},h('header',{className:'workflow-node-title'},'Media '+id),h('div',{className:'workflow-generator-preview'},h('img',{alt:'Untinted image',src:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="220" height="130"><rect width="220" height="130" fill="%23567399"/></svg>'})),h(UnifiedNodeHandles,{nodeId:id,inputLabel:'input',outputLabel:'output'}),h('button',{className:'workflow-node-keyboard-activation', 'data-focus-surface':'content','aria-label':'Activate node '+id}),h(NodeResizer,{isVisible:selected,minWidth:100,minHeight:80}));
const nodeTypes={media:Node};
function Graph(){const [nodes,setNodes,onNodesChange]=useNodesState([{id:'a',type:'media',position:{x:100,y:160},data:{}},{id:'b',type:'media',position:{x:550,y:160},data:{}}]);const [edges,setEdges,onEdgesChange]=useEdgesState([]);liveNodes=nodes;return h(ReactFlow,{nodeTypes,nodes,edges,onNodesChange,onEdgesChange,onInit:api=>flowApi=api,onConnect:edge=>{connectionCount++;remember("connections",{edge,connectionCount,viewport:flowApi.getViewport()});setEdges(edges=>addEdge(edge,edges))},selectionOnDrag:true,selectionMode:'partial',panOnDrag:false,defaultViewport:{x:0,y:0,zoom:1}})}
const pointer=async(type,x,y,button='left')=>{
 if(type==='mouseDown')heldButton=button;
 const input={type,x,y,...(type==='mouseMove'?(heldButton?{button:heldButton}:{}):{button}),...(type==='mouseMove'&&heldButton==='left'?{modifiers:['leftButtonDown']}:{})};
 remember('requested',{input,heldButton:heldButton??null,target:identify(document.elementFromPoint(Math.round(x),Math.round(y))),viewport:flowApi?.getViewport()});
 await auditBridge().input(input);if(type==='mouseUp')heldButton=undefined;await paint();
};
const drag=async(from,to)=>{await pointer('mouseMove',...from);await pointer('mouseDown',...from);for(let i=1;i<=8;i++)await pointer('mouseMove',from[0]+(to[0]-from[0])*i/8,from[1]+(to[1]-from[1])*i/8);await pointer('mouseUp',...to)};
const center=el=>{check(el,'Expected actual native handle/node');const b=el.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]};
const rect=el=>{if(!el)return null;const b=el.getBoundingClientRect();return Object.fromEntries(['x','y','width','height'].map(key=>[key,Math.round(b[key]*1000)/1000]))};
const handles=()=>({source:graph?.querySelector('[data-id="a"] .source'),target:graph?.querySelector('[data-id="b"] .target')});
const geometry=label=>{const ports=handles(),root=graph?.querySelector('.react-flow');return {label,viewport:flowApi?.getViewport(),graph:rect(graph),root:rect(root),source:rect(ports.source),target:rect(ports.target),scroll:{graph:[graph?.scrollLeft,graph?.scrollTop],root:[root?.scrollLeft,root?.scrollTop]},nodes:liveNodes.map(node=>({id:node.id,position:node.position,measured:node.measured})),sourceHit:ports.source?identify(document.elementFromPoint(...center(ports.source))):null,targetHit:ports.target?identify(document.elementFromPoint(...center(ports.target))):null}};
const stableGeometry=async label=>{let previous='',consecutive=0;const stable=await wait(()=>{
 const value=geometry(label),ports=handles();remember('geometry',value,24);
 const measured=['a','b'].every(id=>{const node=flowApi?.getInternalNode(id),bounds=node?.internals.handleBounds;return node?.measured?.width>0&&node?.measured?.height>0&&bounds?.source?.length===1&&bounds?.target?.length===1});
 if(!measured||!ports.source||!ports.target||![value.graph,value.root,value.source,value.target].every(box=>box&&box.width>0&&box.height>0)){previous='';consecutive=0;return false}
 const fingerprint=JSON.stringify({viewport:value.viewport,graph:value.graph,root:value.root,source:value.source,target:value.target,scroll:value.scroll,nodes:value.nodes});
 consecutive=fingerprint===previous?consecutive+1:1;previous=fingerprint;
 return consecutive>=3&&value;
 },label+' viewport/measurements/handles continuously stable');return stable};
const connectActualHandles=async()=>{
 await stableGeometry('before native connection');const {source,target}=handles();let point=center(source);
 await pointer('mouseMove',...point);await stableGeometry('source hover before native down');point=center(source);
 check(document.elementFromPoint(...point)===source,'Actual native source center must hit source handle');
 await pointer('mouseDown',...point);
 for(let step=1;step<=12;step++){const destination=center(target),remaining=13-step;point=[point[0]+(destination[0]-point[0])/remaining,point[1]+(destination[1]-point[1])/remaining];await pointer('mouseMove',...point)}
 await stableGeometry('held native connection before final target correction');
 // Re-measure after all actual paints; never release at the old target center.
 for(let correction=0;correction<3;correction++){point=center(target);await pointer('mouseMove',...point);const next=center(target);if(Math.abs(next[0]-point[0])<0.5&&Math.abs(next[1]-point[1])<0.5)break}
 await stableGeometry('native connection exact release geometry');point=center(target);
 const hit=document.elementFromPoint(...point);remember('geometry',{...geometry('release target'),releasePoint:point,releaseHit:identify(hit)},24);
 check(hit===target,'Actual release coordinate must hit current target handle');
 await pointer('mouseUp',...point);
 await wait(()=>connectionCount===1,'one actual native onConnect callback; count='+connectionCount);
 check(connectionCount===1,'Exactly one native connection callback');
 await wait(()=>graph.querySelector('.react-flow__edge-path'),'actual edge DOM after one native connection');
 check(diagnostics.delivered.some(event=>event.type==='mousemove'&&(event.buttons&1)===1),'Native DOM delivered a held left-button move');
};

runRendererAudit(async()=>{try{await paint();const records=[];for(const theme of ['dark','light'])for(const zoom of [1,1.25,1.5]){await auditBridge().viewport({width:1266,height:813,zoom});document.documentElement.dataset.theme=theme;for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:430,y:250,button:'right'});const menu=await wait(()=>host.querySelector('[role=menu]'),'context');await auditBridge().input({type:'keyDown',keyCode:'Down'});await paint();await new Promise(r=>setTimeout(r,180));const style=getComputedStyle(menu),focus=getComputedStyle(document.activeElement);const stage=host.querySelector('.canvas-stage');const stageBackground=getComputedStyle(stage).backgroundColor;records.push({theme,zoom,border:style.borderTopWidth,outline:focus.outlineWidth,shadow:focus.boxShadow,background:focus.backgroundColor});await auditBridge().capture(theme+'-context-menu-'+Math.round(zoom*100));await auditBridge().input({type:'keyDown',keyCode:'Down'});await auditBridge().input({type:'keyDown',keyCode:'Escape'});await paint();check(!host.querySelector('[role=menu]'),'Escape must close menu');check(document.activeElement.classList.contains('canvas-stage'),'Focus returns to stage');check(getComputedStyle(stage).backgroundColor===stageBackground,'Stage background stays stable after menu focus return')}await auditBridge().viewport({width:1266,height:813,zoom:1});graph=document.createElement('div');graph.className='canvas-stage';graph.style.cssText='position:absolute;inset:0';host.replaceChildren(graph);createRoot(graph).render(h(Graph));await wait(()=>flowApi&&graph.querySelectorAll('.workflow-handle').length===4,'graph');await stableGeometry('initial native graph');
 await pointer('mouseDown',200,210);await pointer('mouseUp',200,210);check(liveNodes.find(n=>n.id==='a').selected,'Single selection');const selected=graph.querySelector('[data-selected="true"]');check(getComputedStyle(selected).boxShadow==='none','Selected node has no hard ring');check(getComputedStyle(selected.querySelector('.workflow-node-title')).backgroundColor==='rgba(0, 0, 0, 0)','Selected node title stays transparent, without a green strip');check(getComputedStyle(selected.querySelector('img')).filter==='none','Media pixels remain untinted');const nodeBackground=getComputedStyle(selected).backgroundColor;const preview=selected.querySelector('.workflow-generator-preview');const previewBackground=getComputedStyle(preview).backgroundColor;const activator=selected.querySelector('.workflow-node-keyboard-activation');activator.focus({preventScroll:true});await paint();await stableGeometry('native graph after keyboard focus');check(getComputedStyle(activator).backgroundColor==='rgba(0, 0, 0, 0)','Full node activator stays transparent');check(getComputedStyle(selected).backgroundColor===nodeBackground&&getComputedStyle(preview).backgroundColor===previewBackground,'Node and media backgrounds remain stable on keyboard activation focus');const port=selected.querySelector('.workflow-handle');const neutralPort=getComputedStyle(port).backgroundColor;port.classList.add('valid');await paint();check(getComputedStyle(port).backgroundColor!==neutralPort,'Only an effective connection target uses accent');port.classList.remove('valid');activator.blur();
 await connectActualHandles();check(connectionCount===1&&graph.querySelector('.react-flow__edge-path'),'Connection preserved');
 await stableGeometry('before native node drag');const dragStart=center(selected);await drag(dragStart,[dragStart[0]+50,dragStart[1]+50]);await wait(()=>liveNodes.find(n=>n.id==='a').position.x>100,'Node drag');
 await pointer('mouseMove',30,80);await pointer('mouseDown',30,80);for(let i=1;i<=8;i++)await pointer('mouseMove',30+850*i/8,80+340*i/8);await paint();const selection=graph.querySelector('.react-flow__selection');check(selection&&getComputedStyle(selection).borderTopWidth==='0px','Drag selection is a borderless fill');await auditBridge().capture('canvas-drag-selection');await pointer('mouseUp',880,420);await wait(()=>liveNodes.filter(n=>n.selected).length===2,'Multi selection '+JSON.stringify(liveNodes.map(n=>({id:n.id,pos:n.position,selected:n.selected,measured:n.measured,dragging:n.dragging}))));
 for(const zoom of [0.5,1,2]){await flowApi.setViewport({x:30,y:30,zoom});await paint();check(graph.querySelector('.react-flow__edge-path'),'Edge survives zoom');check(getComputedStyle(graph.querySelector('.workflow-handle')).borderTopWidth==='0px','Solid port');await auditBridge().capture('canvas-zoom-'+Math.round(zoom*100))}
 return {records,closeCount,connectionCount,multiSelected:liveNodes.filter(n=>n.selected).length,diagnostics}}catch(error){throw new Error(String(error?.stack??error)+'\\nNative Canvas diagnostics: '+JSON.stringify({heldButton:heldButton??null,requested:diagnostics.requested.slice(-35),delivered:diagnostics.delivered.slice(-50),geometry:diagnostics.geometry.slice(-10),connections:diagnostics.connections}))}});
`
describe('Canvas borderless context and keyboard',()=>{it('opens the actual context menu using right pointer and preserves focus return in both themes',async()=>{const {result}=await runElectronRendererAudit<{closeCount:number}>({label:process.env.HOODMAGIC_BORDERLESS_BEFORE?'canvas-before':'canvas-after',module,graphics:'warp',evidenceDirectory:'borderless',width:1266,height:813});expect(result.closeCount).toBe(6);if(!process.env.HOODMAGIC_BORDERLESS_BEFORE) for(const record of (result as unknown as {records:{zoom:number;border:string;outline:string;shadow:string}[]}).records){expect(parseFloat(record.border)*record.zoom).toBeCloseTo(Math.floor(record.zoom));expect(parseFloat(record.outline)*record.zoom).toBeCloseTo(Math.floor(2*record.zoom));expect(record.shadow).toBe('none')}},60000)})
