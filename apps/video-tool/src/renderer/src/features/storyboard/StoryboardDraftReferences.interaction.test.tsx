import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('previews book media by its original kind and preserves keyboard focus while removing stable references', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'storyboard-draft-reference-preview-focus-20261018', width: 1000, height: 760, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardDraftReferences} from '/src/renderer/src/features/storyboard/StoryboardDraftReferences.tsx';
import {GenerationComposerContent} from '/src/renderer/src/components/generation/GenerationComposerContent.tsx';
import {parseStoryboardAddress} from '/src/shared/workbench/storyboardValidation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const emptyDraft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
const target={bookId:'book',rowId:'row',columnId:'text',cellId:'target',revision:1,valueRevision:1,draftRevision:1,value:{kind:'text',text:'Body must stay'},draft:{...emptyDraft,references:[{referenceId:'managed-a',order:0,source:{kind:'managed',contentId:'image-a',mediaKind:'image',name:'Image A'}},{referenceId:'book-audio',order:1,source:{kind:'storyboard_media',cellId:'audio-source',slotId:'audio-slot'}}],mediaSelections:['video-slot']}};
const audioSource={...target,cellId:'audio-source',columnId:'audio',draft:emptyDraft,value:{kind:'media',slots:[{slotId:'audio-slot',selectedVersionId:'audio-version',role:'reference_audio',order:0,includedInVideoInput:true}]}};
const videoSource={...target,cellId:'video-source',columnId:'video',draft:emptyDraft,value:{kind:'media',slots:[{slotId:'video-slot',selectedVersionId:'video-version',role:'reference_video',order:0,includedInVideoInput:false}]}};
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
const sources={image:{contentId:'image-a',mediaKind:'image',name:'Image A',availability:'available',previewUrl:pixel},audio:{contentId:'audio-original',mediaKind:'audio',name:'Book Audio',availability:'available',previewUrl:'data:audio/wav;base64,UklGRg=='},video:{contentId:'video-original',mediaKind:'video',name:'Book Video',availability:'available'}};
let currentCell=target,mutations=[],previewRequests=[];
const api={getStoryboardDraftReferencePreviews:async target=>{const address=parseStoryboardAddress(target);previewRequests.push(address);return[{referenceId:'managed-a',source:sources.image}]},getStoryboardCellPreviews:async target=>{const address=parseStoryboardAddress(target);previewRequests.push(address);return[{slotId:address.cellId==='audio-source'?'audio-slot':'video-slot',source:address.cellId==='audio-source'?sources.audio:sources.video}]}};
function App(){const [cell,setCell]=useState(target);currentCell=cell;const document={book:{bookId:'book',revision:1},rows:[{rowId:'row',shotNumber:'1'}],columns:[{columnId:'text',title:'Description',kind:'text'},{columnId:'audio',title:'Audio',kind:'audio'},{columnId:'video',title:'Legacy Video',kind:'video'}],cells:[cell,audioSource,videoSource]};return h('div',{className:'storyboard-cell-composer',style:{margin:80,width:620}},h(GenerationComposerContent,{hasReferences:true,prompt:h('textarea',{'aria-label':'Prompt'}),identity:h('span',null,'Shared text controls'),submit:h('button',null,'Generate'),references:h(StoryboardDraftReferences,{api,cell,document,language:'en',mediaKind:'text',disabled:false,pendingImport:false,onImport:()=>{},onLibrary:()=>{},onContext:()=>{},onChange:draft=>{mutations.push(draft);setCell({...cell,draft,draftRevision:cell.draftRevision+1})}})}))}
createRoot(document.body.appendChild(document.createElement('main'))).render(h(App));
const byLabel=label=>document.querySelector('button[aria-label="'+label+'"]');
async function click(element){check(element&&!element.disabled,'enabled reference action');element.scrollIntoView({block:'nearest'});await paint();const rect=element.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;check(element.contains(document.elementFromPoint(x,y)),'uncovered reference action '+element.getAttribute('aria-label'));for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 await wait(()=>byLabel('Browse 3 inputs'),'three stable references');await click(byLabel('Add reference'));await wait(()=>document.querySelector('[role="menu"]'),'reference sources');check(!document.body.textContent.includes('Book content'),'new book context entry removed');for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint();await click(byLabel('Browse 3 inputs'));
 await wait(()=>byLabel('Image A')?.querySelector('img')?.getAttribute('src')===pixel,'managed image preview survived strict Main address validation');
 await wait(()=>byLabel('1 · Audio')?.title.startsWith('Audio ·'),'book audio resolves its original kind');
 check(previewRequests.some(request=>request.cellId==='target')&&previewRequests.some(request=>request.cellId==='audio-source')&&previewRequests.some(request=>request.cellId==='video-source'),'all strict preview routes executed');
 check(byLabel('Book Video')?.title.startsWith('Video ·'),'legacy video kind changed');
 await click(byLabel('1 · Audio'));await wait(()=>document.querySelector('audio[aria-label="Book Audio"]'),'actual audio player');
 await click([...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Close'));
 if(!byLabel('Remove reference Image A'))await click(byLabel('Browse 3 inputs'));
 const firstRemove=byLabel('Remove reference Image A');firstRemove.focus();firstRemove.click();
 await wait(()=>document.activeElement===byLabel('Remove reference 1 · Audio'),'remove focuses the next stable reference');
 document.activeElement.click();await wait(()=>document.activeElement===byLabel('Remove reference Book Video'),'collapse to one keeps focus on remaining reference');
 document.activeElement.click();await wait(()=>document.activeElement===byLabel('Add reference'),'last removal returns focus to plus');
 check(currentCell.draft.references.length===0&&currentCell.draft.mediaSelections.length===0,'stable identities were not removed');
 check(currentCell.value.text==='Body must stay'&&audioSource.value.slots[0].selectedVersionId==='audio-version','reference actions changed adopted body');
 check(mutations.length===3,'unexpected reference mutations');await auditBridge().capture('reference-removal-focus-plus');return{passed:true};
});
`,
  })
  expect(result).toEqual({ passed: true })
}, 85000)
