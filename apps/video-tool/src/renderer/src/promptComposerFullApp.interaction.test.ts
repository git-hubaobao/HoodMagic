import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

describe('unified prompt composers in the complete application', () => {
  it('keeps four Chat modes anchored through real mode changes and preference changes', async () => {
    const { result } = await runElectronRendererAudit<{ geometry: unknown[] }>({
      label: 'prompt-composer-fullapp',
      graphics: 'warp',
      width: 1264,
      height: 781,
      timeoutMs: 120_000,
      module: `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from '/src/renderer/src/App.tsx';
import {fixtureApi,fixtureControl,fixtureTasks,fixtureArtifacts} from '/src/renderer/src/uiOptimizationFixtures.ts';
import {realClick,viewport,bounds,bounded,settle,wheel,key,applyLightEnglishPreferences} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
fixtureTasks[0].result.artifactIds.push(fixtureArtifacts[1].id);fixtureTasks[0].request.count=2;fixtureArtifacts[1].taskId=fixtureTasks[0].id;fixtureArtifacts[1].outputIndex=1;fixtureTasks.splice(1,1);
let holdSave=false,releaseSave;const api=new Proxy(fixtureApi,{get(target,key){if(key==="saveChatAudioDraft")return async request=>{if(holdSave)await new Promise(resolve=>{releaseSave=resolve});return target.saveChatAudioDraft(request)};return target[key]}});Object.assign(window,{videoTool:api});
const host=document.createElement('div');host.id='root';document.body.append(host);createRoot(host).render(h(StrictMode,null,h(App)));
runRendererAudit(async()=>{
 await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'complete App');await settle();
 check(visible('.app-navigation-rail')&&visible('.workbench-task-panel')&&visible('.workspace .view-stage'),'actual application shell missing');
 const geometry=[];
 async function measure(mode){
  await paint();await settle();
  const card=visible('.dream-composer-card'),send=card?.querySelector('.media-composer__send, .chat-audio-submit');
  check(card&&send,'composer or submit missing in '+mode);bounded(card,mode+' editor');bounded(send,mode+' submit');
  check(card.scrollWidth<=card.clientWidth+1,'composer overflow in '+mode);
  check(document.documentElement.scrollWidth<=innerWidth+1,'page horizontal overflow');
  const row={mode,viewport:[innerWidth,innerHeight],card:bounds(card),send:bounds(send),font:getComputedStyle(card.querySelector("textarea,[contenteditable]")).font};geometry.push(row);
  if(!mode.includes('responsive')||mode==='music-responsive')await auditBridge().capture('chat-'+mode+'-'+geometry.length);return row;
 }
 async function selectOwnedOption(trigger,label){
  check(trigger,'selection trigger missing for '+label);await realClick(trigger);
  const listId=trigger.getAttribute('aria-controls');check(listId,'selection has no owned listbox');
  const menu=await wait(()=>document.getElementById(listId),'owned listbox for '+label);await realClick(button(label,menu));await paint();
  // Value menus deliberately remain open for consecutive changes. Close the
  // selected menu explicitly before measuring or using another trigger.
  if(document.getElementById(listId)){await key('Escape');await wait(()=>!document.getElementById(listId),'selected menu closes on native Escape');}
 }
 async function selectMedia(label){
  const card=visible('.dream-composer-card');
  const trigger=[...card.querySelectorAll('button')].find(el=>el.getAttribute('aria-label')==='生成模式'||el.getAttribute('aria-label')?.startsWith('生成模式:'));
  await selectOwnedOption(trigger,label);
 }
 async function audioType(label){const trigger=[...visible('.dream-composer-card').querySelectorAll('button')].find(el=>el.getAttribute('aria-label')?.startsWith('音频生成:'));await selectOwnedOption(trigger,label);}
 async function model(label){const trigger=[...visible('.dream-composer-card').querySelectorAll('button')].find(el=>el.getAttribute('aria-label')?.startsWith('模型:'));await selectOwnedOption(trigger,label);}
 function same(base,rows){for(const row of rows){for(const property of ['x','width'])check(Math.abs(row.card[property]-base.card[property])<=2,'Chat column '+property+' differs: '+JSON.stringify({base,row}));check(row.font.includes('14px'),'Readable composer font lost');check(row.card.height>=120&&row.card.height<innerHeight*.65,'Composer exceeds available space: '+JSON.stringify(row));}}
 const image=await measure('image');
 check(document.querySelectorAll('[data-generation-source-id="ui-task-0"] .image-task-card__outputs > li').length===2,'complete App did not render both outputs');await wheel(visible('.dream-message-area'),1000);await settle();await auditBridge().capture('complete-app-two-image-results');
 await selectMedia('视频生成');await wait(()=>visible('.dream-composer-card[data-media-kind="video"]'),'video composer');const video=await measure('video');
 await selectMedia('音频生成');await wait(()=>visible('.chat-audio-writing textarea'),'speech loaded');await model('speech 本地模拟');const speech=await measure('speech');
 await audioType('音乐');await wait(()=>visible('textarea[aria-label="音乐描述"]'),'music composer');await model('music 本地模拟');const music=await measure('music');
 same(image,[video,speech,music]);
 holdSave=true;await setValue(visible('textarea[aria-label="音乐描述"]'),'音乐草稿独立保留');await wait(()=>releaseSave,'save started');const saving=await measure('music-saving');holdSave=false;releaseSave();await wait(()=>visible('.chat-audio-save-indicator')?.textContent.includes('已保存'),'draft saved');const saved=await measure('music-saved');same(music,[saving,saved]);
 for(const size of [[1024,768,1],[1440,900,1],[1264,781,1.25],[980,640,1.5]]){
  await viewport(...size);const m=await measure('music-responsive');await selectMedia('图片生成');const i=await measure('image-responsive');await selectMedia('视频生成');const v=await measure('video-responsive');await selectMedia('音频生成');await wait(()=>visible('textarea[aria-label="音乐描述"]'),'music restored');check(visible('textarea[aria-label="音乐描述"]').value==='音乐草稿独立保留','music draft leaked or lost');await audioType('语音');check(visible('textarea[aria-label="朗读内容"]').value==='','speech inherited music draft');const s=await measure('speech-responsive');same(i,[m,v,s]);await audioType('音乐');
 } await viewport(1264,781);
 await applyLightEnglishPreferences();
 await viewport(1264,781,1.25);await measure('music-light-english');
 check(fixtureControl.calls.every(value=>!/submit|generateAudio/i.test(value)),'generation was submitted');
 return{geometry,providerCalls:0,environment:'real Electron App, in-memory bridge and local media fixtures'};
});`,
    })
    expect(result.geometry).toHaveLength(23)
  }, 150_000)
})
