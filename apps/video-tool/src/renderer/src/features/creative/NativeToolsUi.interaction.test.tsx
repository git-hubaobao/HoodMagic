import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('edits text decisions and local MCP grants without replaying an uncertain configuration', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'native-tools-decisions-mcp', evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui', graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeDecisions} from '/src/renderer/src/features/creative/CreativeDecisions.tsx';
import {LocalNativeMcpSettings} from '/src/renderer/src/features/creative/LocalNativeMcpSettings.tsx';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as setValue,runRendererAudit,auditBridge,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='height:100vh;overflow:auto;padding:16px';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 let writes=0,inspects=0,refreshes=0;const requests=[],answers=[];
 for(const language of ['zh','en']){
  document.documentElement.dataset.theme=language==='zh'?'dark':'light';
  const question=language==='zh'?'你希望画面表达什么？':'What should the image express?';
  const documentRecord={kind:'document',id:'decision-'+language,projectId:'project-one',revision:1,value:{kind:'decision',status:'pending',question,choices:[],answerType:'text',maxLength:80,contractVersion:1,sessionId:'session-one'},createdAt:'2026-11-12',updatedAt:'2026-11-12'};
  const onAnswer=async input=>{answers.push(input);return{result:{...input,revision:2,status:'answered'}}};
  flushSync(()=>root.render(h(CreativeDecisions,{key:'decision-'+language,documents:[documentRecord],projectId:'project-one',language,onAnswer,onRevise:async()=>{},onResolveReview:async()=>{},onAnswered:async()=>{refreshes++}})));
  const field=host.querySelector('textarea');check(field&&field.maxLength===80,'Text decision uses bounded actual input');
  check(!host.querySelector('[role=combobox]'),'Text decision must not force a choice');
  const submit=button(language==='zh'?'提交决定':'Submit decision',host);check(submit.disabled,'Blank answer cannot submit');
  await setValue(field,language==='zh'?'产品在晨光中的质感':'The product texture in morning light');
  check(!submit.disabled,'Human text enables submit');await click(submit);await wait(()=>host.textContent.includes(language==='zh'?'已由你决定':'Answered by you'),'accepted text decision');
  check(answers.at(-1).expectedRevision===1,'Decision submits exact revision');check(refreshes===answers.length,'Accepted receipt refreshes without a new write');
 }
 for(const language of ['zh','en']){
  const status={enabled:false,listening:false,revision:0,port:32177,protocolVersion:'2025-11-25',authentication:'hoodmagic-local-token',clients:[]};let uncertainRequest;
  const api={creative:async request=>{requests.push(structuredClone(request));if(request.type==='localMcpStatus')return{result:{...status}};if(request.type==='localMcpConfigure'){writes++;uncertainRequest=request;status.enabled=true;status.listening=true;status.revision=1;status.endpoint='http://127.0.0.1:32177/mcp';throw Error('fixture lost acknowledgement')}if(request.type==='localMcpInspect'){inspects++;check(JSON.stringify(request.request)===JSON.stringify(uncertainRequest),'Read exact original request');return{result:{state:'committed',operationId:request.request.operationId,status:{...status}}}};throw Error('unexpected '+request.type)}};
  flushSync(()=>root.render(h(LocalNativeMcpSettings,{key:'mcp-'+language,api,language,projects:[{id:'project-one',value:{title:'Native fixture project',lifecycle:'active'}}]})));
  await wait(()=>host.querySelector('[data-native-mcp-state=disabled]'),'MCP defaults disabled');
  const enable=button(language==='zh'?'启用本机接口':'Enable local endpoint',host);await wait(()=>!enable.disabled,'MCP status has loaded');assertWithinViewport(enable,'Explicit endpoint enable');await click(enable);
  const inspect=await wait(()=>[...host.querySelectorAll('button')].find(x=>x.textContent===(language==='zh'?'读取原操作结果':'Read original operation result')),'unknown receipt control');
  check(button(language==='zh'?'启用本机接口':'Enable local endpoint',host).disabled,'Unknown prevents new configuration');
  const before=writes;await click(inspect);await wait(()=>!host.textContent.includes(language==='zh'?'回执待核对':'receipt needs checking'),'original receipt resolved');check(writes===before,'Readback does not replay mutation');
  check(host.querySelector('[data-native-mcp-state=listening]'),'Actual state after readback');
  await auditBridge().capture('mcp-settings-'+language);
 }
 check(answers.length===2&&writes===2&&inspects===2,'Both languages execute once per deliberate action');root.unmount();return{Passed:true,textDecisions:true,exactRevisions:true,bothLanguages:true,mcpDefaultClosed:true,unknownReadOnlyRecovery:true,mutationCount:writes,inspectionCount:inspects,evidence:'Production React components in isolated Electron with Main API fixture; not final production package, real model, or physical IME evidence'};
});`,
  })
  expect(result).toMatchObject({ Passed: true, textDecisions: true, bothLanguages: true, unknownReadOnlyRecovery: true, mutationCount: 2, inspectionCount: 2 })
}, 90_000)
