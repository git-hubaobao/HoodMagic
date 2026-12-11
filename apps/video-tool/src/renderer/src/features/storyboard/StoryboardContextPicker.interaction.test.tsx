import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.each(['en', 'zh'] as const)(
  'keeps explicitly selected cross-shot sources stable and removable in %s',
  async (language) => {
    const { result } = await runElectronRendererAudit<{
      changes: number
      retainedAfterReorder: boolean
      missingSourcesRemoved: boolean
    }>({
      label: 'storyboard-context-' + language,
      width: 480,
      height: 760,
      graphics: 'warp',
      timeoutMs: 45000,
      module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StoryboardContextPicker } from '/src/renderer/src/features/storyboard/StoryboardContextPicker.tsx';
import { auditBridge, assertAudit as check, nextPaint as paint, waitForAudit as wait, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
const language = ${JSON.stringify(language)};
document.documentElement.dataset.theme = language === 'en' ? 'dark' : 'light';
const draft = () => ({ prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] });
const makeCell = (cellId, rowId, columnId, value) => ({ bookId: 'book', cellId, rowId, columnId, value, valueRevision: 1, draftRevision: 1, revision: 1, draft: draft() });
let changes = 0, setDocument, setTarget;
const target = makeCell('target', 'first', 'text', { kind: 'text', text: 'Target adopted text' });
const textSource = makeCell('source', 'second', 'text', { kind: 'text', text: 'Source adopted text' });
const imageSource = makeCell('image-source', 'second', 'image', { kind: 'media', slots: [{ slotId: 'stable-slot', selectedVersionId: 'adopted-image', role: 'reference_image', order: 0, includedInVideoInput: false }] });
const value = {
  book: { bookId: 'book' },
  rows: [
    { rowId: 'first', shotNumber: '01', title: 'First', orderKey: 0 },
    { rowId: 'second', shotNumber: '02', title: 'Second', orderKey: 1 },
  ],
  columns: [{ columnId: 'text', title: 'Plot', kind: 'text', binding: { kind: 'prompt', role: 'visual', semanticOrder: 0 } }, { columnId: 'image', title: 'Image', kind: 'image', binding: { kind: 'reference', semanticOrder: 1 } }],
  cells: [target, textSource, imageSource],
};
function App() {
  const [cell, updateCell] = useState(target), [book, updateBook] = useState(value);
  setDocument = updateBook;
  setTarget = updateCell;
  return h('aside', { className: 'storyboard-cell-composer', style: { width: '440px', maxWidth: '100%', position: 'relative' } },
    h(StoryboardContextPicker, { cell, document: book, language, onChange: next => { changes++; updateCell(current => ({ ...current, draft: next })); } }));
}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
const input = word => [...document.querySelectorAll('label')].find(label => label.textContent.includes(word) && label.querySelector('input'))?.querySelector('input');
async function click(element) {
  check(element && !element.disabled, 'usable checkbox');
  element.scrollIntoView({ block: 'nearest' }); await paint();
  const r = element.getBoundingClientRect();
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) await auditBridge().input({ type, x: r.x + r.width / 2, y: r.y + r.height / 2, ...(type === 'mouseMove' ? {} : { button: 'left' }) });
  await paint();
}
runRendererAudit(async () => {
  await wait(() => document.querySelector('select'), 'context source row selector');
  check(!input('Plot') && changes === 0, 'no implicit other-row context');
  const select = document.querySelector('select');
  select.value = 'second'; select.dispatchEvent(new Event('change', { bubbles: true })); await paint();
  await wait(() => input('Plot') && input('Image'), 'second-row adopted sources');
  check(changes === 0, 'browsing rows must not write the draft');
  await click(input('Plot')); await click(input('Image'));
  check(changes === 2 && input('Plot').checked && input('Image').checked, 'explicit stable selections');
  setDocument(current => ({ ...current, rows: [...current.rows].reverse(), columns: [...current.columns].reverse() })); await paint();
  check(input('Plot').checked && input('Image').checked && changes === 2, 'reorder must keep exact sources');
  select.value = 'first'; select.dispatchEvent(new Event('change', { bubbles: true })); await paint();
  check(input('Plot').checked && input('Image').checked, 'selected other-row sources stay visible');
  setDocument(current => ({ ...current, rows: current.rows.map(row => row.rowId === 'second' ? { ...row, deletedAt: 'now' } : row) })); await paint();
  const unavailable = language === 'en' ? 'Source unavailable' : '来源不可用';
  check(input('Plot').closest('label').textContent.includes(unavailable), 'deleted source explained');
  check(input('Plot').checked && !input('Plot').disabled && changes === 2, 'stale selection retained for explicit removal');
  await auditBridge().capture('missing-selected-source');
  await click(input('Plot')); await click(input('Image'));
  check(changes === 4 && !input('Plot') && !input('Image'), 'explicit removal without silent replacement');
  return { changes, retainedAfterReorder: true, missingSourcesRemoved: true };
});
`,
    })
    expect(result).toEqual({ changes: 4, retainedAfterReorder: true, missingSourcesRemoved: true })
  },
  75000,
)
