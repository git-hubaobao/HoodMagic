import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ProjectTransferManager} from '/src/renderer/src/features/projects/ProjectTransferManager.tsx';
import {CanvasProjectExportButton} from '/src/renderer/src/features/projects/CanvasProjectExportButton.tsx';
import {projectCopy} from '/src/renderer/src/features/projects/projectUi.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,clickAudit as click,escapeAudit as escape,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='padding:24px;min-height:100dvh';document.body.append(host);
const root=createRoot(host);let flushes=0,inspections=0;
const api={onProjectTransferProgress(){return()=>{}},async listCanvasProjectImports(){return []},async listCanvasProjectExports(){return []},async listPendingCanvasProjectExports(){return []},async getCanvasProjectImport(){return undefined},async inspectCanvasProject(){inspections++;return undefined}};
const key=async keyCode=>{keyCode=keyCode.replace('Arrow','');await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint()};
const render=async language=>{flushSync(()=>root.render(h(ProjectTransferManager,{api,language,onPublished:async()=>{},onOpenCanvas:async()=>{},exportAction:h(CanvasProjectExportButton,{api,language,workspaceItemId:'fixture',flushWorkflow:async()=>{flushes++;throw new Error('Fixture flush failure')}})})));await paint()};
runRendererAudit(async()=>{
  const cases=[];
  for(const language of ['zh','en']){
    await render(language);const c=projectCopy(language);
    for(const width of [1264,980])for(const zoom of [1,1.25,1.5]){
      await auditBridge().viewport({width,height:640,zoom});await paint();
      const trigger=visible('.canvas-project-menu>button');trigger.focus();await key('ArrowDown');
      const menu=await wait(()=>visible('.project-command-menu'),'command menu');
      check(button(c.mergeProject,menu).disabled,'Missing Canvas allowed merge import');const items=[...menu.querySelectorAll('button[role="menuitem"]:not(:disabled)')];
      check(items.filter(item=>item.getClientRects().length>0).length===3&&!menu.querySelector('details'),'Commands should all be visible without a secondary menu');
      check(items.map(item=>item.textContent.trim()).join('|')===[c.importProject,c.exportProject,c.records].join('|'),'Import/export commands duplicated or mislabeled');
      check(document.activeElement===items[0],'Menu did not focus first command on reopen');
      assertWithinViewport(menu,'Project command menu');
      const styleKeys=['minHeight','padding','fontSize','fontWeight','lineHeight','textAlign'];
      const styles=items.map(item=>styleKeys.map(key=>getComputedStyle(item)[key]).join('|'));
      check(styles.every(style=>style===styles[0]),'Injected command has different dimensions or typography');
      await key('ArrowDown');check(document.activeElement===items[1],'ArrowDown skipped export');
      check(getComputedStyle(items[1]).backgroundColor!=='rgba(0, 0, 0, 0)','Export keyboard focus not visible');
      if(width===980&&zoom===1.5)await auditBridge().capture('project-command-menu-'+language+'-980-150');
      await key('Enter');await wait(()=>visible('[role="dialog"]'),'export dialog');
      check(trigger.getAttribute('aria-expanded')==='false'&&!visible('.project-command-menu'),'Export left command menu open');
      check(visible('[role="dialog"] h2').textContent===c.exportProject,'Export opened import dialog');
      check(flushes===0&&inspections===cases.length,'Opening commands performed transfer work');
      await key('Tab');check(visible('[role="dialog"]').contains(document.activeElement),'Hidden menu stole export dialog Tab focus');
      await escape();await wait(()=>!visible('[role="dialog"]'),'export closed');
      check(document.activeElement===trigger,'Export modal restored hidden command rather than project trigger');
      await key('ArrowUp');check(document.activeElement.textContent===c.records,'ArrowUp did not focus export history directly');
      await key('Home');await key('Space');
      await wait(()=>visible('[role="dialog"]'),'import dialog');
      check(!visible('.project-command-menu')&&visible('[role="dialog"] h2').textContent===c.importProject,'Import command did not close/open its own dialog');
      await click(button(c.chooseZip));check(inspections===cases.length+1,'Import did not dispatch inspection exactly once');
      await escape();await wait(()=>!visible('[role="dialog"]'),'import closed');check(document.activeElement===trigger,'Import focus restoration failed');
      await key('ArrowDown');await key('End');await key('Enter');
      await wait(()=>visible('.project-transfer-records[aria-busy="false"]'),'transfer records');
      check(visible('[role="dialog"] h2').textContent===c.records,'Transfer history entry lost');
      await escape();check(!document.body.textContent.includes('Recovery'),'Removed recovery command returned');
      await key('ArrowDown');await key('Tab');check(!visible('.project-command-menu'),'Tab left command menu open');
      cases.push({language,width,zoom});
    }
  }
  check(flushes===0,'Menu opened paid or export execution implicitly');
  await render('en');const trigger=visible('.canvas-project-menu>button');await click(trigger);
  await click(button('Export Canvas project',visible('.project-command-menu')));
  await click(button('Export'));await wait(()=>visible('[role="alert"]'),'export dispatch');
  check(flushes===1,'Export did not dispatch current Canvas flush exactly once');
  await escape();check(document.activeElement===trigger,'Failed export focus restoration failed');
  await auditBridge().capture('project-command-menu-after-dialog');
  flushSync(()=>root.render(null));
  return {cases:cases.length,imports:inspections,flushes};
});
`

it('offers one import/export command each with matching keyboard semantics, styles, records and modal focus', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'project-command-menu-345',
    module,
    graphics: 'warp',
    evidenceDirectory: 'library-storyboard-polish-2026-10-19',
    timeoutMs: 90_000,
  })
  expect(result).toEqual({ cases: 12, imports: 12, flushes: 1 })
}, 120_000)
