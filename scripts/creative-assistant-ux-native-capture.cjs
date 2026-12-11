'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')

// Keep an earlier attempt's evidence intact. In particular, a cropped DevTools
// screenshot must not disappear when its native replacement is captured.
async function captureAssistantUxWindow(t, label) {
  assert(t?.s?.app && t.s.page && t.output && t.report && typeof t.save === 'function')
  assert.match(label, /^[a-zA-Z0-9_-]+$/u)
  let file = path.join(t.output, label + '.png'), duplicate = 0
  while (fs.existsSync(file)) file = path.join(t.output, `${label}-native-${++duplicate}.png`)
  const facts = await captureNativeWindow({ application: t.s.app, page: t.s.page, file })
  t.report.captures.push(file)
  ;(t.report.captureFacts ??= []).push({ label, ...facts })
  t.save()
  return file
}

module.exports = { captureAssistantUxWindow }
