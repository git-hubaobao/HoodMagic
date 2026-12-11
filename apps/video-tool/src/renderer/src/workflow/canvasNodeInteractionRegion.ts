/**
 * Content windows and native controls own their gestures even inside a selected
 * group. A title may extend outside a marked node body: only its controls yield,
 * not its blank space. Keep this test ahead of document pointer capture.
 */
export const isCanvasNodeInteractionTarget = (target: EventTarget | null): boolean => {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false
  if (
    target.closest(
      'button, input, textarea, select, a, label, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="slider"], [role="textbox"], .workflow-node-name, .react-flow__handle, video[controls], audio[controls]',
    )
  ) {
    return true
  }
  if (target.closest('.workflow-node-title')) return false
  return Boolean(target.closest('[data-canvas-node-interaction-region="content"], .nodrag:not(.workflow-node-name)'))
}
