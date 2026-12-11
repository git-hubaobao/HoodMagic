'use strict'

const assert = require('node:assert/strict')

function assertWindowGeometry(geometry) {
  const { requested, bounds, contentBounds, zoom, viewport } = geometry
  for (const key of ['width', 'height']) {
    assert(Math.abs(bounds[key] - requested[key]) <= 1, `Native ${key} did not reach requested geometry: ${JSON.stringify(geometry)}`)
    assert(Math.abs(viewport[key] * zoom - contentBounds[key]) <= 2, `Renderer ${key} does not match actual content bounds at zoom: ${JSON.stringify(geometry)}`)
  }
  assert(Math.abs(zoom - requested.zoom) < 0.000001, `Native zoom did not reach requested geometry: ${JSON.stringify(geometry)}`)
  return geometry
}

async function readWindowGeometry(t, requested) {
  const native = await t.s.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().includes('/renderer/index.html'))
    return { bounds: window.getBounds(), contentBounds: window.getContentBounds(), minimumSize: window.getMinimumSize(), zoom: window.webContents.getZoomFactor() }
  })
  const viewport = await t.s.page.evaluate(() => ({ width: innerWidth, height: innerHeight, outerWidth, outerHeight, devicePixelRatio }))
  return assertWindowGeometry({ requested: { ...requested }, ...native, viewport })
}

module.exports = { assertWindowGeometry, readWindowGeometry }
