import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const browserAuditModule = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ModalSurface } from '/src/renderer/src/components/ModalSurface.tsx';
import { ProviderInstallationRemovalDialog } from '/src/renderer/src/components/settings/ProviderInstallationRemovalDialog.tsx';
import { getMediaCatalogCopy } from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import { auditBridge, assertAudit as check, nextPaint, waitForAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/management.css';
import '/src/renderer/src/app-design-system.css';

const copy = getMediaCatalogCopy('zh');
const installation = {
  id: 'fixture-installation',
  providerDefinitionId: 'openai-compatible',
  connectionKind: 'custom',
  label: 'Fixture provider',
  vendorGroupId: 'openai',
  enabled: true,
  mediaKinds: ['text'],
  modelCount: 0,
  configurationRevision: '1',
  credentialState: 'configured',
  configurationStatus: { state: 'ready' },
};
const settings = {
  busy: false,
  clearOperationError() {},
  run: async (operation, _success, options) => {
    try {
      return await operation();
    } catch (error) {
      options?.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  },
};
const models = [];
const api = {
  inspectProviderInstallationRemoval: async () => ({
    providerInstallationId: installation.id,
    state: 'allowed',
    historicalUnknownCount: 0,
    activeTaskCount: 0,
    confirmationToken: 'fixture-confirmation',
  }),
  removeProviderInstallation: async () => {
    window.__providerRemovalCalls = (window.__providerRemovalCalls || 0) + 1;
  },
};

function Fixture() {
  const [inlineOpen, setInlineOpen] = useState(false);
  const [portalOpen, setPortalOpen] = useState(false);
  const [parentClosed, setParentClosed] = useState(false);
  return h('main', null,
    h('button', { id: 'background-action', onClick: () => { window.__backgroundCalls = (window.__backgroundCalls || 0) + 1; } }, 'Background action'),
    h(ModalSurface, {
      open: !parentClosed,
      labelledBy: 'parent-title',
      backdropClassName: 'settings-dialog-backdrop',
      surfaceClassName: 'settings-dialog',
      onClose: () => setParentClosed(true),
    },
      h('header', { className: 'settings-dialog-header' },
        h('h2', { id: 'parent-title' }, 'Provider settings'),
        h('button', { id: 'open-inline', type: 'button', onClick: () => setInlineOpen(true) }, 'Open inline removal'),
        h('button', { id: 'open-portal', type: 'button', onClick: () => setPortalOpen(true) }, 'Open portal child'),
      ),
      h('input', { id: 'parent-input', defaultValue: 'parent draft' }),
      inlineOpen ? h(ProviderInstallationRemovalDialog, {
        copy,
        publicApi: api,
        settings,
        installation,
        models,
        onClose: () => setInlineOpen(false),
        onRemoved: () => setInlineOpen(false),
      }) : null,
      portalOpen ? h(ModalSurface, {
        open: true,
        portal: true,
        labelledBy: 'portal-title',
        backdropClassName: 'settings-dialog-backdrop',
        surfaceClassName: 'settings-dialog',
        onClose: () => setPortalOpen(false),
      },
        h('h2', { id: 'portal-title' }, 'Portal child'),
        h('button', { id: 'portal-close', type: 'button', onClick: () => setPortalOpen(false) }, 'Close portal child'),
      ) : null,
    ),
  );
}

const host = document.createElement('div');
document.body.append(host);
createRoot(host).render(h(Fixture));

const visibleButton = (id) => {
  const button = document.querySelector('#' + id);
  return button && button.getClientRects().length > 0 && !button.disabled ? button : null;
};
const dialog = () => document.querySelector('[data-modal-top="true"] [role="dialog"] .settings-dialog-body')?.closest('[role="dialog"]');
const nativeClick = async (element, label) => {
  const rect = element.getBoundingClientRect();
  check(rect.width > 0 && rect.height > 0, label + ' has no visible bounds');
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const target = document.elementFromPoint(x, y);
  check(target && element.contains(target), label + ' is not the native hit target: ' + (target?.outerHTML || 'none'));
  await auditBridge().input({ type: 'mouseMove', x, y });
  await auditBridge().input({ type: 'mouseDown', x, y, button: 'left' });
  await auditBridge().input({ type: 'mouseUp', x, y, button: 'left' });
  await nextPaint();
};
const nativeKey = async (keyCode) => {
  await auditBridge().input({ type: 'keyDown', keyCode });
  await auditBridge().input({ type: 'keyUp', keyCode });
  await nextPaint();
};

window.__runProviderSettingsNativeNestedModalAudit = async () => {
  await waitForAudit(() => visibleButton('open-inline'), 'parent modal');
  await nativeClick(visibleButton('open-inline'), 'open inline child');
  await waitForAudit(() => dialog()?.querySelector('footer button') && !dialog().querySelector('footer .primary-button')?.disabled, 'inline removal allowed');

  const inlineBackdrop = dialog().closest('.modal-surface-backdrop');
  const inlineCancel = dialog().querySelector('footer button');
  check(inlineBackdrop && getComputedStyle(inlineBackdrop).pointerEvents !== 'none',
    'inline child backdrop inherits pointer-events:none');
  await nativeKey('Tab');
  check(dialog().contains(document.activeElement), 'Tab escaped the top inline child modal');
  await nativeClick(inlineCancel, 'inline cancel');
  check(!dialog(), 'Native click did not close the inline removal child');
  check(document.querySelector('#background-action')?.inert === true, 'Background action escaped the parent modal lock');

  await nativeClick(visibleButton('open-portal'), 'open portal child');
  await waitForAudit(() => document.querySelector('#portal-close'), 'portal child');
  await nativeClick(document.querySelector('#portal-close'), 'portal close');
  check(!document.querySelector('#portal-close'), 'Native click did not close portal child');

  await nativeClick(visibleButton('open-inline'), 'reopen inline child for Escape');
  await waitForAudit(() => dialog()?.querySelector('footer button') && !dialog().querySelector('footer .primary-button')?.disabled, 'inline removal re-open');
  await nativeKey('Escape');
  check(!dialog(), 'Escape did not close only the top inline child');
  check(document.querySelector('#open-inline') === document.activeElement, 'Focus did not return to inline child opener');
  check(document.querySelector('#background-action')?.inert === true, 'Background action escaped the parent modal lock after Escape');

  return {
    inlinePointerEvents: getComputedStyle(inlineBackdrop).pointerEvents,
    removalCalls: window.__providerRemovalCalls || 0,
    backgroundCalls: window.__backgroundCalls || 0,
    nativeInputs: true,
    portalCompared: true,
  };
};
window.__runProviderSettingsNativeNestedModalAudit().then(
  (result) => auditBridge().report({ ok: true, result }),
  (error) => auditBridge().report({ ok: false, error: String(error?.stack || error) }),
);
`

it('reaches the nested provider removal dialog with native mouse and keyboard input', async () => {
  const { result, directory } = await runElectronRendererAudit({
    label: 'provider-settings-native-nested-modal',
    module: browserAuditModule,
    graphics: 'warp',
    width: 1180,
    height: 820,
    timeoutMs: 90_000,
  })

  expect(result).toMatchObject({
    nativeInputs: true,
    portalCompared: true,
    removalCalls: 0,
    backgroundCalls: 0,
  })
  expect(directory.replaceAll('\\', '/')).toContain('output/renderer-audits/')
})
