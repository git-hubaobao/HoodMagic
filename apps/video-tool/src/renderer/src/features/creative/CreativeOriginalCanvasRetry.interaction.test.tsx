import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('only retries the exact Main-proven original after an explicit click, never on inspection or ambiguous reply', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-original-canvas-retry',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    graphics: 'warp', width: 1000, height: 720, timeoutMs: 30_000,
    module: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CreativeOriginalCanvasRetry } from '/src/renderer/src/features/creative/CreativeOriginalCanvasRetry.tsx';
import { assertAudit as check, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
const host = document.createElement('main');
document.body.append(host);
const root = createRoot(host);
const entry = { originalOperationId:'original-canvas-command', turnId:'own-turn', workflowId:'own-workflow', operationRevision:3, graphRevision:7 };
const reads = [], writes = [];
let eligible = true, release;
const api = { creative: async request => {
  if(request.type === 'inspectCanvasOriginal') { reads.push(request); return {result:eligible?[entry]:[]} }
  if(request.type === 'retryCanvasOriginal') {
    writes.push(request);
    await new Promise(resolve => { release = resolve });
    eligible = false;
    throw Error('Original operation response was lost');
  }
  throw Error('Unexpected request');
}};
runRendererAudit(async () => {
  flushSync(() => root.render(React.createElement(CreativeOriginalCanvasRetry,{api,projectId:'project-1',sessionId:'session-1',language:'en',receiptSequence:1,onApplied:async()=>{ throw Error('No claimed success permitted') }})));
  await wait(() => host.querySelector('button'), 'eligible original');
  check(reads.length===1 && writes.length===0, 'inspection never writes');
  const button=host.querySelector('button');
  flushSync(() => { button.click(); button.click() });
  await wait(() => typeof release === 'function', 'one explicit write');
  check(writes.length===1, 'double click did not generate a second effect');
  check(JSON.stringify(writes[0])===JSON.stringify({type:'retryCanvasOriginal',projectId:'project-1',sessionId:'session-1',originalOperationId:'original-canvas-command',expectedOperationRevision:3}), 'the request carries only exact original identity and revision');
  release();
  await wait(() => host.textContent.includes('No automatic resend') && host.querySelectorAll('button').length===0, 'uncertain result superseded by read-only eligibility');
  check(writes.length===1 && reads.length>=3, 'eligibility queried rather than dispatched again');
  root.unmount();
  return {exactIdentity:true,readOnlyDiscovery:true,singleDispatch:true,unknownNoReplay:true};
});
`,
  })
  expect(result).toMatchObject({ exactIdentity: true, readOnlyDiscovery: true, singleDispatch: true, unknownNoReplay: true })
}, 40_000)
