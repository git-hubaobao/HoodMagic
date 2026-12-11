import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('shows bilingual business tool families and states while retaining exact tool identity outside visible text', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-localized-tool-summary', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1000, height: 800, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeToolSummary} from '/src/renderer/src/features/creative/CreativeToolSummary.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const families=[['project_document','项目文档','Project document'],['project_context_page','项目操作','Project action'],['harness_delegate','协作任务','Agent task'],['request_decision','项目决定','Project decision'],['read_decision','项目决定','Project decision'],['canvas_apply','画板操作','Canvas action'],['chat_text_write','Chat 文本','Chat text'],['chat_audio_generate','Chat 音频','Chat audio'],['chat_image_read','Chat 图片','Chat image'],['chat_video_cancel','Chat 视频','Chat video'],['chat_media_save_draft','Chat 媒体','Chat media'],['chat_result_to_canvas','聊天作品操作','Chat content action'],['generation_read','媒体生成','Media generation'],['delivery_collect','原任务交付核对','Original delivery check'],['storyboard_attach_library','分镜操作','Storyboard action'],['director_render','导演台操作','Director action'],['animation_restore','动画操作','Animation action'],['library_prepare_asset','素材操作','Asset action'],['template_save_commit','模板操作','Template action'],['models_available','可用模型','Available models'],['skill_abcdef0123456789_abcdef012345','技能扩展','Skill extension'],['ext_abcdef0123456789_abcdef012345_read_remote','扩展工具','Extension tool'],['unregistered_private_wire_tool','业务操作','Project action']];
const states=[['waiting_tool','工具执行中','Running tool'],['completed','已完成','Completed'],['reconciliation_required','需要核对','Needs reconciliation'],['waiting_media','等待媒体生成','Waiting for media']];
const exact={kind:'document',id:'real-original-document',revision:7},calls=[],opened=[];
const api={creative:async request=>{calls.push(structuredClone(request));check(request.type==='artifactPresentation'&&request.projectId==='P'&&request.refs.length===1&&JSON.stringify(request.refs[0])===JSON.stringify(exact),'Presentation keeps the exact Main-owned target');return{result:[{ref:exact,title:'Actual readable document',state:'available',openable:true,readOnly:false,sourceRevision:7}]}}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-messages';host.style.cssText='max-width:800px;height:100vh;margin:auto';const root=createRoot(host);
const render=(language,tool,state,refs=[])=>flushSync(()=>root.render(h(CreativeToolSummary,{event:{type:'tool_summary',projectId:'P',sessionId:'A',turnId:'turn-original',partId:'operation-original',sequence:1,tool,state,messageZh:'已授权的作品操作',messageEn:'Authorized work action',targetRefs:refs},finalTargets:[exact],api,language,onOpen:(...args)=>opened.push(args)})));
runRendererAudit(async()=>{
 const observations=[];
 for(const language of ['zh','en'])for(const [tool,zh,en]of families)for(const [state,zhState,enState]of states){
  render(language,tool,state);await paint();const details=host.querySelector('details'),label=details.querySelector('small').textContent;
  check(label===(language==='zh'?zh:en)+' · '+(language==='zh'?zhState:enState),'Visible business label/state must match language for '+tool+'/'+state+'/'+language);
  check(details.dataset.toolId===tool&&details.dataset.sessionId==='A'&&details.dataset.turnId==='turn-original'&&details.dataset.partId==='operation-original','Tool projection preserves exact diagnostic/session/turn/operation identity');
  check(!details.textContent.includes(tool),'Raw tool ID must not be visible or substitute for a business label');
  observations.push({language,tool,state,label});
 }
 render('en','project_document','completed',[exact]);await click(host.querySelector('summary'));await wait(()=>host.querySelector('.creative-artifact-locator')?.dataset.artifactState==='available','exact compact document');
 check(host.querySelectorAll('.creative-artifact-card').length===0&&host.querySelectorAll('.creative-artifact-locator').length===1,'Localization must preserve exact final-card compaction');await click(host.querySelector('.creative-artifact-locator button'));
 check(JSON.stringify(opened)===JSON.stringify([['document','real-original-document','P',exact]]),'Localized tool opens the same exact original');
 render('zh','project_document','completed',[exact]);await paint();check(host.querySelector('details').open&&host.querySelector('.creative-artifact-locator'),'Language switch retains expanded native target');
 check(host.querySelector('small').textContent==='项目文档 · 已完成','Chinese switch replaces the business label and state together');await auditBridge().capture('localized-business-tool-and-exact-native-locator');
 check(calls.every(request=>request.type==='artifactPresentation'),'Rendering/localization never submits or mutates work');root.unmount();return{registeredFamilyLabels:true,bilingualStates:true,unknownReadableFallback:true,rawToolIdNotVisible:true,toolIdentityRetained:true,exactCompactLocatorRetained:true,exactNativeOpen:true,expandedLocaleSwitch:true,readOnlyProjection:true,observations,boundary:'Production Renderer component/CSS in isolated Electron with controlled artifactPresentation API; no packaged Main/runtime/provider or physical App navigation claim.'};
});`,
  })
  expect(result).toMatchObject({ registeredFamilyLabels: true, bilingualStates: true, unknownReadableFallback: true, rawToolIdNotVisible: true, toolIdentityRetained: true, exactCompactLocatorRetained: true, exactNativeOpen: true, expandedLocaleSwitch: true, readOnlyProjection: true })
}, 50_000)
