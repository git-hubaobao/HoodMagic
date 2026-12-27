import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.skipIf(process.platform !== 'win32')('keeps timeline actions, sticky heads and gesture commits usable in Electron', async () => {
  const { result } = await runElectronRendererAudit<{ edits: number; subtitleTrack: string }>({
    label: 'workspace-timeline-p0', width: 1280, height: 820, timeoutMs: 45_000, module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WorkspaceTimeline } from '/src/renderer/src/features/videoEditing/WorkspaceTimeline.tsx';
import { assetDragType } from '/src/renderer/src/features/videoEditing/workspaceTimelineModel.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/components/popover-controls.css';
import '/src/renderer/src/features/videoEditing/video-editing.css';
import { auditBridge, assertAudit as check, auditButton as button, clickAudit as click, escapeAudit,
  nextPaint, runRendererAudit, setAuditValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const clip = { id: 'clip', startMs: 1200, inMs: 0, outMs: 3800, source: { assetId: 'asset', durationMs: 7000, contentHash: 'fixture' } };
const track = (id, kind, extra = {}) => ({ id, kind, clips: [], ...extra });
const picture = track('picture', 'video');
const overlay = track('overlay', 'video', { clips: [clip] });
const sequence = { id: 'sequence', revision: 2, tracks: [picture, overlay, track('audio', 'audio'),
  track('captions', 'subtitle'), track('locked-captions', 'subtitle', { locked: true }), track('audio2', 'audio')] };
const editor = document.createElement('main'); editor.className = 've-editor';
editor.style.cssText = 'display:block;position:absolute;inset:0;overflow:hidden;background:var(--surface-app);color:var(--text-primary)';
const host = document.createElement('div'); editor.append(host); document.body.append(editor);
const root = createRoot(host);
const calls = []; let selection = []; let range; let cursor = 1800; let mode = 'move'; let selectedTrack; let subtitleTrack;
function render(language = 'en') { flushSync(() => root.render(h(WorkspaceTimeline, {
  sequence, language, cursor, frame: 40, revision: 2, disabled: false, selection, range, selectedTrack, mode,
  onSeek: value => { cursor = value; render() }, onSelection: (value, trackId) => { selection = value; selectedTrack = trackId; render() },
  onRange: value => { range = value; render() }, onMode: value => { mode = value; render() },
  onGesture: active => calls.push(['gesture', active]), onPatch: (revision, patches) => calls.push(['patch', revision, patches]),
  onEdit: (revision, edit) => calls.push(['edit', revision, edit]), onDropAsset: (id, trackId, at) => calls.push(['drop', id, trackId, at]),
  name: item => item.id, onSplit: () => calls.push(['split']), onDelete: ripple => calls.push(['delete', ripple]),
  onCopy: () => calls.push(['copy']), onPaste: () => calls.push(['paste']), canSplit: selection.includes('clip'), canPaste: true, canCopy: selection.includes('clip'),
  onAddSubtitle: (trackId, trigger) => { check(trigger === button('Add subtitle') && trigger.isConnected, 'subtitle opener is the live track button'); subtitleTrack = trackId }
}))); }
const menuItem = start => wait(() => [...document.querySelectorAll('[role=menuitem]')].find(node => node.textContent.startsWith(start)), start);
const input = event => auditBridge().input(event);
const key = async keyCode => { await input({ type: 'keyDown', keyCode }); await input({ type: 'keyUp', keyCode }); await nextPaint(); };
const fill = element => getComputedStyle(element).backgroundColor;
const token = (name, property = 'background-color') => {
  const swatch = document.createElement('div'); swatch.style.setProperty(property, 'var(--' + name + ')');
  document.body.append(swatch); const color = getComputedStyle(swatch).getPropertyValue(property); swatch.remove(); return color;
};
const assertSnapSelection = async snap => {
  check(snap.getAttribute('aria-pressed') === 'true' && !snap.hasAttribute('aria-expanded'), 'snap on is a pressed toggle, not an expanded menu');
  await wait(() => fill(snap) === token('selection-bg') && getComputedStyle(snap).color === token('selection-fg', 'color'), 'snap selection colors');
  check(getComputedStyle(snap).boxShadow === 'none', 'snap does not draw an underline');
};

runRendererAudit(async () => {
  render();
  const timeline = document.querySelector('.ve-timeline'); timeline.style.height = '338px';
  const scroll = timeline.querySelector('.ve-time-scroll');
  await nextPaint();
  const disabledDelete = button('Delete options');
  check(button('Split at playhead').disabled && button('Delete, leave gap').disabled && disabledDelete.disabled, 'no selection prevents destructive edits');
  await click(disabledDelete);
  check(disabledDelete.getAttribute('aria-expanded') === 'false' && !document.querySelector('[role=menu]'), 'disabled delete trigger does not open');
  check(getComputedStyle(disabledDelete).color === token('state-disabled-text', 'color'), 'disabled delete uses the common disabled foreground');
  const snap = button('Snap');
  await assertSnapSelection(snap);
  const snapBox = snap.getBoundingClientRect(); const snapPoint = { x: Math.round(snapBox.x + 8), y: Math.round(snapBox.y + 8) };
  await input({ type: 'mouseMove', ...snapPoint }); await nextPaint();
  await wait(() => fill(snap) === token('selection-hover-bg'), 'hovering snap preserves its selected identity');
  await input({ type: 'mouseDown', button: 'left', clickCount: 1, ...snapPoint }); await nextPaint();
  await wait(() => snap.matches(':active') && fill(snap) !== token('selection-hover-bg'), 'snap shows transient mouse-down feedback');
  check(snap.getAttribute('aria-pressed') === 'true', 'mouse down does not toggle snap');
  await input({ type: 'mouseUp', button: 'left', clickCount: 1, ...snapPoint }); await nextPaint();
  await input({ type: 'mouseMove', x: 1, y: 1 }); await nextPaint();
  await wait(() => snap.getAttribute('aria-pressed') === 'false' && fill(snap) === 'rgba(0, 0, 0, 0)', 'snap off looks neutral');
  button('Placement mode').focus(); await key('Tab');
  await wait(() => document.activeElement === snap && snap.matches(':focus-visible') && fill(snap) === token('focus-bg'), 'snap has distinct keyboard focus when off');
  await key('Space'); await assertSnapSelection(snap);
  check(snap.getAttribute('aria-pressed') === 'true' && snap.matches(':focus-visible') && parseFloat(getComputedStyle(snap).outlineWidth) >= 2, 'selected snap retains keyboard focus ring');
  snap.blur();
  check([...timeline.querySelectorAll('[data-lane]')].slice(0, 2).map(el => el.dataset.lane).join() === 'overlay,picture', 'picture rows follow compositing depth');
  check(timeline.querySelector('[data-lane=picture]').textContent.includes('Drag media here to start editing'), 'blank main picture offers a direct drop hint');
  check(!timeline.querySelector('[data-lane=overlay]').textContent.includes('Drag media'), 'occupied overlay does not display the empty hint');
  check(timeline.querySelectorAll('button[aria-label="Add subtitle"]').length === 1, 'only unlocked subtitle track has an add control');
  await click(button('Add subtitle')); check(subtitleTrack === 'captions', 'subtitle intent targets clicked track');
  scroll.scrollTop = 0;
  await click(button('clip'));
  await click(button('Split at playhead')); await click(button('Delete, leave gap'));
  const deleteOptions = button('Delete options');
  await click(deleteOptions); const ripple = await menuItem('Ripple delete');
  await wait(() => document.activeElement?.matches('[role=menuitem]'), 'editing menu keyboard focus');
  check(deleteOptions.getAttribute('aria-expanded') === 'true' && !deleteOptions.hasAttribute('aria-pressed'), 'delete options expand without becoming a selected command');
  await wait(() => fill(deleteOptions) === token('surface-control'), 'open delete menu has a neutral fill');
  check(getComputedStyle(deleteOptions).boxShadow === 'none' && getComputedStyle(deleteOptions.querySelector('svg')).transform !== 'none', 'open delete menu reverses its chevron without drawing an underline');
  await click(ripple);
  await click(button('More editing actions')); await click(await menuItem('Copy'));
  await click(button('More editing actions')); await click(await menuItem('Paste at playhead'));
  check(calls.filter(row => row[0] !== 'gesture').map(row => row.join(':')).join() === 'split,delete:false,delete:true,copy,paste', 'toolbar dispatches existing single shared commands');
  await click(button('More editing actions')); await wait(() => document.querySelector('[role=menu]'), 'editing menu');
  await escapeAudit(); check(!document.querySelector('[role=menu]') && document.activeElement === button('More editing actions'), 'Escape restores menu trigger focus');
  const placement = button('Placement mode');
  await click(placement); await wait(() => document.querySelector('[role=listbox]'), 'placement dropdown');
  check(placement.getAttribute('aria-expanded') === 'true' && !placement.hasAttribute('aria-pressed') && getComputedStyle(placement).boxShadow === 'none', 'placement dropdown is expanded, not selected');
  await escapeAudit();
  check(placement.getAttribute('aria-expanded') === 'false' && document.activeElement === placement && mode === 'move', 'Escape returns focus without changing placement');
  await setAuditValue(placement, 'overwrite'); check(mode === 'overwrite' && button('Placement mode').getAttribute('aria-expanded') === 'false' && document.activeElement === button('Placement mode'), 'placement updates the existing mode and returns focus for the next edit');
  await click(button('Add track')); await click(await menuItem('Add audio track'));
  await click(button('Video 2 track actions')); await click(await menuItem('Move track down'));
  check(calls.some(row => row[0] === 'edit' && row[1] === 2 && row[2].trackKind === 'audio'), 'add track dispatches a revisioned track intent');
  check(calls.some(row => row[0] === 'edit' && row[2].trackId === 'overlay' && row[2].index === 0), 'visual move down maps to lower compositor index');
  await click(button('Zoom in')); scroll.scrollTo({ left: 260, top: 71 }); await nextPaint();
  const viewport = scroll.getBoundingClientRect(); const ruler = document.querySelector('.ve-ruler-row').getBoundingClientRect();
  check(scroll.scrollLeft > 200 && scroll.scrollTop > 30, 'time and tracks scroll independently');
  check(Math.abs(ruler.top - viewport.top) < 2, 'ruler stays at the top during vertical scroll');
  check([...document.querySelectorAll('.ve-track-head')].every(head => Math.abs(head.getBoundingClientRect().left - viewport.left) < 2), 'track heads stay at the left while time scrolls');
  await click(button('Fit timeline')); scroll.scrollTop = 0; await nextPaint();
  check(scroll.scrollLeft === 0, 'fit restores timeline origin');
  const clipBox = button('clip').getBoundingClientRect();
  const clipX = Math.round(clipBox.left + 25), clipY = Math.round(clipBox.top + 22);
  await input({ type: 'mouseDown', x: clipX, y: clipY, button: 'left' });
  await input({ type: 'mouseMove', x: clipX + 35, y: clipY, modifiers: ['leftButtonDown'] });
  await wait(() => document.querySelector('[data-clip-id=clip][data-gesture=true]'), 'clip drag preview');
  await escapeAudit();
  await input({ type: 'mouseUp', x: clipX + 35, y: clipY, button: 'left' });
  check(!document.querySelector('[data-clip-id=clip][data-gesture=true]') && calls.filter(row => row[0] === 'edit').length === 2, 'Escape cancels a draft without a write');
  const data = new DataTransfer(); data.setData(assetDragType, 'fixture-asset');
  const pictureLane = document.querySelector('[data-lane=picture]');
  const rulerCursor = timeline.querySelector('.ve-ruler');
  const scale = parseFloat(rulerCursor.style.getPropertyValue('--ve-ruler-cursor')) / cursor;
  const dropX = Math.round(rulerCursor.getBoundingClientRect().left + (cursor + 40) * scale);
  const drag = (lane, type, altKey = false) => flushSync(() => lane.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, altKey, clientX: dropX, dataTransfer: data })));
  drag(pictureLane, 'dragover'); await wait(() => pictureLane.querySelector('.ve-drop-preview'), 'asset drag previews a timed insertion');
  drag(pictureLane, 'drop');
  check(calls.filter(row => row[0] === 'drop').length === 1 && calls.at(-1)[2] === 'picture' && calls.at(-1)[3] === cursor, 'drop snaps to the playhead on the exact track');
  drag(pictureLane, 'drop', true);
  check(calls.at(-1)[3] === cursor + 40 && snap.getAttribute('aria-pressed') === 'true', 'Alt bypasses snapping for a drop without changing the toggle');
  await click(snap); drag(pictureLane, 'drop');
  check(calls.at(-1)[3] === cursor + 40 && snap.getAttribute('aria-pressed') === 'false', 'turning off snapping keeps frame placement without magnetism');
  await click(snap);
  const lockedLane = document.querySelector('[data-lane=locked-captions]');
  drag(lockedLane, 'dragover'); await wait(() => lockedLane.dataset.invalidTarget === 'true', 'locked track previews rejection');
  drag(lockedLane, 'drop'); check(calls.filter(row => row[0] === 'drop').length === 3, 'locked track never delegates a drop');
  await setAuditValue(button('Timeline tool'), 'range');
  check(timeline.dataset.rangeTool === 'true', 'tool switch enables range affordance');
  const lane = document.querySelector('[data-lane=picture]').getBoundingClientRect();
  const x = Math.round(lane.left + 24), y = Math.round(lane.top + 25);
  await input({ type: 'mouseDown', x, y, button: 'left' });
  await input({ type: 'mouseMove', x: x + 45, y, modifiers: ['leftButtonDown'] });
  await input({ type: 'mouseUp', x: x + 45, y, button: 'left' });
  await wait(() => range && range.startMs < range.endMs, 'dragged range');
  check(calls.filter(row => row[0] === 'edit').length === 2, 'range pointer moves do not write timeline intents');
  await auditBridge().capture('timeline-dark');
  await auditBridge().viewport({ width: 800, height: 640, zoom: 1.25 });
  document.documentElement.dataset.theme = 'light'; render('zh'); await nextPaint();
  await assertSnapSelection(button('吸附'));
  check(Math.abs(button('放置模式').getBoundingClientRect().top - button('放大时间线').getBoundingClientRect().top) < 1, 'toolbar remains a single row at narrow 125% viewport');
  check(document.documentElement.scrollWidth === window.innerWidth, 'timeline does not widen the editor');
  await auditBridge().capture('timeline-light-narrow');
  return { edits: calls.filter(row => row[0] === 'edit').length, subtitleTrack };
});
` })
  expect(result).toEqual({ edits: 2, subtitleTrack: 'captions' })
}, 55_000)
