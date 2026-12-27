import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardReferencePicker} from '/src/renderer/src/features/storyboard/StoryboardReferencePicker.tsx';
import {CanvasAssetDrawer} from '/src/renderer/src/features/canvas/components/CanvasAssetDrawer.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const url='hoodmagic-image://workbench/picker-large.png', calls=[], closes=[];
const draft={prompt:'keep prompt',parameters:{},contextSelections:[],mediaSelections:[],references:[]};
const cells=['image','other','text','motion'].map(id=>({bookId:'book',rowId:'row',columnId:id,cellId:id,valueRevision:4,draftRevision:2,revision:6,draft:structuredClone(draft),value:id==='motion'?{kind:'motion',text:'保持运镜文字',slots:[]}:{kind:'text',text:'body '+id}}));
const controller={clientId:'picker-audit',state:{document:{columns:cells.map(cell=>({columnId:cell.columnId,kind:cell.cellId==='other'?'image':cell.cellId})),cells}},load:async()=>{},flush:async()=>{}};
const libraryItems=[...Array.from({length:18},(_,i)=>({entry:{id:'image-'+i,title:i===0?'Huge portrait original':'Large image '+i,revision:7,availability:'available',contentKind:'image',mimeType:'image/png',previewUrl:url,width:1800,height:3000},placement:{id:'placement-'+i,scope:{kind:'local'}}})),
 {entry:{id:'document',title:'完整文本参考',revision:9,availability:'available',contentKind:'text',mimeType:'text/markdown'},placement:{id:'text-placement',scope:{kind:'local'}}},
 {entry:{id:'video',title:'Camera library video',revision:3,availability:'available',contentKind:'video',mimeType:'video/mp4',thumbnailUrl:url,durationMs:4500},placement:{id:'video-placement',scope:{kind:'local'}}}];
let delayed=false,release;
const api={getWorkbenchLibraryStatus:async()=>({connections:[]}),listWorkbenchLibrary:async query=>({items:libraryItems.filter(item=>!query.search||item.entry.title.toLowerCase().includes(query.search.toLowerCase()))}),
 listDirectorExports:async()=>[{id:'director-video',title:'Fixed Director camera',state:'completed',kind:'video',contentId:'${'a'.repeat(64)}.mp4',sceneRevision:8,width:1920,height:1080,durationSeconds:6,thumbnailUrl:url},{id:'director-image',title:'Director image forbidden in motion',state:'completed',kind:'image',contentId:'${'b'.repeat(64)}.png',sceneRevision:8,width:1920,height:1080,thumbnailUrl:url},{id:'pending',title:'Unfinished Director video',state:'rendering',kind:'video'}],
 previewWorkbenchLibrary:async(entryId,placementId)=>{check(entryId==='document'&&placementId==='text-placement','text preview identity');return {kind:'text',text:'完整参考正文\\n保留中文与全部段落。'}},
 attachStoryboardLibrarySelection:async request=>{calls.push({kind:'body',...structuredClone(request)});if(delayed)await new Promise(resolve=>{release=resolve});const cell=cells.find(cell=>cell.cellId===request.target.cellId);cell.bodyAttachment=request.entryId;return {commandId:request.commandId}},
 attachStoryboardDraftLibrarySelection:async request=>{calls.push({kind:'draft',...structuredClone(request)});cells.find(cell=>cell.cellId===request.target.cellId).draft.references.push({entryId:request.entryId});return {commandId:request.commandId}},
 attachStoryboardDirectorExport:async request=>{calls.push({kind:'director',...structuredClone(request)});return {commandId:request.commandId}}};
const asset={id:'canvas-original',name:'Canvas portrait renamed.mp4',assetType:'Image',mimeType:'image/png',status:'Active',libraryKind:'local',originalAvailability:'available',assetUrl:url,url,thumbnailUrl:url};
let controls;
function App(){const [canvas,setCanvas]=useState(true),[picker,setPicker]=useState();controls={setCanvas,setPicker};
 return h('div',{className:'view-stage',style:{height:'100vh',padding:20}},
 h('button',{id:'open-body',onClick:()=>setPicker({kind:'library',destination:'body',id:'image'})},'Body library'),
 h('button',{id:'open-text',onClick:()=>setPicker({kind:'library',destination:'draft',id:'text'})},'Draft library'),
 h('button',{id:'open-director',onClick:()=>setPicker({kind:'director',destination:'body',id:'motion'})},'Director camera'),
 h('button',{id:'open-other',onClick:()=>setPicker({kind:'library',destination:'body',id:'other'})},'Other cell'),
 canvas?h('div',{className:'canvas-workbench',style:{position:'absolute',left:80,top:80,width:'calc(100% - 160px)',height:'calc(100% - 160px)'}},h(CanvasAssetDrawer,{labels:{assets:'Assets',activeAssets:'Library',closeAssets:'Close Canvas library',searchAssetsLabel:'Search Canvas',searchAssets:'Search',refreshAssets:'Refresh',assetFilterAll:'All',dragAsset:'Add or drag'},language:'en',drawerRef:null,search:'',filter:'All',counts:{All:1,Image:1,Video:0,Audio:0,Text:0},items:[{kind:'asset',asset}],emptyLabel:'Empty',refreshing:false,mutationsDisabled:false,nodeCapacityAvailable:true,resizeHandle:{label:'Resize',onPointerDown:()=>{},onKeyDown:()=>{}},onClose:()=>setCanvas(false),onSearchChange:()=>{},onRefresh:()=>{},onFilterChange:()=>{},onAddAsset:()=>{},onAddText:()=>{}})):null,
 picker?h(StoryboardReferencePicker,{api,cell:cells.find(cell=>cell.cellId===picker.id),controller,kind:picker.kind,destination:picker.destination,role:picker.id==='motion'?'reference_video':'reference_image',language:'zh',onClose:()=>{closes.push(picker.id);setPicker(undefined)}}):null);
}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(App));
const button=name=>[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===name||button.textContent.trim()===name);
const click=async element=>{check(element&&!element.disabled,'native click target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const inspect=()=>{const dialog=document.querySelector('.storyboard-reference-drawer'),list=dialog.querySelector('.asset-selection-content__list'),bounds=dialog.getBoundingClientRect();
 check(bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight,'drawer exceeds viewport');
 check(dialog.scrollWidth<=dialog.clientWidth+1&&list.scrollWidth<=list.clientWidth+1,'list horizontal overflow');
 for(const image of list.querySelectorAll('.asset-thumbnail')){const r=image.getBoundingClientRect();check(r.width<=64.1&&r.height<=64.1,'raw image escaped fixed thumbnail');}
 check(list.scrollHeight>list.clientHeight,'large list has no contained scroll');return {width:bounds.width,height:bounds.height,rowCount:list.querySelectorAll('[data-selection-id]').length};};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.canvas-asset-drawer .asset-selection-content'),'Canvas consumes shared contents');
 check(document.querySelector('.canvas-asset-drawer .asset-selection-content__copy small')?.textContent==='Image·Local·png','Canvas metadata used display title or wrong origin');
 await wait(()=>{const image=document.querySelector('.canvas-asset-drawer .asset-thumbnail img');return image?.complete&&image.naturalWidth>0&&image.getBoundingClientRect().width>0},'Canvas thumbnail decoded');await paint();
 const canvasImage=document.querySelector('.canvas-asset-drawer .asset-thumbnail img'),canvasImageRect=canvasImage.getBoundingClientRect(),canvasImageStyle=getComputedStyle(canvasImage);check(canvasImageRect.height>=63&&canvasImageRect.width>=63,'Canvas decoded image lost its thumbnail height: '+JSON.stringify({width:canvasImageRect.width,height:canvasImageRect.height,parent:canvasImage.parentElement.outerHTML}));
 const canvasGeometry={image:{x:canvasImageRect.x,y:canvasImageRect.y,width:canvasImageRect.width,height:canvasImageRect.height,opacity:canvasImageStyle.opacity,visibility:canvasImageStyle.visibility,display:canvasImageStyle.display,naturalWidth:canvasImage.naturalWidth},thumbnail:canvasImage.parentElement.getBoundingClientRect().toJSON()};
 check(document.querySelector('.canvas-asset-drawer .asset-thumbnail').getBoundingClientRect().width===64,'Canvas thumbnail changed');await auditBridge().input({type:'mouseMove',x:canvasImageRect.x+32,y:canvasImageRect.y+32});await paint();await auditBridge().capture('canvas-shared-asset-list');await click(button('Close Canvas library'));
 await click(document.querySelector('#open-body'));await wait(()=>button('Huge portrait original'),'body library');const geometry=inspect();check(!button('完整文本参考'),'body accepts document');check(document.querySelector('.storyboard-reference-drawer .asset-selection-content__copy small')?.textContent==='图片·本地·png','Storyboard library metadata differs');await auditBridge().capture('storyboard-shared-library-dark');
 const control=document.body.appendChild(document.createElement('span'));control.style.backgroundColor='var(--surface-control)';document.documentElement.dataset.theme='light';await wait(()=>getComputedStyle(document.querySelector('.storyboard-reference-drawer input')).backgroundColor===getComputedStyle(control).backgroundColor,'light controls settled');inspect();await auditBridge().capture('storyboard-shared-library-light');document.documentElement.dataset.theme='dark';
 await click(button('Huge portrait original'));await wait(()=>!document.querySelector('[role=dialog]'),'body attached');check(calls[0].kind==='body'&&calls[0].entryId==='image-0'&&calls[0].placementId==='placement-0'&&calls[0].expectedEntryRevision===7&&calls[0].target.cellId==='image','body source identity changed');
 await click(document.querySelector('#open-text'));await wait(()=>button('完整文本参考'),'text draft library');const row=button('完整文本参考'),rect=row.getBoundingClientRect();row.scrollIntoView({block:'nearest'});await paint();const r=row.getBoundingClientRect();await auditBridge().input({type:'mouseMove',x:r.x+r.width/2,y:r.y+r.height/2});await paint();
 check(row.querySelector('.asset-selection-content__copy small')?.textContent==='文本·本地·md','Storyboard text metadata differs');await click(button('预览 · 完整文本参考'));await wait(()=>document.querySelector('.storyboard-reference-text-detail pre')?.textContent.includes('全部段落'),'Main text preview');await auditBridge().capture('storyboard-text-library-preview');await click(button('完整文本参考'));await wait(()=>!document.querySelector('[role=dialog]'),'draft attached');
 check(calls[1].kind==='draft'&&calls[1].target.cellId==='text'&&calls[1].expectedDraftRevision===2&&calls[1].entryId==='document'&&cells[2].value.text==='body text','draft attachment overwrote body or identity');
 await click(document.querySelector('#open-director'));await wait(()=>button('Fixed Director camera'),'Director video list');check(!button('Director image forbidden in motion')&&!button('Unfinished Director video'),'motion includes incompatible Director output');check(!document.querySelector('.storyboard-reference-drawer video'),'list decoded video');check(document.querySelector('.storyboard-reference-drawer .asset-selection-content__copy small')?.textContent==='视频·导演台·mp4','Director original metadata differs');await auditBridge().capture('storyboard-director-video-list');await click(button('Fixed Director camera'));await wait(()=>!document.querySelector('[role=dialog]'),'Director attach');check(calls[2].exportId==='director-video'&&cells[3].value.text==='保持运镜文字','Director identity or motion text changed');
 delayed=true;await click(document.querySelector('#open-body'));await wait(()=>button('Huge portrait original'),'late body source');await click(button('Huge portrait original'));await wait(()=>release,'pending native attachment');await click(button('关闭'));await click(document.querySelector('#open-other'));await wait(()=>button('Huge portrait original'),'new cell picker');release();await paint();await paint();
 check(document.querySelector('[role=dialog]')&&cells[1].bodyAttachment===undefined&&calls[3].target.cellId==='image','late result closed or wrote new cell');await auditBridge().capture('storyboard-late-original-owner');
 await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();check(document.activeElement?.id==='open-other','picker did not return focus to opener');
 return {sharedCanvas:true,metadata:true,canvasGeometry,geometry,bodyIdentity:true,draftBodySeparate:true,textPreview:true,directorVideoOnly:true,lateOwner:true,focusReturned:true,nativePointer:true};
});
`

it('shares the real Canvas compact asset contents across body, text draft and Director pickers with native input', async () => {
  const root=resolve('..','..','tmp','renderer-tests');await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'storyboard-picker-original-')),path=join(directory,'portrait.png')
  await sharp({create:{width:1800,height:3000,channels:3,background:'#607a96'}}).png().toFile(path)
  const {result}=await runElectronRendererAudit<Record<string,unknown>>({label:'storyboard-shared-asset-picker',module,
    width:980,height:720,graphics:'warp',timeoutMs:85_000,evidenceDirectory:'library-cell-refinement-2026-10-19',
    mediaFixtures:{'hoodmagic-image://workbench/picker-large.png':{filePath:path,mimeType:'image/png'}}})
  expect(result).toMatchObject({sharedCanvas:true,metadata:true,bodyIdentity:true,draftBodySeparate:true,textPreview:true,directorVideoOnly:true,lateOwner:true,focusReturned:true,nativePointer:true})
},100_000)
