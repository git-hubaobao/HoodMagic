import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('commits an integer once, cancels Escape, and rejects invalid or occupied keyframe frames', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'animation-keyframe-frame-input',
    width: 640,
    height: 360,
    module: `
import { createElement, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { AnimationKeyframeFrameInput } from '/src/renderer/src/features/animation/AnimationKeyframeFrameInput.tsx';
import {
  assertAudit, auditBridge, nextPaint, runRendererAudit, setAuditValue,
} from '/src/test-support/rendererAuditClient.ts';

const host = document.createElement('main');
host.style.padding = '24px';
document.body.append(host);
const initialFrame = 30;
const previousFrame = 20;
const followingFrame = 40;
const moves = [];
function Fixture() {
  const [frame, setFrame] = useState(initialFrame);
  return createElement('label', null, 'Opacity keyframe ', createElement(AnimationKeyframeFrameInput, {
    frame,
    min: previousFrame + 1,
    max: followingFrame - 1,
    label: 'Opacity keyframe',
    onMove: (nextFrame) => {
      moves.push(nextFrame);
      setFrame(nextFrame);
    },
  }));
}
flushSync(() => createRoot(host).render(createElement(Fixture)));

runRendererAudit(async () => {
  const input = host.querySelector('input[aria-label="Opacity keyframe"]');
  assertAudit(input instanceof HTMLInputElement, 'The native frame field is missing');
  assertAudit(input.value === String(initialFrame), 'The field must initially show its saved frame');

  async function edit(value, key, invalid) {
    input.focus();
    await setAuditValue(input, value);
    assertAudit(input.value === value, 'The draft was not applied: ' + JSON.stringify(value));
    assertAudit(input.getAttribute('aria-invalid') === String(invalid), 'Unexpected draft validity: ' + JSON.stringify(value));
    await auditBridge().input({ type: 'keyDown', keyCode: key });
    await auditBridge().input({ type: 'keyUp', keyCode: key });
    await nextPaint();
    assertAudit(document.activeElement !== input, key + ' did not blur the field');
  }

  const rejectedDrafts = [String(previousFrame), String(followingFrame), '41', '30.5', ''];
  const canceledDraft = '36';
  await edit(canceledDraft, 'Escape', false);
  assertAudit(input.value === String(initialFrame) && moves.length === 0, 'Escape changed the saved frame');
  for (const value of rejectedDrafts) {
    await edit(value, 'Enter', true);
    assertAudit(input.value === String(initialFrame) && moves.length === 0, 'Invalid draft changed the saved frame: ' + JSON.stringify(value));
  }
  await edit(String(initialFrame), 'Enter', false);
  assertAudit(moves.length === 0, 'Submitting the saved frame called onMove');
  await edit('36', 'Enter', false);
  assertAudit(input.value === '36' && moves.length === 1 && moves[0] === 36, 'Enter did not commit frame 36 exactly once');
  await auditBridge().capture('committed-frame');
  return { canceledDraft, rejectedDrafts, unchangedDraft: String(initialFrame), savedFrame: input.value, moves };
});
`,
  })

  expect(result).toEqual({
    canceledDraft: '36',
    rejectedDrafts: ['20', '40', '41', '30.5', ''],
    unchangedDraft: '30',
    savedFrame: '36',
    moves: [36],
  })
}, 70_000)
