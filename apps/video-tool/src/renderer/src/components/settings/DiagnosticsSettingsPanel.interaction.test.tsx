import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {DiagnosticsSettingsPanel} from '/src/renderer/src/components/settings/DiagnosticsSettingsPanel.tsx';
import {diagnosticsUiFixture} from '/src/renderer/src/components/settings/DiagnosticsSettingsPanel.test-support.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='height:100dvh;overflow:auto;padding:20px;box-sizing:border-box;background:var(--surface-app)';document.body.append(host);const root=createRoot(host);
const errors=[],toasts=[];let calls=0,failRefresh=false,exportKind='cancelled',release,delay=false;
const api={async getDiagnosticSnapshot(){calls++;if(delay)await new Promise(resolve=>release=resolve);if(failRefresh)throw new Error('Fixture failed');return diagnosticsUiFixture()},async exportDiagnosticBundle(){if(exportKind==='failed')throw new Error('Fixture export failed');return exportKind==='cancelled'?{cancelled:true}:{cancelled:false,path:'test-owned.zip',includedFiles:1,excludedFiles:0,findings:0}}};
const render=async(language='zh')=>{flushSync(()=>root.render(h(DiagnosticsSettingsPanel,{api,language,onError:value=>errors.push(value),onToast:value=>toasts.push(value)})));await paint()};
async function click(element){element.scrollIntoView({block:'center'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Diagnostic target occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
const ready=()=>wait(()=>visible('.diagnostics-connections li')&&visible('.diagnostics-settings')?.getAttribute('aria-busy')==='false','diagnostics snapshot');
runRendererAudit(async()=>{
 await render();await ready();check(calls===1,'Refresh loop on parent callback identity');check(document.querySelectorAll('.diagnostics-connections li').length===2,'Named connections are not distinct rows');
 check(document.body.innerText.includes('暂无样本')&&!document.body.innerText.includes('0 ms avg'),'No-sample metrics imply measured speed');
 await click(visible('.diagnostics-details summary'));const rows=document.querySelectorAll('.diagnostics-latency tbody tr');check(rows[0].textContent.includes('暂无样本'),'Empty latency not labelled');check(rows[4].cells[2].textContent==='0','Measured zero became unavailable');
 await click(document.querySelectorAll('.diagnostics-details summary')[1]);check(document.body.innerText.includes('不能判断是否正常'),'Unexposed circuit implies health');check(document.body.innerText.includes('未完成检查'),'Unavailable integrity treated as OK');
 for(const language of ['zh','en'])for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await render(language);for(const zoom of [1,1.25,1.5]){await auditBridge().viewport({width:980,height:640,zoom});await paint();check(document.body.scrollWidth<=innerWidth+1,'Diagnostics widened the document');check(visible('.diagnostics-settings').scrollWidth<=visible('.diagnostics-settings').clientWidth+1,'Diagnostics horizontal overflow');await auditBridge().capture('diagnostics-'+language+'-'+theme+'-'+Math.round(zoom*100));}}
 await auditBridge().viewport({width:1264,height:781,zoom:1});await render('zh');delay=true;await click(button('刷新诊断信息'));check(button('刷新诊断信息').disabled&&button('导出诊断包').disabled,'Refresh/export race is possible');check(visible('.diagnostics-settings').getAttribute('aria-busy')==='true','Missing busy status');failRefresh=true;release();await wait(()=>visible('[role=alert]'),'refresh failure');check(document.body.innerText.includes('上次采集结果'),'Stale snapshot is not identified');check(errors.length===0,'Local refresh failure leaked to global error notifications');
 delay=false;failRefresh=false;await click(button('刷新诊断信息'));await ready();check(!visible('[role=alert]',host)&&!document.body.innerText.includes('上次采集结果'),'Successful refresh did not clear the local error');await auditBridge().capture('diagnostics-local-error-cleared');await click(button('导出诊断包'));check(toasts.length===0&&document.body.innerText.includes('已取消导出'),'Cancelled export reported success');exportKind='success';await click(button('导出诊断包'));check(toasts.length===0&&document.body.innerText.includes('诊断包已保存到所选位置。'),'Export did not confirm the local result');exportKind='failed';await click(button('导出诊断包'));await wait(()=>visible('[role=alert]',host),'local export failure');check(visible('[role=alert]',host).textContent.includes('诊断包导出失败'),'Export failure not shown locally');check(errors.length===0,'Local export failure leaked to global error notifications');exportKind='success';await click(button('导出诊断包'));check(!visible('[role=alert]',host)&&toasts.length===0&&document.body.innerText.includes('诊断包已保存到所选位置。'),'Successful export retry did not clear local error quietly');
 delay=true;await click(button('刷新诊断信息'));const before=errors.length;flushSync(()=>root.render(null));failRefresh=true;release();await paint();await paint();check(errors.length===before,'Late callback reported on a closed settings panel');delay=false;failRefresh=true;await render();await wait(()=>visible('[role=alert]',host),'initial load failure');check(!visible('.diagnostics-connections',host)&&errors.length===0,'Initial diagnostics failure leaked globally or displayed a stale snapshot');failRefresh=false;await click(button('刷新诊断信息'));await ready();check(!visible('[role=alert]',host),'Retry did not clear initial load error');check(errors.length===0,'Diagnostics errors polluted the global notification channel');
 return{zeroSamples:true,unknownHealth:true,namedConnections:2,realMouse:true,localRefreshFailure:true,localExportFailure:true,globalErrors:errors.length,successfulRefreshClearsError:true,initialLoadRetry:true,cancelledExport:true,lateCallbackIgnored:true,providerCalls:0};
});
`
describe('diagnostics real Renderer controls with synthetic local snapshots', () => {
  it('keeps zero/unknown semantics and owns async refresh/export across themes, languages and scale', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'diagnostics-ui-678', module, width: 1264, height: 781, evidenceDirectory: 'ui-optimization', timeoutMs: 120_000,
    })
    expect(result).toMatchObject({ zeroSamples: true, unknownHealth: true, namedConnections: 2, realMouse: true, cancelledExport: true, lateCallbackIgnored: true, globalErrors: 0, successfulRefreshClearsError: true, localRefreshFailure: true, localExportFailure: true, initialLoadRetry: true, providerCalls: 0 })
  }, 150_000)
})
