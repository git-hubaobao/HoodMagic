import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ChatFrameSlots} from '/src/renderer/src/views/generation/ChatFrameSlots.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,assertWithinViewport as within,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let api;const opened=[],removed=[],uploaded=[],targets=[];
const image=(id,role,url)=>({id,name:'Image '+id,type:'Image',role,previewUrl:url});
function App(){
 const [mode,setMode]=useState('first_last_frame'),[media,setMedia]=useState([]),[language,setLanguage]=useState('en');
 const controller={language,workspaceItemId:'chat-frames',videoGenerationMode:mode,selectedMedia:media,openFrameSlot:role=>opened.push(role),
  selectFrameTarget:role=>targets.push(role),uploadFilesToAssetLibrary:files=>uploaded.push({role:targets.at(-1),names:files.map(file=>file.name)}),
  removeMedia:id=>{removed.push(id);setMedia(value=>value.filter(item=>item.id!==id))},
  swapVideoFrames:()=>setMedia(value=>value.map(item=>({...item,role:item.role==='first_frame'?'last_frame':'first_frame'})))};
 api={setMode,setMedia,setLanguage,get media(){return media}};
 return h('main',{style:{width:'min(620px,calc(100vw - 48px))',margin:'24px auto',padding:'12px',background:'var(--surface-1)',color:'var(--text-primary)'}},h(ChatFrameSlots,{controller}));
}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const slot=role=>document.querySelector('[data-frame-role='+role+']'),select=role=>slot(role).querySelector('.chat-frame-slot__select');
const pointer=async element=>{check(element&&!element.disabled,'Pointer target unavailable');const box=element.getBoundingClientRect(),p={x:box.x+box.width/2,y:box.y+box.height/2};
 check(element.contains(document.elementFromPoint(p.x,p.y)),'Pointer target obscured');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,...p,button:'left'});await paint()};
const box=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
const geometry=()=>{
 const frames=[...document.querySelectorAll('[data-frame-role]')].map(element=>{
  const size=box(element),preview=box(element.querySelector('.chat-frame-slot__preview')),label=box(element.querySelector('.chat-frame-slot__label'));
  check(size.width===64&&size.height===72&&preview.width===64&&preview.height===50&&label.height===18,'Chat frame must use 64x72, 64x50 preview and 18px role');
  check(Math.abs(label.y-(preview.y+preview.height)-4)<1,'Preview to role gap must be 4 CSS px');return {role:element.dataset.frameRole,size,preview,label};
 });const swap=document.querySelector('.chat-frame-slots__swap');
 if(swap){const s=box(swap);check(s.width===32&&s.height===32&&s.x>=frames[0].size.x+frames[0].size.width&&s.x+s.width<=frames[1].size.x,'Swap must be a 32px inline icon')}
 within(document.querySelector('.chat-frame-slots'),'Chat frame rail');return {frames,rail:box(document.querySelector('.chat-frame-slots')),viewport:[innerWidth,innerHeight]};
};
runRendererAudit(async()=>{
 await wait(()=>slot('first_frame'),'Chat frames');
 const empty=geometry();check(document.querySelector('.chat-frame-slots__swap').disabled,'Swap must wait for both frames');
 await pointer(select('last_frame'));check(opened[0]==='last_frame','Click must preserve tail target');
 api.setMedia([image('A','first_frame','hoodmagic-image://artifact/ui-image-0')]);await paint();const single=geometry();
 check(single.rail.height===empty.rail.height,'Selecting one image must not grow the rail');
 api.setMedia([image('A','first_frame','hoodmagic-image://artifact/ui-image-0'),image('B','last_frame','hoodmagic-image://artifact/ui-image-1')]);await paint();
 await wait(()=>[...document.querySelectorAll('.chat-frame-slot img')].every(img=>img.naturalWidth>0),'Chat real thumbnails');const double=geometry();
 check(double.rail.height===empty.rail.height,'Selecting both images must not grow the rail');
 check(select('first_frame').textContent.trim()==='First frame'&&select('last_frame').textContent.trim()==='Last frame','Normal controls must only carry their role labels');
 await pointer(document.querySelector('.chat-frame-slots__swap'));check(api.media.find(item=>item.role==='first_frame').id==='B'&&api.media.find(item=>item.role==='last_frame').id==='A','Swap must preserve exact reference identities');
 const count=opened.length,remove=slot('first_frame').querySelector('.chat-frame-slot__remove'),r=box(remove),s=box(slot('first_frame'));
 check(r.width===32&&r.height===32&&r.x+r.width===s.x+s.width&&r.y===s.y,'Delete must cover the top-right inside the slot');
 await pointer(remove);check(removed[0]==='B'&&opened.length===count,'Delete must remove the clicked reference without opening the picker');
 check(document.activeElement===select('first_frame'),'Delete must return focus to the same slot');
 const file=new File(['fixture'],'frame.png',{type:'image/png'}),pasteTransfer=new DataTransfer();pasteTransfer.items.add(file);
 select('last_frame').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:pasteTransfer}));
 const dropTransfer=new DataTransfer();dropTransfer.items.add(file);
 select('first_frame').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dropTransfer}));await paint();
 check(uploaded.length===2&&uploaded[0].role==='last_frame'&&uploaded[1].role==='first_frame','Paste/drop must capture the exact role, not array order');
 api.setMode('first_frame');await paint();check(document.querySelectorAll('[data-frame-role]').length===1&&slot('first_frame'),'First-only mode must retain one slot');geometry();
 api.setMode('last_frame');await paint();check(document.querySelectorAll('[data-frame-role]').length===1&&slot('last_frame'),'Last-only mode must retain one slot');geometry();
 api.setMode('first_last_frame');api.setMedia([image('A','first_frame','hoodmagic-image://artifact/ui-image-0'),image('B','last_frame','hoodmagic-image://artifact/ui-image-1')]);await paint();
 const evidence=[];
 for(const [theme,language,width,height,zoom] of [['dark','en',1264,781,1],['light','zh',1440,900,1],['dark','zh',1264,781,1.25],['light','en',1264,781,1.5]]){
  document.documentElement.dataset.theme=theme;api.setLanguage(language);await auditBridge().viewport({width,height,zoom});await paint();
  evidence.push({theme,language,zoom,...geometry(),screenshot:await auditBridge().capture('chat-'+theme+'-'+language+'-'+Math.round(zoom*100))});
 }
 return {sameSize:true,inlineSwap:true,overlayDelete:true,exactRemove:true,deleteFocus:true,pasteDropTargets:true,singleModes:true,empty,single,double,evidence,opened,removed,uploaded};
});
`

it('keeps real Chat frame slots compact with exact swap, overlay removal, focus and paste/drop role routing', async () => {
  const audit = await runElectronRendererAudit<{
    sameSize: boolean
    inlineSwap: boolean
    overlayDelete: boolean
    exactRemove: boolean
    deleteFocus: boolean
    pasteDropTargets: boolean
    singleModes: boolean
    evidence: readonly unknown[]
  }>({ label: 'frames-chat-compact-slots', module, width: 1264, height: 781, timeoutMs: 60_000 })
  expect(audit.result).toMatchObject({
    sameSize: true,
    inlineSwap: true,
    overlayDelete: true,
    exactRemove: true,
    deleteFocus: true,
    pasteDropTargets: true,
    singleModes: true,
  })
  expect(audit.result.evidence).toHaveLength(4)
}, 70_000)
