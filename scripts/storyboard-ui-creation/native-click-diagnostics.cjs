'use strict'
// Read-only observation of one native click. No DOM mutations or business calls.
function beginClickTrace(token, selector, names, point) {
  const key = '__storyboardNativeClickTrace'
  if (window[key]) throw Error('Native click trace already active')
  const elements = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && !el.disabled)
  const target = elements.find(el => !names || names.some(name => [el.getAttribute('aria-label'), el.textContent].some(value => value && value.trim() === name)))
  const describe = el => el && ({ tag: el.tagName, id: el.id, className: typeof el.className === 'string' ? el.className : '', label: el.getAttribute?.('aria-label'), text: el.tagName === 'BUTTON' ? el.textContent?.slice(0, 180) : undefined })
  const geometry = () => target && ({ connected: target.isConnected, disabled: !!target.disabled, rect: target.getBoundingClientRect().toJSON() })
  const trace = { token, selector, names, point, target: describe(target), before: geometry(), events: [], handlers: [] }
  trace.geometry = geometry
  trace.describe = describe
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
    for (const capture of [true, false]) {
      const handler = event => {
        const entry = { type, phase: capture ? 'capture' : 'bubble', trusted: event.isTrusted, x: event.clientX, y: event.clientY,
          target: describe(event.target), expectedTarget: !!target && (event.target === target || target.contains(event.target)),
          path: event.composedPath().slice(0, 8).map(describe), defaultPrevented: event.defaultPrevented, cancelBubble: event.cancelBubble, geometry: geometry() }
        trace.events.push(entry)
        queueMicrotask(() => { entry.afterDispatchDefaultPrevented = event.defaultPrevented; entry.afterDispatchCancelBubble = event.cancelBubble })
      }
      document.addEventListener(type, handler, capture)
      trace.handlers.push([type, handler, capture])
    }
  }
  window[key] = trace
  return { token, target: trace.target, before: trace.before }
}
function finishClickTrace(token) {
  const key = '__storyboardNativeClickTrace', trace = window[key]
  if (!trace || trace.token !== token) throw Error('Native click trace token mismatch')
  for (const args of trace.handlers) document.removeEventListener(...args)
  delete window[key]
  const dialogs = [...document.querySelectorAll('.storyboard-dialog,[role="alert"]')].map(el => ({ text: el.textContent?.slice(0, 1000), rect: el.getBoundingClientRect().toJSON(), display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility }))
  const { geometry, describe, handlers, ...result } = trace
  return { ...result, after: geometry(), activeElement: describe(document.activeElement), dialogs }
}
async function tracedNativePoint(driver, report, selector, names, point, token) {
  await driver.evaluate(beginClickTrace, token, selector, names, point)
  let failure
  try { await driver.point(point.x, point.y) } catch (error) { failure = error }
  finally {
    try { (report.nativeClickDiagnostics ||= []).push(await driver.evaluate(finishClickTrace, token)) }
    catch (error) { (report.nativeClickDiagnostics ||= []).push({ token, diagnosticError: String(error) }); if (!failure) failure = error }
  }
  if (failure) throw failure
}
module.exports = { beginClickTrace, finishClickTrace, tracedNativePoint }
