import { auditBridge, assertAudit as check, auditButton as button, nextPaint as paint, visibleAuditElement as visible, waitForAudit as wait } from '../../test-support/rendererAuditClient'

export let auditZoom: 1 | 1.25 | 1.5 = 1
export async function viewport(width: number, height: number, zoom: 1 | 1.25 | 1.5 = 1) {
  auditZoom = zoom
  await auditBridge().viewport({ width, height, zoom })
  await paint()
}
export async function realClick(element: HTMLElement) {
  check(element, 'Missing native click target')
  // A selector may name an icon or a label inside the action. Hit-test the
  // nearest semantic actor, retaining rejection of sibling and overlay hits.
  element = element.closest<HTMLElement>('button, a[href], input, select, textarea, summary, label, [role=button], [role=option]') ?? element
  check(element.isConnected && !element.closest('[inert], [hidden]'), 'Native click target is detached or inert')
  // Native wheel scrolling can still be settling in the compositor after a
  // paint. Read a stable current target instead of clicking a stale rectangle.
  for (let i = 0; i < 12; i++) {
    const before = bounds(element)
    await new Promise(resolve => setTimeout(resolve, 80))
    if (JSON.stringify(before) === JSON.stringify(bounds(element))) break
  }
  let r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
  check(r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight, `Click target outside viewport: ${element.textContent}`)
  // Hover-revealed controls are intentionally not hit-testable before the
  // pointer reaches their media region. Move natively first; still require the
  // revealed target itself to pass the occlusion check before pressing.
  await auditBridge().input({ type: 'mouseMove', x: x * auditZoom, y: y * auditZoom })
  await paint()
  r = element.getBoundingClientRect(); x = r.x + r.width / 2; y = r.y + r.height / 2
  check(r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight, `Click target outside viewport after hover: ${element.textContent}`)
  check(element.contains(document.elementFromPoint(x, y)), `Click target occluded: ${element.textContent}; hit=${document.elementFromPoint(x,y)?.outerHTML.slice(0,300)}; inert=${element.closest("[inert]")?.className}`)
  for (const type of ['mouseDown', 'mouseUp'] as const) await auditBridge().input({ type, x: x * auditZoom, y: y * auditZoom, button: 'left' as const })
  await paint()
}
export async function setTaskPanelOpen(open: boolean) {
  if (Boolean(visible('.workbench-task-panel')) === open) return
  const action = open
    ? visible<HTMLButtonElement>('.nav-list button[aria-controls][aria-expanded="false"]')
    : visible<HTMLButtonElement>('.workbench-task-panel-collapse')
  check(action, 'Workbench task panel control is missing')
  await realClick(action)
  check(Boolean(visible('.workbench-task-panel')) === open, 'Task panel visibility did not follow its control')
}
export async function dismissTaskPanelOverlay() {
  const scrim = visible<HTMLElement>('.workbench-panel-scrim')
  if (!scrim) return
  await setTaskPanelOpen(false)
  check(!visible('.workbench-panel-scrim'), 'Task panel scrim still blocks the editor')
}
export async function applyLightEnglishPreferences() {
  const opener = button('设置', visible('.app-navigation-rail'))
  await realClick(opener)
  const modal = await wait(() => visible<HTMLElement>('.settings-modal'), 'General settings modal')
  check(visible('.general-settings-panel', modal), 'Ordinary settings entry did not open General')
  await realClick(button('选择界面主题', modal))
  await realClick(button('浅色', visible('[role=listbox]')))
  await wait(() => document.documentElement.dataset.theme === 'light', 'light theme')
  await wait(() => !visible('[role=listbox]') && document.activeElement === button('选择界面主题', modal), 'Theme selected and focus restored')
  await realClick(button('选择界面语言', modal))
  await realClick(button('English', visible('[role=listbox]')))
  await wait(() => document.documentElement.lang === 'en-US', 'English locale')
  await wait(() => !visible('[role=listbox]') && document.activeElement === button('Select interface language', modal), 'Language selected and focus restored')
  check(!visible('.general-settings-save-recovery') && !visible('.notification-host [role=alert]'), 'Preference change was not saved')
  await realClick(button('Close', modal))
  await wait(() => !visible('.settings-modal') && document.activeElement === opener, 'General settings closes and restores rail focus')
}
export async function key(keyCode: 'Tab' | 'Escape' | 'Space' | 'Enter', shift = false) {
  for (const type of ['keyDown', 'keyUp'] as const) await auditBridge().input({ type, keyCode, ...(shift ? { modifiers: ['shift' as const] } : {}) })
  await paint()
}
export const bounds = (element: Element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
export async function wheel(element: HTMLElement, deltaY: number) {
  const r = element.getBoundingClientRect()
  await auditBridge().input({ type: 'mouseWheel', x: (r.x + r.width / 2) * auditZoom, y: (r.y + Math.min(70, r.height / 2)) * auditZoom, deltaY })
  await new Promise(resolve => setTimeout(resolve, 80))
  await paint()
}
export async function settle() {
  await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))
  await paint()
}
export function bounded(element: Element, label: string, margin = 0) {
  const r = element.getBoundingClientRect()
  check(r.width > 0 && r.height > 0 && r.left >= margin - 1 && r.top >= margin - 1 && r.right <= innerWidth - margin + 1 && r.bottom <= innerHeight - margin + 1, `${label} outside viewport: ${JSON.stringify({ ...bounds(element), viewport: [innerWidth, innerHeight] })}`)
}
export async function reveal(scroller: HTMLElement, target: HTMLElement) {
  for (let i = 0; i < 18; i++) {
    const s = scroller.getBoundingClientRect(), r = target.getBoundingClientRect()
    const stickyFooter = scroller.querySelector<HTMLElement>('.project-transfer-footer')
    const bottom = stickyFooter && !stickyFooter.contains(target) ? Math.min(s.bottom, stickyFooter.getBoundingClientRect().top) : s.bottom
    if (r.top >= s.top - 1 && r.bottom <= bottom + (stickyFooter ? -1 : 1)) return
    const distance = r.top < s.top ? s.top - r.top + 24 : -(r.bottom - bottom + 24)
    await wheel(scroller, Math.max(-1500, Math.min(1500, distance)))
  }
  await wait(() => { const s = scroller.getBoundingClientRect(), r = target.getBoundingClientRect(); return r.top >= s.top - 1 && r.bottom <= s.bottom + 1 }, 'native scroll to target')
}
