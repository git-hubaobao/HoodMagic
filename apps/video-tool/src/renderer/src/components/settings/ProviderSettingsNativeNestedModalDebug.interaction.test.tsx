import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ModalSurface } from '/src/renderer/src/components/ModalSurface.tsx';
import '/src/renderer/src/components/modal-surface.css';
import '/src/renderer/src/management.css';
import { auditBridge, nextPaint } from '/src/test-support/rendererAuditClient.ts';

function Fixture() {
  const [childOpen] = useState(true);
  return h(ModalSurface, {
    open: true,
    labelledBy: 'parent-title',
    backdropClassName: 'settings-dialog-backdrop',
    surfaceClassName: 'settings-dialog',
    onClose: () => {},
  },
    h('h2', { id: 'parent-title' }, 'Parent'),
    childOpen ? h(ModalSurface, {
      open: true,
      labelledBy: 'child-title',
      backdropClassName: 'settings-dialog-backdrop',
      surfaceClassName: 'settings-dialog',
      onClose: () => {},
    },
      h('h2', { id: 'child-title' }, 'Child'),
      h('button', { type: 'button' }, 'Child action'),
    ) : null,
  );
}

const host = document.createElement('main');
document.body.append(host);
createRoot(host).render(h(Fixture));

void (async () => {
  await nextPaint();
  await nextPaint();
  const backdrops = [...document.querySelectorAll('.modal-surface-backdrop')];
  const result = backdrops.map((backdrop, index) => ({
    index,
    top: backdrop.getAttribute('data-modal-top'),
    className: backdrop.className,
    pointerEvents: getComputedStyle(backdrop).pointerEvents,
    zIndex: getComputedStyle(backdrop).zIndex,
    containsDialogText: backdrop.textContent?.trim(),
    styleSheets: [...document.styleSheets].map((sheet) => {
      try {
        return [...sheet.cssRules].filter((rule) => rule.cssText.includes('modal-surface-backdrop')).map((rule) => rule.cssText);
      } catch {
        return [];
      }
    }).flat(),
  }));
  await auditBridge().report({ ok: true, result });
})().catch((error) => auditBridge().report({ ok: false, error: String(error?.stack || error) }));
`

it('keeps computed nested modal ownership aligned with the interactive top surface', async () => {
  const { result } = await runElectronRendererAudit<ReadonlyArray<{
    index: number
    top: string | null
    className: string
    pointerEvents: string
    zIndex: string
    containsDialogText: string | undefined
    styleSheets: readonly string[]
  }>>({
    label: 'provider-settings-native-nested-modal-debug',
    module,
    width: 1024,
    height: 768,
    graphics: 'software',
  })

  expect(result).toHaveLength(2)
  expect(result[0]).toMatchObject({ top: 'false', pointerEvents: 'none' })
  expect(result[1]).toMatchObject({ top: 'true', pointerEvents: 'auto' })
})
