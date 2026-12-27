import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('edits motion on every native double click and keeps explicit uploads isolated to their original cell', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean; imports: number }>({
    label: 'storyboard-cell-upload-sources',
    evidenceDirectory: 'storyboard-cell-isolation-2026-10-19',
    width: 1280,
    height: 820,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {storyboardColumnDefinition} from '/src/shared/workbench/storyboardColumnCategories.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const draft={prompt:'Preserved generation draft',parameters:{},contextSelections:[],mediaSelections:[]};
const categories=['storyboard_image','subject_image','audio_reference','camera','visual','scene_reference','video_reference'];
const columns=categories.map(columnId=>({...storyboardColumnDefinition(columnId),columnId,bookId:'upload-book',revision:1,generationDefaults:draft}));
let doc={book:{bookId:'upload-book',title:'单元格上传',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'},columns,rows:[{rowId:'shot-stable',bookId:'upload-book',orderKey:0,shotNumber:'01',title:'',revision:1}],cells:columns.map(column=>({bookId:'upload-book',rowId:'shot-stable',columnId:column.columnId,cellId:column.columnId,value:column.columnId==='camera'?{kind:'motion',text:'镜头缓慢推进',slots:[]}:column.columnId==='visual'?{kind:'text',text:'正文双击编辑'}:{kind:'empty'},valueRevision:1,draftRevision:1,revision:1,draft:structuredClone(draft)}))};
doc.rows.push({...doc.rows[0],rowId:'shot-empty',orderKey:1,shotNumber:'02'});
doc.cells.push(...doc.cells.map(cell=>({...cell,rowId:'shot-empty',cellId:cell.cellId+'_empty',value:{kind:'empty'}})));
let preferences={columns:[],rowHeight:'media',search:'',sort:'manual'},generations=0,releaseUpload,nativeZoom=1;
const imports=[],pickers=[],trusted=[],attached=[];
document.addEventListener('dblclick',event=>trusted.push(event.isTrusted),true);
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
const portrait={entry:{id:'person',title:'人物甲',categories:['portrait'],revision:2,availability:'available',contentKind:'image',mimeType:'image/png',previewUrl:pixel},placement:{id:'person-placement',revision:5,scope:{kind:'local'}}};
const api={listStoryboardBookGenerations:async()=>[],
 getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},
 getStoryboardViewPreferences:async()=>structuredClone(preferences),saveStoryboardViewPreferences:async request=>{preferences=request.preferences},
 listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],getStoryboardDraftReferencePreviews:async()=>[],
 getStoryboardCellPreviews:async target=>target.cellId==='storyboard_image'&&doc.cells[0].value.kind==='media'?[{slotId:'import-slot',versionId:'import-version',source:{contentId:'original-image',mediaKind:'image',name:'Imported original',availability:'available',previewUrl:pixel}}]:[],
 getWorkbenchLibraryStatus:async()=>({connections:[{id:'cloud'}]}),listWorkbenchLibrary:async request=>{pickers.push(request);return{items:[portrait,{...portrait,entry:{...portrait.entry,title:'云端副本'},placement:{...portrait.placement,id:'cloud-placement',scope:{kind:'cloud',connectionId:'cloud'}}},{...portrait,entry:{...portrait.entry,title:'非人像',categories:[]},placement:{...portrait.placement,id:'other-placement'}}]}},
 listDirectorExports:async()=>[{id:'video',title:'运镜样片',kind:'video',state:'completed',width:1920,height:1080,durationSeconds:3},{id:'frame',title:'静帧',kind:'image',state:'completed'}],
 attachStoryboardLibrarySelection:async request=>{attached.push(request);return{}},attachStoryboardDirectorExport:async request=>{attached.push(request);return{}},
 startStoryboardCellGeneration:async()=>{generations++;throw Error('No generation is authorized')},
 importStoryboardCellMedia:async request=>{imports.push(structuredClone(request));await new Promise(resolve=>{releaseUpload=resolve});doc.cells=doc.cells.map(cell=>cell.cellId===request.target.cellId?{...cell,valueRevision:cell.valueRevision+1,value:{kind:'media',slots:[{slotId:'import-slot',selectedVersionId:'import-version',order:0,role:'reference_image',includedInVideoInput:true}]}}:cell);doc.book.revision++;return{}},
 applyStoryboardCommand:async command=>{const operation=command.operation;if(operation.kind==='setCellValue')doc.cells=doc.cells.map(cell=>cell.cellId===operation.cellId?{...cell,value:operation.value,valueRevision:cell.valueRevision+1}:cell);if(operation.kind==='saveCellDraft')doc.cells=doc.cells.map(cell=>cell.cellId===operation.cellId?{...cell,draft:operation.draft,draftRevision:cell.draftRevision+1}:cell);doc.book.revision++;return{commandId:command.commandId,bookId:'upload-book',sequence:doc.book.revision}},
};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='width:100vw;height:100vh';
createRoot(host).render(h(StoryboardSheet,{api,bookId:'upload-book',language:'zh',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
const cell=id=>document.querySelector('[data-grid-address="'+id+'"]');
const button=label=>[...document.querySelectorAll('button')].find(button=>button.getClientRects().length&&(button.textContent.trim()===label||button.getAttribute('aria-label')===label));
const sourceMenu=()=>[...document.querySelectorAll('.storyboard-menu')].find(menu=>menu.textContent.includes('本地上传')&&menu.textContent.includes('素材库上传'));
function checkMenu(...extra){const labels=[...sourceMenu().querySelectorAll('button')].map(button=>button.textContent.trim());check(labels.join('|')===['本地上传','素材库上传',...extra].join('|'),'unexpected upload sources '+labels)}
async function pointer(element,double=false,padding=false){
 check(element&&!element.disabled,'enabled pointer target');element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();
 const rect=element.getBoundingClientRect(),x=padding?rect.left+3:rect.left+rect.width/2,y=padding?rect.top+18:rect.top+rect.height/2;
 check(element.contains(document.elementFromPoint(x,y)),'cell target uncovered '+element.getAttribute('data-grid-address'));
 await auditBridge().input({type:'mouseMove',x:x*nativeZoom,y:y*nativeZoom});
 for(const clickCount of double?[1,2]:[1])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:x*nativeZoom,y:y*nativeZoom,button:'left',clickCount});await paint();
}
async function escape(){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()}
function centered(id){const anchor=cell(id).getBoundingClientRect(),toolbar=document.querySelector('.storyboard-cell-upload').getBoundingClientRect();check(Math.abs((anchor.left+anchor.right-toolbar.left-toolbar.right)/2)<1.5,'upload centered over '+id);check(toolbar.bottom<=anchor.top,'upload remains above '+id)}
runRendererAudit(async()=>{
 await wait(()=>cell('storyboard_image'),'sheet ready');
 await pointer(cell('storyboard_image').querySelector('.storyboard-media-empty'));
 await wait(()=>document.querySelector('.storyboard-cell-composer'),'single click opens composer');centered('storyboard_image');
 await wait(()=>document.querySelector('[aria-label="单元格生成提示词"]'),'single click opens generation controls');check(!sourceMenu()&&!cell('storyboard_image').querySelector('.lucide-plus')&&imports.length===0&&generations===0,'image opens generation without upload or submission');await auditBridge().capture('upload-button-centered-dark');
 await pointer(cell('storyboard_image').querySelector('.storyboard-media-empty'),true);
 await wait(sourceMenu,'image double click source menu');checkMenu();check(imports.length===0,'image choices do not import');await auditBridge().capture('image-double-click-upload-menu');
 await pointer(button('素材库上传'));await wait(()=>document.querySelector('.storyboard-reference-drawer'),'same library picker');check(pickers.length===2&&imports.length===0,'asset library opened without local upload');await escape();await wait(()=>!document.querySelector('.storyboard-reference-drawer'),'picker closes');
 await pointer(cell('audio_reference').querySelector('.storyboard-media-empty'),true);await wait(sourceMenu,'audio double click source menu');centered('audio_reference');checkMenu();check(imports.length===0,'audio double click does not import');await auditBridge().capture('audio-double-click-upload-menu');await escape();check(document.activeElement===button('上传到单元格')&&document.querySelector('.storyboard-cell-composer'),'source Escape returns focus and keeps composer');
 await pointer(cell('camera'),true,true);await wait(()=>!cell('camera').querySelector('textarea').readOnly,'populated motion padding starts text editing');check(!sourceMenu()&&document.activeElement===cell('camera').querySelector('textarea')&&imports.length===0,'motion padding double-click focuses body without opening sources');await auditBridge().capture('motion-populated-double-click-edit');
 await pointer(cell('camera_empty').querySelector('textarea'),true);await wait(()=>!cell('camera_empty').querySelector('textarea').readOnly,'empty motion starts text editing');check(!sourceMenu()&&document.activeElement===cell('camera_empty').querySelector('textarea')&&imports.length===0,'empty motion double-click edits body without opening sources');await auditBridge().capture('motion-empty-double-click-edit');
 await pointer(cell('camera').querySelector('textarea'),true);check(!cell('camera').querySelector('textarea').readOnly&&!sourceMenu(),'populated motion text double-click edits body');await escape();
 await pointer(cell('camera'));await wait(()=>button('上传到单元格'),'motion explicit upload toolbar');centered('camera');await pointer(button('上传到单元格'));await wait(sourceMenu,'motion explicit source menu');checkMenu('3D 导演台上传');check(imports.length===0,'motion keeps Director video source on explicit upload');await auditBridge().capture('motion-explicit-upload-menu');await pointer(button('素材库上传'));await wait(()=>document.querySelector('.storyboard-reference-drawer'),'motion library picker');check(pickers.length===4&&imports.length===0,'explicit motion library opens without local import');await escape();
 await pointer(button('上传到单元格'));await wait(sourceMenu,'motion upload reopened');await pointer(button('3D 导演台上传'));await wait(()=>button('运镜样片'),'finished camera video');check(!button('静帧'),'Director excludes stills');await pointer(button('运镜样片'));await wait(()=>attached.length===1&&!document.querySelector('.storyboard-reference-drawer'),'Director camera attached');check(attached[0].role==='reference_video'&&attached[0].target.cellId==='camera'&&attached[0].exportId==='video','motion import role and target');await escape();
 await pointer(cell('storyboard_image').querySelector('.storyboard-media-empty'),true);await wait(sourceMenu,'new image upload menu');await pointer(button('本地上传'));await wait(()=>imports.length===1&&releaseUpload,'explicit upload IPC');
 check(imports[0].target.cellId==='storyboard_image'&&imports[0].target.rowId==='shot-stable'&&imports[0].role==='reference_image','captured upload target is stable');
 check(button('上传到单元格').disabled,'local pending upload disables source trigger');
 await pointer(cell('storyboard_image').querySelector('.storyboard-media-empty'),true);await paint();
 check(!sourceMenu()&&button('上传到单元格').disabled&&imports.length===1,'same-cell double click during pending upload is consumed without reopening sources');await auditBridge().capture('pending-upload-double-click-consumed');
 releaseUpload();await wait(()=>cell('storyboard_image').querySelector('.composer-material__preview')&&!button('上传到单元格').disabled,'same-cell local upload completed');await paint();await paint();
 check(!sourceMenu()&&imports.length===1&&cell('storyboard_image').getAttribute('aria-selected')==='true','consumed busy request does not open a late menu after completion');
 await pointer(button('上传到单元格'));await wait(sourceMenu,'fresh explicit upload request after completion');await pointer(button('本地上传'));await wait(()=>imports.length===2&&button('上传到单元格').disabled,'second original-cell upload pending');
 await pointer(cell('audio_reference').querySelector('.storyboard-media-empty'));await wait(()=>cell('audio_reference').getAttribute('aria-selected')==='true','switch while original import pending');releaseUpload();
 await wait(()=>doc.cells.find(cell=>cell.cellId==='storyboard_image').valueRevision===3,'late original upload finished');await paint();await paint();check(cell('audio_reference').getAttribute('aria-selected')==='true'&&!sourceMenu()&&document.querySelector('.storyboard-cell-composer strong').textContent===columns.find(c=>c.columnId==='audio_reference').title,'late upload keeps the new cell and its own composer');
 check(imports[1].target.cellId==='storyboard_image'&&imports[1].target.rowId==='shot-stable','second late upload remains assigned to its captured original cell');
 check(doc.cells.find(cell=>cell.cellId==='audio_reference').value.kind==='empty'&&doc.cells.every(cell=>cell.draft.prompt===draft.prompt),'late upload preserves new cell body and every generation draft');
 await pointer(cell('storyboard_image').querySelector('.composer-material__preview'),true);await wait(()=>document.querySelector('.storyboard-reference-preview img'),'existing material double-click preview');check(!sourceMenu(),'preview does not become upload');await escape();
 await pointer(cell('visual').querySelector('textarea'),true);check(!cell('visual').querySelector('textarea').readOnly&&!sourceMenu(),'text double-click edits body');
 document.documentElement.dataset.theme='light';await auditBridge().viewport({width:1100,height:760,zoom:1.25});nativeZoom=1.25;await paint();
 await pointer(cell('subject_image').querySelector('.storyboard-media-empty'),true);await wait(sourceMenu,'scaled subject source menu');centered('subject_image');const bounds=sourceMenu().getBoundingClientRect();check(bounds.left>=12&&bounds.right<=innerWidth-11&&bounds.top>=12&&bounds.bottom<=innerHeight-11,'source menu respects scaled viewport');await auditBridge().capture('upload-centered-menu-light-125');
 checkMenu('人像资产上传');await pointer(button('人像资产上传'));await wait(()=>button('人物甲'),'portrait image available');check(!button('非人像')&&!button('云端副本')&&pickers.length===5&&pickers.at(-1).scope.kind==='local'&&pickers.at(-1).collection==='portrait'&&pickers.at(-1).category==='image','portrait-only query and results');await pointer(button('人物甲'));await wait(()=>attached.length===2&&!document.querySelector('.storyboard-reference-drawer'),'portrait attached');check(attached[1].target.cellId==='subject_image'&&attached[1].entryId==='person'&&attached[1].expectedEntryRevision===2&&attached[1].expectedPlacementRevision===5&&attached[1].role==='subject','portrait role, placement and target');
 await escape();
 for(const id of ['scene_reference','video_reference']){
   await pointer(cell(id));await wait(()=>document.querySelector('.storyboard-cell-composer strong')?.textContent===columns.find(c=>c.columnId===id).title,'single-click generation '+id);
   check(!sourceMenu()&&!cell(id).querySelector('.lucide-plus'),'no media source gate '+id);
   await pointer(button('上传到单元格'));await wait(sourceMenu,'explicit upload '+id);checkMenu();await escape();await escape();
 }
 check(trusted.length>=8&&trusted.every(Boolean),'all tested double-clicks use native Electron input');check(generations===0&&imports.length===2,'only two explicit local imports and no automatic generation');return{passed:true,imports:imports.length};
});
`,
  })
  expect(result).toEqual({ passed: true, imports: 2 })
}, 85000)
