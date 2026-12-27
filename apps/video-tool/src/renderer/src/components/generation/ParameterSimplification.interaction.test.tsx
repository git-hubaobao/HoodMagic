import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {WorkflowParameterPanel,WorkflowParameterOptionGroup} from '/src/renderer/src/components/workflow/WorkflowParameterControls.tsx';
import {ImageParameterPicker} from '/src/renderer/src/image/ImageParameterPicker.tsx';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const changes=[];let zoom=1;
const click=async el=>{check(el,'Missing target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:(r.x+r.width/2)*zoom,y:(r.y+r.height/2)*zoom,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const escape=async()=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()};
function App(){const [format,setFormat]=useState('mp3'),[image,setImage]=useState({aspectRatio:'1:1',resolutionTier:'2k',size:'1920x1920'});return h('main',{style:{padding:60,display:'grid',gap:28}},
h(WorkflowParameterPanel,{label:'Audio format',summary:format.toUpperCase(),variant:'audio',directSelect:{value:format,options:[{value:'mp3',label:'MP3'},{value:'wav',label:'WAV'},{value:'flac',label:'FLAC',disabled:true,disabledReason:'Unavailable'}],onSelect:v=>{changes.push(v);setFormat(v)}}},null),
h(WorkflowParameterPanel,{label:'Speech',summary:'MP3 · 1×',variant:'audio',compact:true},h(WorkflowParameterOptionGroup,{label:'Speed',value:'1',options:[{value:'1',label:'1×'},{value:'2',label:'2×'}],onSelect:()=>{}})),
h(ImageParameterPicker,{aspectRatio:image.aspectRatio,resolutionTier:image.resolutionTier,currentSize:image.size,chinese:false,supportedSizes:['1920x1920','2048x1152','3840x2160','2160x2160'],onChange:next=>{changes.push(next);setImage(next)}}));}
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{const results=[];
for(const state of [{theme:'dark',width:1280,height:800,zoom:1},{theme:'light',width:1024,height:768,zoom:1.25},{theme:'light',width:1024,height:768,zoom:1.5}]){
changes.length=0;zoom=state.zoom;await auditBridge().viewport(state);document.documentElement.dataset.theme=state.theme;flushSync(()=>root.render(h(App,{key:state.zoom})));await paint();
const trigger=host.querySelector('.select-menu-button');await click(trigger);const direct=await wait(()=>document.querySelector('.select-menu-popover'),'direct menu');let r=direct.getBoundingClientRect();check(direct.classList.contains('select-menu-popover--compact')&&r.width>=108&&r.width<=162&&direct.scrollWidth<=direct.clientWidth+1&&direct.querySelector('[role=listbox]').scrollWidth<=direct.querySelector('[role=listbox]').clientWidth+1,'Single enum menu is not compact: '+r.width);check(!document.querySelector('.workflow-parameter-panel'),'Single enum nested in a panel');
const flac=direct.querySelector('[data-value=flac]');
check(flac.disabled&&flac.querySelector('small')?.innerText==='Unavailable','Unsupported enum missing explanation');
await click(flac);check(!changes.length&&direct.isConnected,'Disabled choice committed or dismissed');
await auditBridge().capture('single-audio-'+state.theme+'-'+Math.round(state.zoom*100));
await click(direct.querySelector('[data-value=wav]'));
check(!document.querySelector('.select-menu-popover')&&document.activeElement===trigger,'Direct menu must close and return focus');
check(trigger.dataset.value==='wav'&&changes.length===1&&changes[0]==='wav','Single enum did not update once');
await click(trigger);check(document.querySelector('[role=option][aria-selected=true]')?.dataset.value==='wav','Reopened selection lost');await escape();check(document.activeElement===trigger,'Direct menu focus return');
const speech=host.querySelector('button[aria-label^=Speech]');await click(speech);const compact=await wait(()=>document.querySelector('.workflow-parameter-panel'),'compact speech');r=compact.getBoundingClientRect();check(r.width>=200&&r.width<=280,'Small parameter panel width');await escape();
const imageTrigger=host.querySelector('.image-parameter-picker__trigger');await click(imageTrigger);let panel=await wait(()=>document.querySelector('.image-parameter-picker__popover'),'image panel');r=panel.getBoundingClientRect();check(r.width>=320&&r.width<=360.5,'Image parameter width: '+r.width);await click(panel.querySelector('[aria-label="16:9"]'));panel=document.querySelector('.image-parameter-picker__popover');check(!!panel,'Ratio selection closed panel');await click(panel.querySelector('[aria-label="Ultra 4K"]'));check(!!document.querySelector('.image-parameter-picker__popover'),'Resolution closed panel');check(changes.at(-1).size==='3840x2160'&&changes.at(-1).aspectRatio==='16:9','Image schema projection changed');check(panel.querySelector('.image-parameter-picker__options').getBoundingClientRect().right<=panel.getBoundingClientRect().right,'Image grid overflow');await auditBridge().capture('image-parameters-'+state.theme+'-'+Math.round(state.zoom*100));await escape();check(document.activeElement===imageTrigger,'Image focus return');check(document.documentElement.scrollWidth<=innerWidth+1,'Page overflow');results.push(state);
}root.unmount();return {states:results.length,singleEnum:true,multiParameterStaysOpen:true,exactImageSizes:true};});
`
it('uses a single compact enum menu and shared multi-parameter surfaces without changing model values', async () => {
  const { result } = await runElectronRendererAudit({ label:'parameter-simplification', module, width:1280, height:800, graphics:'warp', evidenceDirectory:'visual-unification' })
  expect(result).toEqual({states:3,singleEnum:true,multiParameterStaysOpen:true,exactImageSizes:true})
}, 90000)
