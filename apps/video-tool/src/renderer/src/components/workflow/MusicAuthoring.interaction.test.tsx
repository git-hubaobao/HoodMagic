import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type SettingsLoadAudit = Record<string, boolean>
const browserAuditModule = `
import "/src/renderer/src/styles/renderer.css";
import "/src/renderer/src/components/generation/video-composer.css";
import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import { AudioGenerationComposerControls, AudioCreationContentEditor } from '/src/renderer/src/components/workflow/AudioGenerationComposerControls.tsx';
import { WorkflowNodeActionsProvider } from '/src/renderer/src/components/workflow/WorkflowNodes.tsx';
import { MediaComposer, ComposerSubmit } from '/src/renderer/src/components/generation/MediaComposer.tsx';
import { CanvasMiniMaxCoverButton } from '/src/renderer/src/features/canvas/components/CanvasMiniMaxCoverButton.tsx';
import { CanvasMiniMaxLyricsButton } from '/src/renderer/src/features/canvas/components/CanvasMiniMaxLyricsButton.tsx';
const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
let pointerZoom=1;
const click=async element=>{check(element,'Missing native pointer target in music authoring: '+document.body.innerText.slice(0,700));element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Pointer target outside viewport');check(element.contains(document.elementFromPoint(x,y)),'Pointer target occluded: '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*pointerZoom,y:y*pointerZoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const escape=async()=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint();};
window.__runMusicAuthoringAudit=async()=>{
 const host=document.createElement('div');host.className='canvas-workbench';document.body.append(host);
 document.body.style.background='#121212';document.body.style.fontFamily='Segoe UI, sans-serif';
 const root=createRoot(host), audit={};let node,language='zh',width=520,calls=0,updates=0,prepared=false,release,errors=[];
 const models=[
  {id:'bailian',model:'fun-music-v1',label:'Fun Music v1',parameterSchemaId:'bailian_fun_music_v1',parameterControls:[{key:'gender',kind:'select',label:'audio.parameter.gender',defaultValue:'female',options:[{value:'female',label:'female'},{value:'male',label:'male'}]}]},
  {id:'preview',model:'fun-music-preview',label:'Fun Music Preview',parameterSchemaId:'bailian_fun_music_v1',parameterControls:[]},
  {id:'lyrics',model:'music-3.0',label:'MiniMax Music 3.0',parameterSchemaId:'minimax_music_v1',parameterControls:[]},
  {id:'cover',model:'music-cover',label:'MiniMax Music Cover',parameterSchemaId:'minimax_music_v1',parameterControls:[]}
 ].map(model=>({...model,providerId:'fixture',audioIntent:'music',supportsCoverPreprocess:model.id==='cover',supportsInstrumental:model.id!=='cover',lyricsUsesDescription:model.id!=='bailian',legacyDisplayBindings:[],legacyOpenAiSpeech:false,maxInputChars:2000,musicInputModes:model.id==='lyrics'?['lyrics','auto_lyrics']:['description','lyrics'],parameterControls:[...model.parameterControls,{key:'format',kind:'select',label:'Format',defaultValue:'mp3',options:[{value:'mp3',label:'MP3'}]}]}));
 const asset={assetId:'ref1',assetUrl:'hoodmagic-media://asset/ref1',name:'Reference',status:'Active',namespace:'hoodmagic'};
 const graph=()=>({id:'workflow',revision:8,nodes:[node],edges:[]});
 const api={miniMaxCover:async()=>{calls++;return new Promise(resolve=>{release=()=>resolve({ok:true,action:'preprocess',lyrics:'[Verse] A gentle morning song',workflowRevision:8});});},writeMiniMaxLyrics:async()=>{calls++;return {ok:false,code:'permission_denied'};}};
 const update=(_,patch)=>{updates++;node={...node,data:{...node.data,...patch}};render();};
 const actions={modelOptions:models,onUpdate:update};
 const render=()=>flushSync(()=>root.render(h(WorkflowNodeActionsProvider,{value:{language,workflow:graph(),runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set()}},
  h('div',{className:'canvas-node-composer','data-node-type':'audio_generation','data-audio-intent':'music',style:{position:'fixed',left:20,bottom:24,width}},
   h(MediaComposer,{variant:'canvas',toolbarExtras:h('button',{className:'template-text-trigger template-text-trigger--canvas'},'提示词'),topContent:h('div',null,h(AudioCreationContentEditor,{node,actions,disabled:false}),
    h(CanvasMiniMaxLyricsButton,{api,workflow:graph(),node,modelOptions:models,disabled:false,language,flushWorkflow:async()=>graph(),onUpdate:update,onError:e=>errors.push(e)}),
    h(CanvasMiniMaxCoverButton,{api,workflow:graph(),node,modelOptions:models,disabled:false,language,flushWorkflow:async()=>graph(),onUpdate:update,onError:e=>errors.push(e),onRun:()=>{},onPreparedChange:value=>{prepared=value;}})),
    prompt:h('div',{style:{padding:'10px',color:'#b3b3b3',fontSize:'13px'}},node.data.prompt),
    parameters:null,identity:h(AudioGenerationComposerControls,{node,actions,disabled:false}),submit:h(ComposerSubmit,{label:language==='zh'?'生成':'Generate',onClick:()=>{}})})))));
 const mount=(id,extra={})=>{node={id:'audio',type:'audio_generation',position:{x:0,y:0},data:{label:'Music',prompt:'A gentle acoustic song about morning light',providerId:'fixture',model:models.find(m=>m.id===id).model,modelConfigId:id,audioIntent:'music',audioContent:{lyrics:'',instrumental:false,musicInputMode:'lyrics'},...extra}};render();};
 const gender=()=>[...host.querySelectorAll('.workflow-compact-control .select-menu-button')].find(el=>el.getAttribute('aria-label')?.includes(language==='zh'?'人声性别':'Vocal gender'));
 for(const lang of ['zh','en']) for(const size of [360,520]){
  language=lang;width=size;mount('bailian');await wait();audit[lang+size+'genderVisible']=Boolean(gender());
  const rects=[...host.querySelectorAll('.media-composer__toolbar .workflow-compact-control .select-menu-button,.media-composer__toolbar .workflow-parameter-control__trigger,.media-composer__toolbar .media-composer__send')].map(el=>el.getBoundingClientRect());
  const composerBounds=host.querySelector('.canvas-node-composer').getBoundingClientRect();audit[lang+size+'toolbarVisible']=rects.every(rect=>rect.top>=composerBounds.top && rect.bottom<=composerBounds.bottom && rect.bottom<=innerHeight);
  audit[lang+size+'withinPanel']=rects.every(rect=>rect.width>20 && rect.left>=composerBounds.left && rect.right<=composerBounds.right+1);
  audit[lang+size+'noOverlap']=rects.every((rect,index)=>rects.slice(0,index).every(other=>rect.left>=other.right-1 || rect.right<=other.left+1 || rect.top>=other.bottom-1 || rect.bottom<=other.top+1));
  const templateBounds=host.querySelector('.template-text-trigger').getBoundingClientRect();audit[lang+size+'templateReachable']=templateBounds.right<=composerBounds.right && templateBounds.bottom<=composerBounds.bottom;
  const musicToggle=host.querySelector('.audio-creation-editor input[type=checkbox]');
  const firstAuthoring=host.querySelector('.audio-creation-editor .workflow-compact-control .select-menu-button');
  audit[lang+size+'authoringSameRow']=Math.abs(musicToggle.getBoundingClientRect().y-firstAuthoring.getBoundingClientRect().y)<20;
  const authoring=host.querySelector('.audio-creation-editor .workflow-compact-control .select-menu-button');
  if(authoring){const r=authoring.getBoundingClientRect();audit[lang+size+'authoringReachable']=r.width>20 && r.left>=composerBounds.left && r.right<=composerBounds.right && r.top>=composerBounds.top && r.bottom<=rects[0].top && authoring.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}
  await click(gender());await wait();await click(document.querySelector('[role=option][aria-label="'+(lang==='zh'?'男声':'Male')+'"]'));await wait();
  audit[lang+size+'malePersists']=node.data.parameterState.values.gender==='male' && gender().textContent.includes(lang==='zh'?'男声':'Male');
  await click(host.querySelector('.workflow-parameter-control__trigger'));await wait();audit[lang+size+'noDuplicateGender']=!document.querySelector('.audio-parameter-fields select[aria-label="'+(lang==='zh'?'人声性别':'Vocal gender')+'"]');
  await escape();await wait();
  await click(host.querySelector('input[type=checkbox]'));await wait();audit[lang+size+'instrumentalHidesGender']=!gender();
  await click(host.querySelector('input[type=checkbox]'));await wait();audit[lang+size+'vocalRestoresGender']=gender()?.textContent.includes(lang==='zh'?'男声':'Male');
 }
 width=520;language='zh';mount('preview');await wait();audit.previewHasNoGender=!gender();mount('lyrics');await wait();audit.minimaxHasNoGender=!gender();
 let button=host.querySelector('.audio-music-action');audit.lyricsGuidance=!host.querySelector('.audio-music-actions__hint') && Boolean(button) && !button.disabled;
 audit.sharedButtonStyle=['flex','inline-flex'].includes(getComputedStyle(button).display) && getComputedStyle(button).borderRadius==='7px';
 await click(button);await wait();audit.lyricsPermissionMessage=errors.includes('当前账号未开通歌词服务');audit.manualLyricsRemainEditable=!host.querySelector('textarea').disabled;
 mount('cover');await wait();button=host.querySelector('.audio-music-action');const before=calls;await click(button);await wait();audit.emptyReferenceBlocked=button.disabled && calls===before && button.title.includes('上传或连接一段参考音频') && !host.querySelector('.audio-music-actions__hint');
 node={...node,data:{...node.data,sourceAsset:asset}};render();await wait();button=host.querySelector('.audio-music-action');audit.uploadEnablesPreprocess=!button.disabled;
 await click(button);await click(button);await wait();audit.pendingBlocksDuplicate=calls===before+1 && host.querySelector('.audio-music-action').disabled && host.textContent.includes('处理中');
 delete node.data.sourceAsset;render();await wait();release();await wait();audit.removedReferenceDropsResult=!prepared && !host.textContent.includes('确认翻唱生成') && !node.data.audioContent.lyrics;
 node={...node,data:{...node.data,sourceAsset:asset}};render();await wait();await click(host.querySelector('.audio-music-action'));await wait();release();await wait();audit.preprocessExtractsLyrics=prepared && node.data.audioContent.lyrics.includes('gentle morning') && host.textContent.includes('确认翻唱生成');
 node={...node,data:{...node.data,sourceAsset:{...asset,assetId:'ref2'}}};render();await wait();audit.replacedReferenceResetsPreparation=!prepared && !host.textContent.includes('确认翻唱生成');
 audit.coverHasNoUnsupportedInstrumental=!host.querySelector('input[type=checkbox]');node={...node,data:{...node.data,audioContent:{...node.data.audioContent,instrumental:true}}};render();await wait();audit.instrumentalBlocksPreprocess=host.querySelector('.audio-music-action').disabled && host.querySelector('.audio-music-action').title.includes('关闭纯音乐');
 audit.noImplicitGenerationDuringControlChanges=calls===before+2;
 window.__showMusicAudit=async(state)=>{await escape();await wait();width=520;language='zh';mount(state==='gender'?'bailian':state==='lyrics'?'lyrics':'cover',state==='cover-ready'?{sourceAsset:asset}:{});await wait();if(state==='gender'){await click(gender());await wait();}};
 window.__disposeMusicAudit=()=>{flushSync(()=>root.unmount());host.remove();};await window.__showMusicAudit('gender');return audit;
};
runRendererAudit(async()=>{
 const result={};
 for(const [width,height,zoom] of [[1264,781,1],[1024,720,1.25]]){
  pointerZoom=zoom;await auditBridge().viewport({width,height,zoom});await paint();
  const audit=await window.__runMusicAuthoringAudit();
  for(const [key,value] of Object.entries(audit))result[width+'x'+height+'@'+zoom+':'+key]=value;
  for(const state of ['gender','lyrics','cover-empty','cover-ready']){
   await window.__showMusicAudit(state);await paint();await auditBridge().capture(state+'-'+width+'-'+Math.round(zoom*100));await escape();
  }
  window.__disposeMusicAudit();await paint();
 }
 return result;
});
`

describe('Music authoring UI', () => {
  it('supports gender selection, guided actions and reference prerequisites', async () => {
    const { result: audit } = await runElectronRendererAudit<SettingsLoadAudit>({
      label: 'music-authoring-native',
      module: browserAuditModule,
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
      width: 1264,
      height: 781,
    })
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(40)
  }, 90_000)
})
