'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')

// Electron's DevTools screenshot path can crop a zoomed Windows surface to the
// CSS viewport. Capture the exact caller-owned BrowserWindow's native pixels.
async function captureNativeWindow({ application, page, file }) {
  const window = await application.browserWindow(page)
  const captured = await window.evaluate(async window => {
    const contentBounds = window.getContentBounds(), image = await window.webContents.capturePage()
    return { dataUrl: image.toDataURL(), imageSize: image.getSize(), contentBounds, zoomFactor: window.webContents.getZoomFactor(), webContentsId: window.webContents.id }
  })
  assert.match(captured.dataUrl, /^data:image\/png;base64,/u)
  const png = Buffer.from(captured.dataUrl.substring(captured.dataUrl.indexOf(',') + 1), 'base64')
  assert(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
  const pngSize = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
  assert.deepEqual(pngSize, captured.imageSize, 'Native PNG must retain the captured image dimensions.')
  assert.equal(pngSize.width, captured.contentBounds.width, 'Native PNG must include the complete physical content width.')
  assert.equal(pngSize.height, captured.contentBounds.height, 'Native PNG must include the complete physical content height.')
  fs.writeFileSync(file, png)
  const { dataUrl, ...facts } = captured
  return { file, ...facts, pngSize, via: 'BrowserWindow.webContents.capturePage' }
}

module.exports = { captureNativeWindow }
