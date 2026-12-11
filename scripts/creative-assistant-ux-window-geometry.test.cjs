'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')
const { assertWindowGeometry } = require('./creative-assistant-ux-window-geometry.cjs')

const geometry = (width, height, zoom) => ({ requested: { width, height, zoom }, bounds: { x: 10, y: 10, width, height }, contentBounds: { x: 10, y: 10, width, height }, zoom, viewport: { width: width / zoom, height: height / zoom } })

test('accepts actual 800px windows at 100 and 125 percent with separate CSS viewport width', () => {
  for (const zoom of [1, 1.25]) assert.equal(assertWindowGeometry(geometry(800, 800, zoom)).viewport.width, 800 / zoom)
})

test('rejects the historical 980px native clamp even if the page has no horizontal overflow', () => {
  const clamped = geometry(800, 800, 1)
  clamped.bounds.width = clamped.contentBounds.width = clamped.viewport.width = 980
  assert.throws(() => assertWindowGeometry(clamped), /Native width did not reach requested geometry/u)
})

test('rejects a stale Renderer viewport or zoom instead of labeling it with the requested size', () => {
  const stale = geometry(800, 800, 1.25)
  stale.viewport.width = 800
  assert.throws(() => assertWindowGeometry(stale), /Renderer width does not match actual content bounds/u)
  const wrongZoom = geometry(800, 800, 1)
  wrongZoom.requested.zoom = 1.25
  assert.throws(() => assertWindowGeometry(wrongZoom), /Native zoom did not reach requested geometry/u)
})
