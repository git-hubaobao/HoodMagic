import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/library/library.css';
import '/src/renderer/src/features/director/director.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {LibraryCard} from '/src/renderer/src/features/library/LibraryCard.tsx';
import {libraryCopy} from '/src/renderer/src/features/library/libraryCopy.ts';
import {AssetLibraryGrid} from '/src/renderer/src/views/AssetLibraryGrid.tsx';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {DirectorJobsPanel} from '/src/renderer/src/features/director/DirectorJobsPanel.tsx';
import {DirectorTextureDialog} from '/src/renderer/src/features/director/DirectorTextureDialog.tsx';
import {NodeBodySourcePicker} from '/src/renderer/src/components/assets/NodeBodySourcePicker.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{},asyncNoop=async()=>{},copies=[];
const entries=[
 {id:'text',contentKind:'text',mimeType:'text/markdown',source:{kind:'text_item',textItemId:'text'},title:'文字改名.png',previewState:'unsupported'},
 {id:'audio',contentKind:'audio',mimeType:'audio/mpeg',source:{kind:'managed_file',fileId:'${'a'.repeat(64)}.mp3'},title:'声音改名.jpg',previewState:'unsupported'},
 {id:'file',contentKind:'file',mimeType:'application/pdf',source:{kind:'managed_file',fileId:'${'b'.repeat(64)}.pdf'},title:'附件改名.wav',previewState:'unsupported'},
 {id:'cloud',contentKind:'image',mimeType:'image/png',source:{kind:'legacy_asset',assetId:'cloud'},title:'云端改名.mp4'},
 {id:'missing',contentKind:'image',mimeType:'image/jpeg',source:{kind:'managed_file',fileId:'${'c'.repeat(64)}.jpg'},title:'缺失原件',availability:'missing',previewState:'missing'},
].map(entry=>({...entry,availability:entry.availability??'available',revision:1,createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'}));
const rows=entries.map(entry=>({entry,placement:{id:'placement-'+entry.id,entryId:entry.id,scope:entry.id==='cloud'?{kind:'cloud',connectionId:'cloud'}:{kind:'local'},folderId:null,revision:1}}));
const portrait={id:'portrait',name:'人像改名.mp4',assetType:'Image',status:'Active',libraryKind:'virtual_human',mimeType:'image/webp',assetUrl:'asset://portrait'};
const controller={language:'zh',t:getCopy('zh'),libraryCopy:{checkAgain:'重试',useAsReference:'用作参考',chatRequired:'选择会话'},onCopy:async value=>copies.push(value),state:{filteredAssets:[portrait],libraryAssets:[portrait],loadingAssets:false,loadingGroups:false,assetSearch:'',libraryKind:'virtual_human',busy:false,typeFilter:'All',statusFilter:'All',renameDialogOpenerRef:{current:null},setRenamingAsset:noop},actions:{run:async task=>task(),deleteAsset:asyncNoop},retryPortrait:asyncNoop};
const job={id:'director',sceneId:'scene',sceneRevision:2,title:'导演原件改名.wav',kind:'video',state:'completed',contentId:'${'d'.repeat(64)}.mp4',revision:1,width:1280,height:720,fps:24,frameCount:96,completedFrames:96,durationSeconds:4,createdAt:'2026-10-19T00:00:00Z'};
const textureRow={entry:{...entries[3],id:'texture',title:'图片原件改名.wav',availability:'available'},placement:{id:'texture-local',scope:{kind:'local'}}};
const api={listDirectorExports:async()=>[job],onDirectorChanged:()=>noop,onWorkbenchLibraryChanged:()=>noop,listWorkbenchLibrary:async query=>({items:query.category==='text'?[rows[0]]:[textureRow]}),importDirectorTexture:asyncNoop,importWorkbenchLibrary:asyncNoop};
window.videoTool=api;
function App(){const [panel,setPanel]=useState();return h('div',{className:'view-stage',style:{height:'100vh',padding:20}},
 h('nav',{style:{display:'flex',gap:8,marginBottom:16}},['jobs','texture','node-text','node-video'].map(id=>h('button',{key:id,id:'open-'+id,onClick:()=>setPanel(id)},id))),
 h('div',{className:'library-grid',style:{maxHeight:260}},rows.map(row=>h(LibraryCard,{key:row.entry.id,row,language:'zh',t:libraryCopy.zh,selected:false,busy:false,onSelect:noop,onPreview:noop,onRename:noop,onMove:noop,onTrash:noop,onRestore:noop,onUpload:noop,onCopy:noop,onExport:noop,onDrag:noop}))),
 h('div',{style:{width:380,marginTop:20}},h(AssetLibraryGrid,{controller})),
 panel==='jobs'?h(DirectorJobsPanel,{api,language:'zh',onClose:()=>setPanel(undefined),onPublished:asyncNoop,onOpenScene:asyncNoop,onOpenTarget:asyncNoop}):null,
 panel==='texture'?h(DirectorTextureDialog,{api,sceneId:'scene',language:'zh',onClose:()=>setPanel(undefined),onChoose:noop}):null,
 panel==='node-text'||panel==='node-video'?h(NodeBodySourcePicker,{kind:panel==='node-text'?'text':'video',language:'zh',onClose:()=>setPanel(undefined),onChoose:async()=>true}):null);}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(App));
const click=async element=>{check(element&&!element.disabled,'native target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const close=async()=>{await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await wait(()=>!document.querySelector('[role=dialog]'),'modal close');};
runRendererAudit(async()=>{
 await wait(()=>document.querySelectorAll('[data-library-entry]').length===5,'library cards');
 const actual=[...document.querySelectorAll('.library-card [data-asset-metadata]')].map(element=>element.textContent);
 check(JSON.stringify(actual)===JSON.stringify(['文本·本地·md','音频·本地·mp3','文件·本地·pdf','图片·云端·png','图片·本地·jpg']),'main metadata '+JSON.stringify(actual));
 check(document.querySelectorAll('.library-card [data-asset-status]').length===1&&document.querySelector('[data-library-entry=missing] [data-asset-status]')?.textContent===libraryCopy.zh.missing,'normal unsupported status occupied a row or missing status lost');
 check(document.querySelector('.asset-card-meta [data-asset-metadata]')?.textContent==='图片·人像资产库·webp','portrait origin or MIME differs');
 check(!document.querySelector('.asset-card-meta')?.textContent.includes('asset://'),'raw portrait URI is in normal metadata');
 await auditBridge().capture('metadata-main-portrait-dark');document.documentElement.dataset.theme='light';await paint();await auditBridge().capture('metadata-main-portrait-light');document.documentElement.dataset.theme='dark';
 await click(document.querySelector('.compact-asset-card .asset-card-actions .icon-button'));check(copies[0]==='asset://portrait','portrait copy action lost original identity');
 await click(document.querySelector('#open-jobs'));await wait(()=>document.querySelector('.director-job-card [data-asset-metadata]'),'Director jobs');check(document.querySelector('.director-job-card [data-asset-metadata]').textContent==='视频·导演台·mp4','Director jobs metadata differs');await auditBridge().capture('metadata-director-jobs');await close();
 await click(document.querySelector('#open-texture'));await wait(()=>document.querySelector('.director-texture-list [data-asset-metadata]'),'Director texture');check(document.querySelector('.director-texture-list [data-asset-metadata]').textContent==='图片·本地·png','Director texture metadata differs');await auditBridge().capture('metadata-director-texture');await close();
 await click(document.querySelector('#open-node-text'));await wait(()=>document.querySelector('.asset-selection-content__copy small'),'node text');check(document.querySelector('.asset-selection-content__copy small').textContent==='文本·本地·md','Node text metadata differs');await auditBridge().capture('metadata-node-text');await close();
 await click(document.querySelector('#open-node-video'));await wait(()=>document.querySelector('.asset-selection-content__copy small'),'node Director');check(document.querySelector('.asset-selection-content__copy small').textContent==='视频·导演台·mp4','Node Director metadata differs');await auditBridge().capture('metadata-node-director');await close();
 return {mainCards:true,normalUnsupportedCompact:true,errorsSeparate:true,portrait:true,portraitCopy:true,directorJobs:true,directorTexture:true,nodeText:true,nodeDirector:true,nativeInput:true};
});`

it('shows actual type, origin and original format consistently in native asset and Director surfaces', async () => {
  const { result } = await runElectronRendererAudit<Record<string, boolean>>({ label: 'asset-metadata-surfaces', module, width: 1180, height: 820, graphics: 'warp', timeoutMs: 80_000, evidenceDirectory: 'library-cell-refinement-2026-10-19' })
  expect(result).toMatchObject({ mainCards: true, normalUnsupportedCompact: true, errorsSeparate: true, portrait: true, portraitCopy: true, directorJobs: true, directorTexture: true, nodeText: true, nodeDirector: true, nativeInput: true })
}, 95_000)
