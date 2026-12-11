import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps bottom library candidates under the first click when hover, focus and explicit preview change', async () => {
  const { result } = await runElectronRendererAudit<{
    passed: boolean
    scenarios: string[]
    selections: { host: string; placementId: string }[]
    previews: { entryId: string; placementId: string }[]
  }>({
    label: 'library-bottom-candidate-geometry',
    evidenceDirectory: 'storyboard-cell-isolation-2026-10-19',
    graphics: 'warp-offscreen',
    width: 1000,
    height: 640,
    timeoutMs: 65000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CanvasAssetDrawer} from '/src/renderer/src/features/canvas/components/CanvasAssetDrawer.tsx';
import {StoryboardReferencePicker} from '/src/renderer/src/features/storyboard/StoryboardReferencePicker.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const now='2026-10-19T00:00:00Z',image='hoodmagic-image://artifact/ui-image-0',noop=()=>{};
const catalog=Array.from({length:30},(_,index)=>({entry:{id:'entry-'+index,title:(index>=27?'云端':'本地')+'原件 '+index+' 中文长文件名称_LONG_NAME_'.repeat(5),contentKind:'image',source:{kind:'legacy_asset',assetId:'legacy-'+index},revision:7,availability:index>=27?'remote':'available',createdAt:now,updatedAt:now,mimeType:'image/png',thumbnailUrl:image},placement:{id:'placement-'+index,entryId:'entry-'+index,revision:3,scope:index>=27?{kind:'cloud',connectionId:'registered-cloud'}:{kind:'local'},folderId:null}}));
const previews=[],selections=[],scenarios=[],geometry=[];let controls,currentHost='';
const cell={cellId:'cell',bookId:'geometry-book',rowId:'row',columnId:'image',value:{kind:'image',slots:[]},valueRevision:1,draftRevision:1,revision:1,draft:{prompt:'Keep input',parameters:{},contextSelections:[],mediaSelections:[]}};
const controller={clientId:'geometry-picker',state:{document:{columns:[{columnId:'image',kind:'image'}],cells:[cell]}},load:async()=>{},flush:async()=>{}};
const api={getWorkbenchLibraryStatus:async()=>({connections:[{id:'registered-cloud'}]}),listWorkbenchLibrary:async query=>({items:catalog.filter(item=>item.placement.scope.kind===query.scope.kind)}),previewWorkbenchLibrary:async(entryId,placementId)=>{previews.push({entryId,placementId});return{kind:'image',mediaUrl:image}},attachStoryboardDraftLibrarySelection:async request=>{check(request.entryId==='entry-29'&&request.placementId==='placement-29'&&request.expectedEntryRevision===7&&request.expectedPlacementRevision===3,'Storyboard captures the first selected cloud placement and both revisions');selections.push({host:currentHost,placementId:request.placementId});return{commandId:request.commandId}}};window.videoTool=api;
const labels={assets:'素材库',activeAssets:'本地与云端原件',closeAssets:'关闭素材库',searchAssetsLabel:'搜索素材',searchAssets:'搜索素材',refreshAssets:'刷新素材',assetFilterAll:'全部',dragAsset:'添加或拖入画板'};
function Surface(){const[mode,setMode]=useState('empty'),[instance,setInstance]=useState(0);controls={show:value=>{setInstance(index=>index+1);setMode(value)}};return h('section',{className:'canvas-workbench',style:{position:'relative',height:'100%',width:'100%'}},mode==='canvas'?h(CanvasAssetDrawer,{key:instance,libraryApi:api,labels,language:'zh',drawerRef:null,search:'',filter:'All',counts:{All:30,Image:30,Video:0,Audio:0,Text:0},items:catalog.map(item=>({kind:'library',item})),emptyLabel:'空列表',refreshing:false,mutationsDisabled:false,nodeCapacityAvailable:true,resizeHandle:{label:'调整素材库宽度',onPointerDown:noop,onKeyDown:noop},onClose:()=>setMode('empty'),onSearchChange:noop,onRefresh:noop,onFilterChange:noop,onAddAsset:noop,onAddText:noop,onAddLibrary:item=>{selections.push({host:currentHost,placementId:item.placement.id});setMode('empty')}}):mode==='storyboard'?h(StoryboardReferencePicker,{key:instance,api,cell,controller,language:'zh',kind:'library',destination:'draft',role:'reference_image',onClose:()=>setMode('empty')}):null)}
const root=document.createElement('main');root.style.height='100vh';document.body.append(root);createRoot(root).render(h(Surface));
const rect=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}};
function measure(list,row){return{list:rect(list),row:rect(row),scrollTop:list.scrollTop}}
function stable(before,after,label){for(const key of ['x','y','width','height','bottom']){check(Math.abs(before.list[key]-after.list[key])<0.5,label+' changes list '+key+': '+JSON.stringify({before,after}));check(Math.abs(before.row[key]-after.row[key])<0.5,label+' moves candidate '+key+': '+JSON.stringify({before,after}))}check(Math.abs(before.scrollTop-after.scrollTop)<0.5,label+' changes the bottom scroll position')}
async function hover(row,visibleY){const r=row.getBoundingClientRect();flushSync(()=>row.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.x+r.width/2,clientY:visibleY??r.y+r.height/2,pointerType:'mouse'})));await paint()}
function clickPoint(x,y){const target=document.elementFromPoint(x,y);check(target,'first click has a hit target');for(const type of ['pointerdown','pointerup'])target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0,pointerType:'mouse'}));target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:x,clientY:y,button:0}));return target.closest('[data-selection-id]')?.getAttribute('data-selection-id')}
runRendererAudit(async()=>{
 await wait(()=>controls,'mounted fixture');
 for(const viewport of [{width:1000,height:640,zoom:1},{width:800,height:600,zoom:1.25}]){
  await auditBridge().viewport(viewport);await paint();
  for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;
   for(const host of ['canvas','storyboard']){
    currentHost=host;const scenario=host+'-'+theme+'-'+Math.round(viewport.zoom*100),selectionCount=selections.length,previewCount=previews.length;
    flushSync(()=>controls.show(host));await wait(()=>document.querySelectorAll('[data-selection-id]').length===30,'all 30 local/cloud candidates');await paint();
    const list=document.querySelector('.asset-selection-content__list'),row=list.querySelector('[data-selection-id="placement-29"]');list.scrollTop=list.scrollHeight;await paint();
    const before=measure(list,row),x=before.row.x+before.row.width/2,y=before.row.y+before.row.height/2;
    check(y>before.list.y&&y<before.list.bottom,'bottom cloud candidate initially visible');check(row.contains(document.elementFromPoint(x,y)),'initial pointer hits bottom candidate');
    await hover(row);await wait(()=>document.querySelector('.canvas-asset-preview-detail>button'),'hover preview action');stable(before,measure(list,row),scenario+' hover');
    flushSync(()=>row.focus({preventScroll:true}));await paint();stable(before,measure(list,row),scenario+' focus');
    check(previews.length===previewCount&&!document.querySelector('.canvas-asset-preview-detail img,.canvas-asset-preview-detail video,.canvas-asset-preview-detail audio'),'hover and focus neither fetch nor mount a preview');
    const previewButton=document.querySelector('.canvas-asset-preview-detail>button');flushSync(()=>previewButton.click());await wait(()=>document.querySelector('.canvas-asset-preview-detail>img'),'explicit image preview');await paint();stable(before,measure(list,row),scenario+' explicit preview');
    check(previews.length===previewCount+1&&previews.at(-1).placementId==='placement-29','explicit preview resolves exactly the active original');
    const details=document.querySelector('.asset-selection-content__details'),panel=details.firstElementChild,panelRect=panel.getBoundingClientRect();check(panelRect.top>=0&&panelRect.bottom<=window.innerHeight+0.5&&panelRect.height<=220.5,'explicit preview stays bounded in the viewport');
    await auditBridge().capture(scenario+'-explicit-preview');
    const exposed=[...list.querySelectorAll('[data-selection-id]')].find(candidate=>{const r=candidate.getBoundingClientRect();return Math.min(r.bottom,panelRect.top)-Math.max(r.top,before.list.y)>12});check(exposed,'expanded preview leaves exposed candidates');const exposedRect=exposed.getBoundingClientRect(),visibleY=(Math.max(exposedRect.top,before.list.y)+Math.min(exposedRect.bottom,panelRect.top))/2;check(exposed.contains(document.elementFromPoint(exposedRect.x+exposedRect.width/2,visibleY)),'another candidate remains reachable above the preview');await hover(exposed,visibleY);await wait(()=>!document.querySelector('.canvas-asset-preview-detail>img'),'switching active candidate');stable(before,measure(list,row),scenario+' switch after preview');
    await hover(row);flushSync(()=>row.focus({preventScroll:true}));await paint();stable(before,measure(list,row),scenario+' return to bottom');
    check(previews.length===previewCount+1,'switching candidates never resolves another preview');
    await auditBridge().capture(scenario+'-bottom-first-click');
    const after=measure(list,row);let hit;flushSync(()=>{hit=clickPoint(x,y)});check(hit==='placement-29','the original bottom coordinates still hit the same candidate');await wait(()=>selections.length===selectionCount+1,'one first-click adoption');await paint();check(selections.length===selectionCount+1&&selections.at(-1).placementId==='placement-29','one click adopts exactly the bottom cloud placement');
    scenarios.push(scenario);geometry.push({scenario,before,after});
   }
  }
 }
 return{passed:true,scenarios,selections,previews,geometry};
});
`,
  })
  expect(result.passed).toBe(true)
  expect(result.scenarios).toHaveLength(8)
  expect(result.selections).toHaveLength(8)
  expect(result.previews).toHaveLength(8)
}, 85000)
