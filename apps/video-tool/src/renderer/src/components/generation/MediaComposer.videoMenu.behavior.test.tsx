import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ComposerSelect} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {assertAudit as check, clickAudit as click, nextPaint as paint, runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import {key} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import '/src/renderer/src/styles/renderer.css';

const changes=[];
const host=document.createElement('main');
document.body.append(host);
const root=createRoot(host);
function Choice({model}){
  const [value,setValue]=useState('edit');
  const options=[
    {value:'edit',label:'Edit video',group:'Video operations'},
    {value:'extend',label:'Extend video',group:'Video operations'},
    {value:'later',label:'Not available',disabled:true,disabledReason:'Not integrated yet'}
  ];
  const onChange=next=>{changes.push(next);setValue(next)};
  return h(ComposerSelect,{model,choice:{value,options,onChange,label:'Video operation'}});
}
const render=model=>flushSync(()=>root.render(h(Choice,{model})));
render(false);
const trigger=host.querySelector('button');
const option=value=>document.querySelector('[role=option][data-value="'+value+'"]');
const closed=()=>!document.querySelector('[role=listbox]')&&trigger.getAttribute('aria-expanded')==='false';
`

describe('shared video single-select behavior', () => {
  it('restores focus after each choice and retains the exact ID across presentation changes and Tab', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'video-choice-controlled',
      module: `${fixture}
runRendererAudit(async()=>{
  for(const value of ['extend','edit']){
    await click(trigger);
    check(option(trigger.dataset.value).getAttribute('aria-selected')==='true','Current value was not selected');
    await click(option(value));
    check(closed()&&document.activeElement===trigger&&trigger.dataset.value===value,'Choice failed to close, focus or commit');
  }
  await click(trigger);
  render(true);
  await paint();
  check(host.querySelector('.media-composer__model')&&option('edit').getAttribute('aria-selected')==='true','Model display lost selection');
  await key('Tab');
  check(closed()&&trigger.dataset.value==='edit','Tab changed the selection or left the list open');
  root.unmount();
  return changes;
});
`,
    })
    expect(result).toEqual(['extend', 'edit'])
  }, 60_000)

  it('keeps a disabled choice inert and skips it during keyboard navigation', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'video-choice-disabled',
      module: `${fixture}
runRendererAudit(async()=>{
  await click(trigger);
  const disabled=option('later');
  check(disabled.disabled&&disabled.getAttribute('aria-disabled')==='true','Disabled semantics missing');
  disabled.click();
  await paint();
  check(option('edit').getAttribute('aria-selected')==='true'&&!closed(),'Disabled option committed or dismissed');
  option('edit').focus();
  await key('End');
  check(document.activeElement===option('extend'),'Disabled option took keyboard focus');
  await key('Escape');
  check(closed()&&document.activeElement===trigger,'Escape lost trigger focus');
  root.unmount();
  return changes;
});
`,
    })
    expect(result).toEqual([])
  }, 60_000)
})
