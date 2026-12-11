import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createAudioAssetWaveformSource } from '../../../../main/features/generation/audio/AudioAssetWaveformSource'
import { AudioWaveformService } from '../../../../main/features/generation/audio/AudioWaveformService'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,applyNodeChanges} from '@xyflow/react';
import {createCanvasPrimaryWorkflow} from '@hoodmagic/video-core';
import {AudioAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {AudioGenerationWorkflowNode,AudioWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasPortCreateMenu} from '/src/renderer/src/components/workflow/CanvasPortCreateMenu.tsx';
import {portCreateOptionsFor,portCreateDisabledReasonsFor} from '/src/renderer/src/workflow/canvasCommandModel.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
const requests=[];
window.videoTool={getAudioWaveform:async source=>{
 requests.push(source);
 const response=await fetch('/__owned-main',{method:'POST',headers:{'content-type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify(source)});
 const payload=await response.json();if(!payload.ok)throw Error(payload.error);return payload.result;
}};
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='position:fixed;inset:0';document.body.append(host);
const menuHost=document.createElement('div');host.append(menuHost);const menuRoot=createRoot(menuHost);
const initial={...createCanvasPrimaryWorkflow('audio-player-unification','2026-10-23T00:00:00.000Z'),nodes:[
 {id:'audio-asset',type:'audio_asset',position:{x:70,y:190},data:{assetId:'asset-one',assetUrl:'hoodmagic-media://artifact/source-one',name:'Original audio',namespace:'hoodmagic',status:'Active'}},
 {id:'audio-generator',type:'audio_generation',position:{x:430,y:190},data:{label:'Generated audio',modelConfigId:'fixture-audio',prompt:''}}
],edges:[]};
const artifact={id:'generated-one',runId:'run-one',nodeId:'audio-generator',workflowId:initial.id,mediaKind:'audio',availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-media://artifact/generated-one'},metadata:{durationMs:4000,format:'wav'}};
const views=new Map([['audio-generator',{runs:[],artifacts:[artifact],selection:{artifactId:artifact.id,runId:artifact.runId,availability:'available'},activeArtifact:artifact}]]);
let live,replace,flow,setLanguage,picked;
function Graph(){
 const [workflow,setWorkflow]=useState(initial),[language,languageSetter]=useState('en');live=workflow;replace=setWorkflow;setLanguage=languageSetter;
 const actions={language,workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{throw Error('Generation is forbidden')},getRunDisabledReason:()=>undefined,onOpenAssetPicker:(id,media)=>{picked={id,media}},onUploadAssetFiles:()=>{},onBindAsset:()=>{}};
 const audio={views,enabled:true,modelOptions:[],onUpdate:()=>{},onCancel:()=>{},onRetry:()=>{}};
 return h(AudioWorkflowNodeActionsProvider,{value:audio},h(WorkflowNodeActionsProvider,{value:actions},h('section',{className:'canvas-stage',style:{position:'absolute',inset:0}},h(ReactFlow,{nodeTypes:{audio_asset:AudioAssetWorkflowNode,audio_generation:AudioGenerationWorkflowNode},nodes:workflow.nodes,edges:[],onNodesChange:changes=>setWorkflow(current=>({...current,nodes:applyNodeChanges(changes,current.nodes)})),onInit:api=>flow=api,defaultViewport:{x:0,y:0,zoom:1},panOnDrag:false}))));
}
const root=createRoot(host.appendChild(document.createElement('div')));root.render(h(Graph));
const card=id=>host.querySelector('.react-flow__node[data-id="'+id+'"]');
let inputZoom=1;
const input=event=>auditBridge().input('x' in event?{...event,x:event.x*inputZoom,y:event.y*inputZoom}:event);
const click=async element=>{const r=element.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;await input({type:'mouseMove',x,y});await input({type:'mouseDown',x,y,button:'left',clickCount:1});await input({type:'mouseUp',x,y,button:'left',clickCount:1});await paint();};
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint();};
runRendererAudit(async()=>{
 await wait(()=>flow&&host.querySelectorAll('.compact-audio-player__wave[data-ready=true]').length===2,'two Main-derived waveforms',15000);
 const asset=()=>card('audio-asset'),generated=card('audio-generator');
 await wait(()=>asset().querySelector('audio')?.readyState>=1&&generated.querySelector('audio')?.readyState>=1,'native WAV metadata');
 check(!host.querySelector('audio[controls]'),'Both audio nodes use shared custom playback controls');
 const size=element=>{const r=element.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]};
 check(JSON.stringify(size(asset().querySelector('article')))===JSON.stringify(size(generated.querySelector('article'))),'Audio assets and generated audio use the same geometry');
 check(requests.some(source=>source.kind==='asset'&&source.assetId==='asset-one')&&requests.includes('generated-one'),'Main receives asset identity and unchanged generated artifact identity');
 const media=asset().querySelector('audio');
 await click(asset().querySelector('button[aria-label=Play]'));await wait(()=>!media.paused&&media.currentTime>0,'native original playback');
 await click(asset().querySelector('button[aria-label=Pause]'));check(media.paused,'Native pause');
 const before=live.nodes.find(node=>node.id==='audio-asset').position;
 const seek=asset().querySelector('input[aria-label="Playback position"]');await wait(()=>media.readyState===4,'full original audio buffering');await click(seek);seek.focus();await key('End');await key('Left');
 check(media.currentTime>1,'Native seek updates the original media '+JSON.stringify({time:media.currentTime,duration:media.duration,ready:media.readyState,seekable:Array.from({length:media.seekable.length},(_,i)=>[media.seekable.start(i),media.seekable.end(i)]),range:seek.value,max:seek.max,disabled:seek.disabled,active:document.activeElement?.outerHTML,paused:media.paused,connected:media.isConnected,current:asset().querySelector('audio')===media,source:media.currentSrc}));check(JSON.stringify(live.nodes.find(node=>node.id==='audio-asset').position)===JSON.stringify(before),'Playback controls do not drag the node');
 const drag=asset().querySelector('.compact-audio-player__time').getBoundingClientRect(),x=drag.left+15,y=drag.top+drag.height/2;
 await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left',clickCount:1});for(let step=1;step<=5;step++)await auditBridge().input({type:'mouseMove',x:x+step*12,y:y+step*5,modifiers:['leftButtonDown']});await auditBridge().input({type:'mouseUp',x:x+60,y:y+25,button:'left',clickCount:1});await paint();
 check(live.nodes.find(node=>node.id==='audio-asset').position.x>before.x+40,'Waveform/time body preserves native node dragging');
 check(asset().querySelectorAll('.react-flow__handle.target').length===0&&asset().querySelectorAll('.react-flow__handle.source').length===1,'Asset keeps its output-only port');
 const replaceButton=asset().querySelector('.workflow-asset-replace button');check(replaceButton&&!replaceButton.disabled,'Replacement remains available');await click(replaceButton);await wait(()=>document.querySelector('.node-upload-menu'),'Replacement menu');await click([...document.querySelectorAll('.node-upload-menu button')].find(button=>button.title==='Library'));check(picked?.id==='audio-asset'&&picked.media==='Audio','Replacement picker targets the original audio node');
 const records=[];
 for(const theme of ['dark','light'])for(const language of ['en','zh'])for(const zoom of [1,1.25]){
  document.documentElement.dataset.theme=theme;setLanguage(language);await auditBridge().viewport({width:1100,height:740,zoom});inputZoom=zoom;await flow.setViewport({x:0,y:0,zoom:.85});await paint();
  for(const element of asset().querySelectorAll('.compact-audio-player button,.compact-audio-player input'))assertWithinViewport(element,'Audio control');
  const surface=asset().querySelector('article').getBoundingClientRect(),button=asset().querySelector('.workflow-asset-replace button'),buttonBox=button.getBoundingClientRect();
  check(buttonBox.left>=surface.left&&buttonBox.top>=surface.top&&buttonBox.right<=surface.right&&buttonBox.bottom<=surface.bottom,'Replace is fully inside the audio card');
  for(const element of asset().querySelectorAll('.compact-audio-player button,.compact-audio-player input,.compact-audio-player__wave,.compact-audio-player__time')){
   const box=element.getBoundingClientRect();check(box.left>=surface.left-.5&&box.top>=surface.top-.5&&box.right<=surface.right+.5&&box.bottom<=surface.bottom+.5,'Playback content stays within audio card');
   check(box.right<=buttonBox.left||box.left>=buttonBox.right||box.bottom<=buttonBox.top||box.top>=buttonBox.bottom,'Replace does not obscure playback or waveform');
  }
  await input({type:'mouseMove',x:buttonBox.left+buttonBox.width/2,y:buttonBox.top+buttonBox.height/2});await paint();await Promise.all(button.getAnimations().map(animation=>animation.finished.catch(()=>{})));
  check(button.matches(':hover')&&getComputedStyle(button).backgroundColor!=='rgba(0, 0, 0, 0)','Native replacement hover is visible '+JSON.stringify({theme,language,zoom,hover:button.matches(':hover'),background:getComputedStyle(button).backgroundColor}));
  const position=JSON.stringify(live.nodes.find(node=>node.id==='audio-asset').position),current=asset().querySelector('audio'),range=asset().querySelector('input[type=range]');
  await click(range);range.focus();await key('Home');await key('Right');await click(asset().querySelector('.compact-audio-player__play'));await wait(()=>!current.paused&&current.currentTime>0,'scaled native playback');await click(asset().querySelector('.compact-audio-player__play'));check(current.paused,'Scaled native pause');
  check(JSON.stringify(live.nodes.find(node=>node.id==='audio-asset').position)===position,'Scaled playback remains isolated from node drag');
  await input({type:'mouseMove',x:buttonBox.left+buttonBox.width/2,y:buttonBox.top+buttonBox.height/2});await paint();await Promise.all(button.getAnimations().map(animation=>animation.finished.catch(()=>{})));
  await auditBridge().capture('audio-asset-'+theme+'-'+language+'-'+(zoom===1?'100':'125'));records.push({theme,language,zoom,replaceContained:true,controlsUnobscured:true,nativeHover:true,nativePlayback:true});
 }
 const scaledBefore=live.nodes.find(node=>node.id==='audio-asset').position,scaledDrag=asset().querySelector('.compact-audio-player__time').getBoundingClientRect(),scaledX=scaledDrag.left+15,scaledY=scaledDrag.top+scaledDrag.height/2;
 await input({type:'mouseMove',x:scaledX,y:scaledY});await input({type:'mouseDown',x:scaledX,y:scaledY,button:'left',clickCount:1});for(let step=1;step<=5;step++)await input({type:'mouseMove',x:scaledX+step*8,y:scaledY+step*3,modifiers:['leftButtonDown']});await input({type:'mouseUp',x:scaledX+40,y:scaledY+15,button:'left',clickCount:1});await paint();
 check(live.nodes.find(node=>node.id==='audio-asset').position.x>scaledBefore.x+30,'Native node dragging also works at 125 percent');
 const originalMedia=asset().querySelector('audio');replace(current=>({...current,nodes:current.nodes.map(node=>node.id==='audio-asset'?{...node,data:{...node.data,assetId:'asset-two',assetUrl:'hoodmagic-media://artifact/source-two'}}:node)}));await paint();
 await wait(()=>asset().querySelector('.compact-audio-player__wave[data-ready=true]')&&asset().querySelector('audio')?.readyState>=1&&requests.some(source=>source.kind==='asset'&&source.assetId==='asset-two'),'replacement Main waveform');
 check(originalMedia.paused&&!originalMedia.hasAttribute('src'),'Replacement disposes original playback');
 const image={id:'image-source',type:'image_asset',position:{x:0,y:0},data:{}};const catalog={schemaVersion:1,models:[],defaults:{},retiredModels:[]};const disabledReasons=portCreateDisabledReasonsFor(image,'source',{catalog},'zh');
 menuRoot.render(h(CanvasPortCreateMenu,{language:'zh',options:portCreateOptionsFor(image,'source',{catalog}),disabledReasons,state:{originNodeId:image.id,handleType:'source',clientPoint:{x:650,y:430},flowPoint:{x:0,y:0}},stageElement:host,onSelect:()=>{},onClose:()=>{}}));await paint();
 const buttons=[...host.querySelectorAll('[role=menuitem]')];check(buttons.map(button=>button.querySelector('strong').textContent).join('|')==='图片生成|图片编辑|视频生成|文本生成','Ordered image output actions');check(buttons[3].disabled&&buttons[3].title===disabledReasons.text,'Text action has an explicit disabled reason');buttons[2].focus();await key('Down');check(document.activeElement===buttons[0],'Native keyboard skips disabled text action');await auditBridge().capture('image-port-ordered-disabled');
 const finalMedia=[...host.querySelectorAll('audio')];root.unmount();menuRoot.unmount();await paint();check(finalMedia.every(audio=>audio.paused&&!audio.hasAttribute('src')),'Unmount releases all media');
 return {records,nativePlayback:true,nativeSeek:true,nodeDragging:true,nativeDrag125:true,exactAssetWaveforms:true,artifactWaveformPreserved:true,replacement:true,outputOnly:true,imageMenu:true};
});
`

describe('unified audio asset UI in the actual Electron renderer', () => {
  it('plays Main-verified originals and keeps drag, replacement and ordered image menus usable', async () => {
    const root = fileURLToPath(new URL('../../../../../../../tmp/audio-asset-ui/', import.meta.url))
    await mkdir(root, { recursive: true }); const directory = await mkdtemp(join(root, 'fixture-'))
    try {
      const originals = new Map<string, { filePath: string; contentHash: string; sizeBytes: number }>()
      for (const [id, frequency] of [['asset-one', 440], ['asset-two', 880]] as const) {
        const pcm = 64000, bytes = Buffer.alloc(44 + pcm), filePath = join(directory, `${id}.wav`)
        bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + pcm, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(pcm, 40)
        for (let index = 0; index < 32000; index++) bytes.writeInt16LE(Math.round(Math.sin(index * frequency * Math.PI * 2 / 8000) * 16000), 44 + index * 2)
        await writeFile(filePath, bytes); originals.set(id, { filePath, sizeBytes: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex') })
      }
      const resolve = createAudioAssetWaveformSource(async id => { const source = originals.get(id); return source ? { mediaKind: 'audio', mimeType: 'audio/wav', ...source } : undefined })
      const waveforms = new AudioWaveformService()
      const result = await runElectronRendererAudit<Record<string, unknown>>({ label: 'audio-asset-player', module, width: 1100, height: 740, graphics: 'warp', timeoutMs: 80000,
        evidenceDirectory: 'ui-refinement-2026-10-23/agent-a',
        mediaFixtures: { 'hoodmagic-media://artifact/source-one': { filePath: originals.get('asset-one')!.filePath, mimeType: 'audio/wav' }, 'hoodmagic-media://artifact/source-two': { filePath: originals.get('asset-two')!.filePath, mimeType: 'audio/wav' }, 'hoodmagic-media://artifact/generated-one': { filePath: originals.get('asset-one')!.filePath, mimeType: 'audio/wav' } },
        mainBridge: async request => {
          const id = typeof request === 'object' && request !== null && (request as { kind?: string }).kind === 'asset' ? (request as { assetId: string }).assetId : request === 'generated-one' ? 'asset-one' : ''
          const original = await resolve(id); return original ? waveforms.get(original) : { status: 'unavailable' }
        },
      })
      expect(result.result).toMatchObject({ nativePlayback: true, nativeSeek: true, nodeDragging: true, nativeDrag125: true, exactAssetWaveforms: true, artifactWaveformPreserved: true, replacement: true, outputOnly: true, imageMenu: true })
      expect(result.result.records).toHaveLength(8)
    } finally { await rm(directory, { recursive: true, force: true }) }
  }, 90000)
})
