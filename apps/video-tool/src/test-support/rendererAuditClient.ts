import { flushSync } from 'react-dom'

type AuditBridge = Readonly<{ input(input: { type: 'mouseMove' | 'mouseDown' | 'mouseUp'; x: number; y: number; button?: 'left' | 'middle' | 'right'; clickCount?: 1 | 2; modifiers?: ('leftButtonDown')[] } | { type: 'mouseWheel'; x: number; y: number; deltaY: number; modifiers?: ('shift' | 'control' | 'alt' | 'meta')[] } | { type: 'keyDown' | 'keyUp'; keyCode: string; modifiers?: ('shift' | 'control' | 'alt' | 'meta')[] }): Promise<unknown>; report(value: { ok: true; result: unknown } | { ok: false; error: string }): Promise<void>; capture(name: string): Promise<{ name: string; width: number; height: number }>; viewport(size: { width: number; height: number; zoom: 1 | 1.25 | 1.5 }): Promise<unknown> }>
export const auditBridge = (): AuditBridge => {
  const bridge = (window as unknown as { __hoodmagicAudit?: AuditBridge }).__hoodmagicAudit
  if (!bridge) throw new Error('The isolated audit preload did not load')
  return bridge
}
export function assertAudit(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message) }
const auditPageState = (): string => `visibility=${document.visibilityState} focus=${document.hasFocus()}`
export function auditCheckpoint(label: string): void { console.info(`[owned-audit-stage] ${label}; ${auditPageState()}`) }
function waitForFrames(count: number, timeoutMs: number, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let remaining = count, frame: number, settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cancelAnimationFrame(frame)
      reject(new Error(`Timed out waiting for ${label}; ${auditPageState()}`))
    }, timeoutMs)
    const advance = (): void => {
      if (settled) return
      if (--remaining > 0) { frame = requestAnimationFrame(advance); return }
      settled = true
      clearTimeout(timer)
      resolve()
    }
    frame = requestAnimationFrame(advance)
  })
}
// A timer can reject missing frame readiness, but must never substitute for a
// rendered frame. This also bounds the condition loop when Chromium pauses RAF.
export const nextPaint = (): Promise<void> => waitForFrames(2, 8000, 'frame readiness (2 RAF)')
export async function waitForAudit<T>(read: () => T | false | null | undefined, label: string, timeoutMs = 8000): Promise<T> {
  const deadline = performance.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value) return value
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${label}. Visible text: ${document.body.innerText.slice(0, 1500)}`)
    await waitForFrames(1, Math.max(1, deadline - performance.now()), `${label} frame readiness`)
  }
}
export function visibleAuditElement<T extends Element = HTMLElement>(selector: string, parent: ParentNode = document): T | undefined {
  return [...parent.querySelectorAll<T>(selector)].find((element) => element.getClientRects().length > 0 && !element.closest('[hidden]'))
}
export function auditButton(text: string, parent: ParentNode = document): HTMLButtonElement {
  const button = [...parent.querySelectorAll<HTMLButtonElement>('button')].find((element) => element.getClientRects().length > 0 && !element.closest('[hidden]') && (element.textContent?.trim() === text || element.getAttribute('aria-label') === text))
  assertAudit(button, `Button not found: ${text}`)
  return button
}
export async function clickAudit(button: HTMLElement): Promise<void> { button.focus(); flushSync(() => button.click()); await nextPaint() }
export async function setAuditValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement, value: string): Promise<void> {
  if (element instanceof HTMLButtonElement && element.getAttribute('aria-haspopup') === 'listbox') {
    await clickAudit(element)
    const option = await waitForAudit(() => [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find((item) => item.dataset.value === value), `selection ${value}`)
    assertAudit(!option.disabled, `Selection ${value} is disabled`)
    await clickAudit(option)
    return
  }
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
  flushSync(() => element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })))
  await nextPaint()
}
export async function escapeAudit(): Promise<void> {
  const target = document.activeElement ?? document.body
  flushSync(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  await nextPaint()
}
export function assertWithinViewport(element: Element, label: string): void {
  const box = element.getBoundingClientRect()
  assertAudit(box.width > 0 && box.height > 0 && box.left >= -1 && box.top >= -1 && box.right <= window.innerWidth + 1 && box.bottom <= window.innerHeight + 1, `${label} is outside viewport: ${JSON.stringify({ x: box.x, y: box.y, width: box.width, height: box.height, viewport: [window.innerWidth, window.innerHeight] })}`)
}
export function runRendererAudit(operation: () => Promise<unknown>): void {
  void operation().then((result) => auditBridge().report({ ok: true, result })).catch(async (error: unknown) => {
    let timer: ReturnType<typeof setTimeout> | undefined, captureError = ''
    try {
      await Promise.race([
        auditBridge().capture('failure'),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Failure screenshot timed out')), 2000) }),
      ])
    } catch (failure) { captureError = `\nFailure capture: ${String(failure instanceof Error ? failure.message : failure)}` }
    finally { if (timer) clearTimeout(timer) }
    await auditBridge().report({ ok: false, error: String(error instanceof Error ? error.stack : error) + captureError })
  })
}
