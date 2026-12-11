import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const auditModule = `
import { createElement as h, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasProjectExportButton } from '/src/renderer/src/features/projects/CanvasProjectExportButton.tsx';
import { ProjectTransferManager } from '/src/renderer/src/features/projects/ProjectTransferManager.tsx';
import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, clickAudit as click, setAuditValue as setValue, escapeAudit as escape, nextPaint as paint, assertWithinViewport, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';

const host = document.createElement('main'); host.style.cssText = 'padding:24px;min-height:100vh;background:var(--surface-app);color:var(--text-primary)'; document.body.append(host);
const root = createRoot(host);
const render = async (component) => { flushSync(() => root.render(h(StrictMode, null, component))); await paint(); };
const clear = async () => { flushSync(() => root.render(null)); await paint(); };
const records = async () => { const menu=visible('.project-command-menu');await click(button('导出记录',menu)); };
const copy = (value) => value === undefined ? undefined : structuredClone(value);
const dependencies = [{ id:'remote-original',kind:'remote_asset',label:'缺失的参考图 · 原件未包含',reason:'需要另行提供原件；不会在后台自动请求远程地址。',references:[{nodeId:'image-A',slot:'image-reference'}] }];
const bindings = [{ nodeId:'audio-A', mediaKind:'audio', providerLabel:'原供应商',modelLabel:'原音频模型',requiredCapabilities:['audio-generation'],operation:'tts' }];
const importedBase = { operationId:'',title:'片段工程 · 包含旧版结果与外部参考',nodeCount:6,resultCount:4,outputCount:5,originalCount:4,originalBytes:5242880,externalDependencies:dependencies,runtimeBindingHints:bindings,state:'inspected' };
const exportBase = { operationId:'',workspaceItemId:'canvas-A',graphRevision:7,title:'短片分镜 · 固定画板快照',format:'zip',snapshotCreatedAt:'2026-09-30T00:00:00.000Z',state:'captured',nodeCount:6,outputCount:5,fileCount:9,originalBytes:5242880,totalBytes:5250000,offlineComplete:false,externalDependencies:dependencies,runtimeBindingHints:bindings };
const exported = new Map(), imported = new Map(), pendingExports = new Map(), listeners = new Set();
let flushCalls=0, prepareCalls=0, exportCalls=0, inspectCalls=0, publishCalls=0, openCalls=0, refreshCalls=0, cancelCalls=0;
let flushFailure=true, revision=7, listFailure=false, gateFirstImportGet, releaseImportGet, publishGate, releasePublish, inspectGate, releaseInspect;
const requests = [];
const api = {
  onProjectTransferProgress(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  getCanvasProjectExport: async id => copy(exported.get(id)),
  listCanvasProjectExports: async () => [...exported.values()].map(copy),
  listPendingCanvasProjectExports: async () => [...pendingExports.values()].map(copy),
  prepareCanvasProjectExport: async request => { prepareCalls++; requests.push(copy(request)); const value={...copy(exportBase),...request,graphRevision:request.expectedRevision}; delete value.expectedRevision; exported.set(request.operationId,value); pendingExports.delete(request.operationId); throw Object.assign(new Error('Lost preflight acknowledgement'), {code:'project_preflight_reply_lost'}); },
  exportCanvasProject: async request => { exportCalls++; requests.push(copy(request)); const value=exported.get(request.operationId); check(value && request.expectedRevision===7, 'Export captured a newer graph'); if(exportCalls===1)return {cancelled:true}; value.state='completed'; throw Object.assign(new Error('Lost final acknowledgement'), {code:'project_reply_lost'}); },
  listCanvasProjectImports: async () => { if(listFailure)throw new Error('Injected list read failure'); return [...imported.values()].map(copy); },
  getCanvasProjectImport: async id => { if(gateFirstImportGet){gateFirstImportGet=false; await new Promise(resolve => releaseImportGet=resolve);} return copy(imported.get(id)); },
  inspectCanvasProject: async request => { inspectCalls++; if(inspectGate)await new Promise(resolve=>releaseInspect=resolve); const value={...copy(importedBase),operationId:request.operationId}; imported.set(request.operationId,value); return copy(value); },
  publishCanvasProject: async request => { publishCalls++; check(request.confirmedExternalDependencyIds===undefined,'Ordinary import must not claim separate missing-material consent'); const value=imported.get(request.operationId); if(publishGate)await new Promise(resolve=>releasePublish=resolve); value.state='published';value.published={workspaceItemId:'new-independent-canvas',workflowId:'workflow-new-independent-canvas-primary'}; throw Object.assign(new Error('Accepted, reply lost'),{code:'project_publish_reply_lost'}); },
  cancelProjectTransfer: async id => { cancelCalls++; pendingExports.delete(id); const e=exported.get(id),i=imported.get(id); if(e && e.state!=='completed')e.state='cancelled'; if(i && i.state!=='published')i.state='cancelled'; },
};
const flushWorkflow = async () => { flushCalls++; if(flushFailure)throw new Error('Injected unsaved Canvas'); return {id:'workflow-canvas-A-primary',projectId:'canvas-A',revision,nodes:[],edges:[]}; };
const onPublished = async () => {refreshCalls++; if(refreshCalls===1)throw new Error('Created but sidebar refresh failed');};
const onOpenCanvas = async id => {openCalls++;check(id==='new-independent-canvas','Opened another Canvas');if(openCalls===1)throw new Error('Unsaved current Canvas must block navigation');};

runRendererAudit(async () => {
  await render(h(CanvasProjectExportButton,{api,language:'zh',workspaceItemId:'canvas-A',flushWorkflow}));
  const exportOpener=button('导出画板工程');await click(exportOpener);
  await click(button('导出'));
  await wait(()=>visible('[role="alert"]'),'unsaved Canvas warning');
  check(prepareCalls===0,'Unsaved Canvas started an export');
  flushFailure=false;
  await click(button('导出'));
  await wait(()=>visible('[data-project-export]'),'recovered frozen preflight');
  check(prepareCalls===1 && flushCalls===2,'Preflight retry repeated its capture or skipped saving');
  revision=8;
  check(!visible('.project-transfer-consent input') && button('查看补齐原件方法'),'Partial export needs explicit actions, not a checkbox');
  for (const zoom of [1.25,1.5]) {
    await auditBridge().viewport({width:1360,height:900,zoom}); await paint();
    const panel=visible('.project-transfer-panel');assertWithinViewport(panel,'Project preflight at zoom '+zoom);
    panel.scrollTop=panel.scrollHeight;await paint();assertWithinViewport(button('导出'),'Export action at zoom '+zoom);
    await auditBridge().capture(zoom===1.25?'export-preflight-125':'export-preflight-150');
  }
  await click(button('导出'));
  await wait(()=>document.body.textContent.includes('已取消选择位置，快照仍保留。'),'destination cancellation');
  await wait(()=>!button('导出').disabled,'export button after cancelled picker');
  await click(button('导出'));
  await wait(()=>document.body.textContent.includes('工程已导出，1 项依赖待补齐'),'lost export acknowledgement recovery');
  check(exportCalls===2 && prepareCalls===1,'Export retry captured or wrote the snapshot twice');
  check(requests.every(request=>request.expectedRevision===7),'Accepted snapshot silently changed to the current revision');
  await escape();await wait(()=>!visible('.project-transfer-panel'),'export close');
  check(document.activeElement===exportOpener,'Export close did not restore focus');
  await clear();check(listeners.size===0,'Export progress listener leaked');

  await auditBridge().viewport({width:1360,height:900,zoom:1.25});
  await render(h(ProjectTransferManager,{api,language:'zh',onPublished,onOpenCanvas}));
  await click(visible('.canvas-project-menu>button'));await records();await wait(()=>visible('.project-transfer-records[aria-busy="false"]'),'project records');
  await click(button('选择工程包'));await wait(()=>visible('[data-project-import]'),'import inspection');
  check(!visible('.project-transfer-consent input') && button('查看补齐原件方法'),'Missing dependencies need explicit recovery actions');
  await setValue(visible('.project-transfer-name input'),'独立剪辑版本');
  await auditBridge().capture('project-import-preflight');
  publishGate=true;
  await click(button('打开'));await wait(()=>releasePublish,'publish request started');
  await escape();check(visible('[data-project-import]'),'Busy import dialog was dismissed before acknowledgement');
  releasePublish();publishGate=false;
  await wait(()=>visible('[data-project-import]')?.textContent.includes('独立画板已创建'),'published import after reply loss');
  await wait(()=>visible('[role="alert"]')?.textContent.includes('画板已经创建'),'separate sidebar refresh failure');
  check(publishCalls===1 && inspectCalls===1,'A refresh failure repeated project creation');
  check(![...document.querySelectorAll('button')].some(item=>item.getClientRects().length && item.textContent.trim()==='打开'),'Published import still offers duplicate creation');
  await click(button('打开画板'));await wait(()=>openCalls===1 && !button('打开画板').disabled,'blocked navigation released busy state');
  check(visible('[data-project-import]'),'Failed navigation dismissed the created-project acknowledgement');
  await click(button('打开画板'));await wait(()=>!visible('.project-transfer-panel'),'successful navigation closes transfer');
  await click(visible('.canvas-project-menu>button'));await records();await wait(()=>visible('.project-transfer-records[aria-busy="false"]'),'reopened project manager');
  check(!button('选择工程包').disabled,'Project manager remained busy after navigation');
  check(document.body.textContent.includes('已创建'),'Created project not recoverable from transfer records');
  await auditBridge().capture('project-transfer-records');
  await escape();listFailure=true;await click(visible('.canvas-project-menu>button'));await records();
  await wait(()=>visible('[role="alert"]')?.textContent.includes('导出记录暂时无法读取'),'read error instead of empty history');
  check(!document.body.textContent.includes('还没有导入记录'),'Read failure was presented as an empty import history');
  listFailure=false;await click(button('导出记录',visible('.project-transfer-error')));await wait(()=>!visible('[role="alert"]'),'record read retry');
  await escape();await clear();check(listeners.size===0,'Manager listener leaked');

  // Cancelling while the preliminary receipt query is pending must not open a
  // native file picker when that older query later resolves.
  await render(h(ProjectTransferManager,{api,language:'zh',onPublished,onOpenCanvas}));
  await click(visible('.canvas-project-menu>button'));await records();await wait(()=>visible('.project-transfer-records[aria-busy="false"]'),'receipt-race manager');
  gateFirstImportGet=true;const beforeInspect=inspectCalls;
  await click(button('选择工程包'));await wait(()=>releaseImportGet,'pending preliminary receipt read');
  await click(button('取消操作'));releaseImportGet();
  await wait(()=>!button('选择工程包').disabled,'cancel-before-admission completes');
  check(inspectCalls===beforeInspect,'Cancelled receipt check later opened a new import picker');
  await escape();
  pendingExports.set('interrupted-capture-A',{request:{operationId:'interrupted-capture-A',workspaceItemId:'canvas-A',expectedRevision:7,format:'zip'},title:'中断的快照准备',acceptedAt:'2026-09-30T00:00:00.000Z'});
  await click(visible('.canvas-project-menu>button'));await records();await wait(()=>visible('.project-transfer-records[aria-busy="false"]'),'pending capture records');
  const pendingButton=[...document.querySelectorAll('.project-transfer-record')].find(item=>item.textContent.includes('中断的快照准备'));check(pendingButton,'Interrupted capture not discoverable after restart');await click(pendingButton);
  await wait(()=>visible('[data-project-pending-export]'),'incomplete capture inspection');
  check(!visible('.project-transfer-facts'),'Incomplete snapshot displayed invented file counts');
  await click(button('重试'));await wait(()=>visible('[data-project-export="interrupted-capture-A"]'),'recover pending preflight under original identity');
  check(prepareCalls===2 && !button('导出').closest('.project-transfer-panel').querySelector('.project-transfer-close').disabled,'Pending panel left its parent stuck busy');
  await click(button('取消此快照'));await wait(()=>visible('[data-project-export]')?.textContent.includes('此导出快照已取消'),'explicitly cancel resumed capture');
  await escape();await clear();check(listeners.size===0,'Final listener cleanup failed');
  await render(h(ProjectTransferManager,{api,language:'zh',onPublished,onOpenCanvas}));await click(visible('.canvas-project-menu>button'));await click(button('打开画板工程',visible('.project-command-menu')));
  inspectGate=true;await click(button('选择工程包'));await wait(()=>releaseInspect,'admitted inspection delay');await click(button('取消操作'));releaseInspect();inspectGate=false;await wait(()=>visible('[data-project-import]')?.textContent.includes('已取消'),'late inspection cancelled');check([...imported.values()].at(-1).state==='cancelled','Late admitted inspection escaped cancellation');await escape();await clear();
  await render(h(ProjectTransferManager,{api,language:'zh',onPublished,onOpenCanvas}));await click(visible('.canvas-project-menu>button'));await click(button('打开画板工程',visible('.project-command-menu')));await click(button('选择工程包'));await wait(()=>visible('[data-project-import]'),'publish cancellation inspection');publishGate=true;releasePublish=undefined;const openedBeforeCancel=openCalls;await click(button('打开'));await wait(()=>releasePublish,'delayed accepted publication');await click(button('取消操作'));releasePublish();publishGate=false;await wait(()=>visible('[data-project-import]')?.textContent.includes('独立画板已创建')&&!button('打开画板').disabled,'late publish receipt retained');check(openCalls===openedBeforeCancel,'Cancelling publish automatically navigated away from current Canvas');check(visible('.project-transfer-panel'),'Accepted publication was hidden as cancelled');await auditBridge().capture('project-cancel-publish-race');await escape();await clear();

  return { flushCalls,prepareCalls,exportCalls,inspectCalls,publishCalls,openCalls,refreshCalls,cancelCalls,zooms:[1.25,1.5],listenerCount:listeners.size,acceptedRevision:7,currentRevision:revision };
});
`

describe('project transfer controls in a real isolated Electron window', () => {
  it('preserves accepted identities, distinguishes refresh failures, blocks unsafe dismissal, and scales its confirmations', async () => {
    const { result } = await runElectronRendererAudit<{ prepareCalls: number; exportCalls: number; inspectCalls: number; publishCalls: number; openCalls: number; listenerCount: number; acceptedRevision: number; currentRevision: number; zooms: number[] }>({ label: 'project-transfers-r4', module: auditModule, evidenceDirectory: 'library-storyboard-polish-2026-10-19', timeoutMs: 90_000 })
    expect(result).toMatchObject({ prepareCalls: 2, exportCalls: 2, inspectCalls: 3, publishCalls: 2, openCalls: 2, listenerCount: 0, acceptedRevision: 7, currentRevision: 8, zooms: [1.25, 1.5] })
  }, 120_000)
})
