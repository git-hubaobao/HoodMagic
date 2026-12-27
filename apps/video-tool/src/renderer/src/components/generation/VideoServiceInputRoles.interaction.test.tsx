import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it.each(['zh', 'en'] as const)(
  'requires explicit %s VACE and Wan roles without hidden calls or lost intent',
  async (language) => {
    const { result } = await runElectronRendererAudit<{ vace: boolean; wan: boolean; retained: boolean }>({
      label: `provider-video-input-roles-${language}`,
      width: 1000,
      height: 1000,
      graphics: 'warp',
      timeoutMs: 60000,
      module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/components/generation/video-service-parameters.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {VaceVideoControls} from '/src/renderer/src/components/generation/VaceVideoControls.tsx';
import {WanReferenceControls} from '/src/renderer/src/components/generation/WanReferenceControls.tsx';
import {videoParameterCapabilitiesForInputs,projectVideoParameters} from '/src/renderer/src/components/generation/videoParameterProjection.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const zh=${JSON.stringify(language)}==='zh';let vace,wan,changes=0;
const refs=[{kind:'video',label:'Source clip'},{kind:'image',label:'Frame A'},{kind:'image',label:'Subject B'},{kind:'audio',label:'Reference voice'}];
function Harness(){const[v,setV]=useState(),[w,setW]=useState({}),[mode,setMode]=useState('extend');vace=v;wan=w;return h('main',{style:{padding:'24px',width:'440px',maxWidth:'100vw',boxSizing:'border-box'}},h(VaceVideoControls,{value:v,mode,references:refs.slice(0,2),chinese:zh,onChange:n=>{changes++;setV(n)}}),h('button',{onClick:()=>setMode('edit')},'Switch operation'),h('hr'),h(WanReferenceControls,{value:w,references:refs,chinese:zh,onChange:n=>{changes++;setW(n)}}))}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(Harness));
async function click(e){check(e&&!e.disabled,'click target');e.scrollIntoView({block:'nearest'});await paint();const r=e.getBoundingClientRect();check(e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'target covered');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function choose(label,value){const trigger=document.querySelector('button[aria-label="'+label+'"]');await click(trigger);await wait(()=>!!document.querySelector('[role="option"][data-value="'+value+'"]'),'option');await click(document.querySelector('[role="option"][data-value="'+value+'"]'));check(!document.querySelector('[role=listbox]')&&document.activeElement===trigger&&trigger.getAttribute('aria-expanded')==='false','Selection must close the list and return focus')}
runRendererAudit(async()=>{await wait(()=>document.querySelector('button[aria-label="'+(zh?'视频处理功能':'Video processing function')+'"]'),'ready');check(changes===0&&!vace&&Object.keys(wan).length===0,'opening changed intent');
await choose(zh?'视频处理功能':'Video processing function','video_extension');await choose(zh?'视频角色 1':'Video role 1','first_clip');await choose(zh?'图片帧角色 1':'Image frame role 1','first_frame');check(vace.extensionMedia[0].referenceIndex===0&&vace.extensionFrames[0].referenceIndex===0,'typed input roles absent');
const saved=JSON.stringify(vace);await click([...document.querySelectorAll('button')].find(e=>e.textContent==='Switch operation'));check(JSON.stringify(vace)===saved,'mode switch discarded intent');
await choose(zh?'视频处理功能':'Video processing function','video_repainting');check(vace.extensionMedia.length===1,'function selection silently cleared fields');await click([...document.querySelectorAll('button')].find(e=>e.textContent===(zh?'清除不兼容字段':'Remove incompatible fields')));await choose(zh?'控制条件':'Control condition','depth');check(JSON.stringify(vace)===JSON.stringify({function:'video_repainting',controlCondition:'depth'}),'explicit cleanup incorrect');
await choose(zh?'可选首帧':'Optional first frame','0');await choose(zh?'音色主体 1':'Voice subject 1','image:1');check(wan.firstFrameImageIndex===0&&wan.voices[0].referenceIndex===1&&wan.voices[0].audioIndex===0,'Wan mapping incorrect');
const caps={parameterPolicies:{reference:{bailianParameters:['reference'],specializedParameters:[],preferredInputLibrary:'public_url',ratioSource:'user',resolutionSource:'user',durationSource:'user'}},supportedRatios:['16:9']};const values={aspectRatio:'16:9',resolution:'720p',duration:5};const projected=projectVideoParameters(values,videoParameterCapabilitiesForInputs(caps,'reference',{bailian:{reference:wan}}),'reference');check(projected.ratioFromInput&&values.aspectRatio==='16:9'&&caps.parameterPolicies.reference.ratioSource==='user','ratio preference mutated');
await auditBridge().capture('explicit-vace-and-wan-input-roles');
for(const theme of ['dark','light'])for(const viewport of [{width:1000,height:1000,zoom:1},{width:640,height:800,zoom:1},{width:640,height:800,zoom:1.5}]){document.documentElement.dataset.theme=theme;await auditBridge().viewport(viewport);await paint();for(const field of document.querySelectorAll('input,.form-select')){const r=field.getBoundingClientRect();check(r.width>0&&r.left>=0&&r.right<=innerWidth+1,'service field horizontal overflow')}check(JSON.stringify(vace)===JSON.stringify({function:'video_repainting',controlCondition:'depth'})&&wan.voices[0].referenceIndex===1,'theme or zoom mutated intent');await auditBridge().capture('roles-'+theme+'-'+viewport.width+'-'+Math.round(viewport.zoom*100))}
return {vace:true,wan:true,retained:true}});`,
    })
    expect(result).toEqual({ vace: true, wan: true, retained: true })
  },
  90000,
)
