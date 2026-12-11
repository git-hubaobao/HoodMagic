'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { captureAssistantUxWindow } = require('./creative-assistant-ux-native-capture.cjs')

// These tests exercise the dimension/evidence boundary; their header fixture
// does not claim a rendered PNG or an actual Electron/OS screenshot.
const pngHeader = ({ width, height }) => {
  const png = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
  png.writeUInt32BE(width, 16); png.writeUInt32BE(height, 20)
  return png
}
function fixture(options = {}) {
  const output = fs.mkdtempSync(path.resolve(__dirname, '../tmp/creative-native-capture-test-'))
  const contentBounds = { x: 20, y: 30, width: 800, height: 768 }
  const imageSize = options.imageSize ?? { width: 800, height: 768 }
  const png = pngHeader(options.pngSize ?? imageSize)
  const page = { screenshot: () => assert.fail('DevTools screenshot must never be used as a fallback.') }
  let captures = 0, saves = 0
  const window = {
    getContentBounds: () => contentBounds,
    webContents: { id: 81, getZoomFactor: () => 1.25, capturePage: async (...args) => {
      assert.equal(args.length, 0, 'Native capture must not use a CSS viewport clip.')
      captures++
      return { toDataURL: () => 'data:image/png;base64,' + png.toString('base64'), getSize: () => imageSize }
    } },
  }
  const t = { output, report: { captures: [] }, save: () => { saves++ }, s: {
    page, app: { browserWindow: async actualPage => { assert.equal(actualPage, page); return { evaluate: callback => callback(window) } } },
  } }
  return { t, captures: () => captures, saves: () => saves, cleanup: () => {
    for (const file of fs.readdirSync(output)) fs.unlinkSync(path.join(output, file))
    fs.rmdirSync(output)
  } }
}

test('retains the complete 800px native surface at 125 percent and records its provenance', async () => {
  const f = fixture()
  try {
    const file = await captureAssistantUxWindow(f.t, 'narrow-125')
    assert.equal(path.dirname(file), f.t.output)
    assert.equal(fs.readFileSync(file).readUInt32BE(16), 800)
    assert.equal(f.captures(), 1); assert.equal(f.saves(), 1)
    assert.deepEqual(f.t.report.captures, [file])
    assert.deepEqual(f.t.report.captureFacts[0], {
      label: 'narrow-125', file, imageSize: { width: 800, height: 768 },
      contentBounds: { x: 20, y: 30, width: 800, height: 768 }, zoomFactor: 1.25,
      webContentsId: 81, pngSize: { width: 800, height: 768 }, via: 'BrowserWindow.webContents.capturePage',
    })
  } finally { f.cleanup() }
})

test('rejects the cropped 640px CSS viewport before writing evidence or recording success', async () => {
  const f = fixture({ imageSize: { width: 640, height: 614 } })
  try {
    await assert.rejects(captureAssistantUxWindow(f.t, 'narrow-125'), /complete physical content width/u)
    assert.deepEqual(fs.readdirSync(f.t.output), []); assert.deepEqual(f.t.report.captures, [])
    assert.equal(f.saves(), 0)
  } finally { f.cleanup() }
})

test('rejects a PNG whose dimensions disagree with the NativeImage result', async () => {
  const f = fixture({ pngSize: { width: 640, height: 614 } })
  try {
    await assert.rejects(captureAssistantUxWindow(f.t, 'narrow-125'), /captured image dimensions/u)
    assert.deepEqual(fs.readdirSync(f.t.output), []); assert.equal(f.saves(), 0)
  } finally { f.cleanup() }
})

test('rejects a native image that preserves width but clips the lower controls', async () => {
  const f = fixture({ imageSize: { width: 800, height: 614 } })
  try {
    await assert.rejects(captureAssistantUxWindow(f.t, 'narrow-125'), /complete physical content height/u)
    assert.deepEqual(fs.readdirSync(f.t.output), []); assert.equal(f.saves(), 0)
  } finally { f.cleanup() }
})

test('preserves the earlier cropped file and uses a separate native replacement', async () => {
  const f = fixture()
  try {
    const original = path.join(f.t.output, 'narrow-125.png'), prior = Buffer.from('previous cropped evidence')
    fs.writeFileSync(original, prior)
    const file = await captureAssistantUxWindow(f.t, 'narrow-125')
    assert.equal(path.basename(file), 'narrow-125-native-1.png')
    assert.deepEqual(fs.readFileSync(original), prior)
    assert.deepEqual(f.t.report.captures, [file])
  } finally { f.cleanup() }
})
