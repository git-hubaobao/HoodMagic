'use strict'
// Compare to the start of a stable interval, not the previous sample: slow drift
// must not accumulate unnoticed. No input or application calls are made here.
function sameGeometry(a, b, tolerance = 0.25) {
  return !!a && !!b && a.identity === b.identity && a.geometry.length === b.geometry.length &&
    a.geometry.every((value, index) => Number.isFinite(value) && Number.isFinite(b.geometry[index]) && Math.abs(value - b.geometry[index]) <= tolerance)
}
async function waitForStableTarget(read, { now = Date.now, delay = ms => new Promise(resolve => setTimeout(resolve, ms)), timeout = 5000, interval = 50, stableMs = 150, samples = 3 } = {}) {
  const started = now(); let anchor, since = started, count = 0
  while (now() - started < timeout) {
    const sample = await read(), at = now()
    if (!sample || !sample.hit || !sameGeometry(anchor, sample)) { anchor = sample?.hit ? sample : undefined; since = at; count = anchor ? 1 : 0 }
    else count++
    if (anchor && count >= samples && at - since >= stableMs) return sample
    await delay(interval)
  }
  throw Error('Native target did not remain hit-testable and geometrically stable; no click sent')
}
function sampleTarget(selector, names) {
  const elements = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && !el.disabled)
  const index = elements.findIndex(el => !names || names.some(name => [el.getAttribute('aria-label'), el.textContent].some(value => value && value.trim() === name)))
  if (index < 0) return null
  const target = elements[index], rect = target.getBoundingClientRect(), point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  const hit = document.elementFromPoint(point.x, point.y), geometry = [rect.left, rect.top, rect.width, rect.height]
  for (let el = target.parentElement; el; el = el.parentElement) geometry.push(el.scrollLeft, el.scrollTop)
  return { identity: selector + ':' + index + ':' + (target.getAttribute('aria-label') || target.textContent), geometry, point,
    hit: point.x > 0 && point.y > 0 && point.x < innerWidth && point.y < innerHeight && (hit === target || target.contains(hit)) }
}
async function stableNativePoint(driver, selector, names) {
  return waitForStableTarget(() => driver.evaluate(sampleTarget, selector, names))
}
module.exports = { sameGeometry, waitForStableTarget, sampleTarget, stableNativePoint }
