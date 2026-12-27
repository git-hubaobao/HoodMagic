'use strict'
// Opt-in observation of actual offscreen renderers from this run only. The
// diagnostic runs in Main, outside the worker, and grants no worker capability.
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')

async function observeWorkers(driver, report) {
  if (!process.argv.includes('--windows-isolation')) return async () => {}
  assert.equal(process.platform, 'win32')
  report.windowsWorkers = []
  const helper = path.join(__dirname, 'remotion-worker.py')
  await driver.main(helper => {
    const audit = globalThis.__mediaInAppAudit
    const { app, BrowserWindow } = audit.electron
    audit.workers = []
    app.on('browser-window-created', (_event, window) => {
      const web = window.webContents
      if (!web.isOffscreen()) return
      web.once('dom-ready', () => {
        try {
          const url = web.getURL()
          const pid = web.getOSProcessId()
          if (!pid || pid === process.pid || window.isVisible() || !url.startsWith('data:text/html') ||
            !url.includes('__hoodAnimationFrame') || BrowserWindow.getAllWindows().some(other =>
              other.id !== window.id && other.webContents.getOSProcessId() === pid)) throw Error('Worker identity mismatch')
          const { creationTime, type, sandboxed, integrityLevel } = app.getAppMetrics().find(item => item.pid === pid)
          const raw = process.getBuiltinModule('node:child_process').execFileSync('python', ['-I', '-B', helper, String(pid)],
            { windowsHide: true, encoding: 'utf8', timeout: 5000 })
          audit.workers.push({ pid, creationTime, type, sandboxed, integrityLevel, ...JSON.parse(raw) })
        } catch (error) { audit.workers.push({ error: String(error) }) }
      })
    })
  }, helper)
  return async phase => {
    const workers = await driver.main(() => globalThis.__mediaInAppAudit.workers.splice(0))
    report.windowsWorkers.push({ phase, workers })
    assert.equal(workers.length, 1, phase)
    const [worker] = workers
    assert.ifError(worker.error)
    assert.equal(worker.type, 'Tab')
    assert.equal(worker.sandboxed, true)
    assert.ok(['low', 'untrusted'].includes(worker.integrityLevel))
    assert.equal(worker.hasRestrictions, true)
    assert.equal(worker.jobMember, true)
    worker.released = await wait(() => driver.main(({ pid, creationTime }) =>
      !globalThis.__mediaInAppAudit.electron.app.getAppMetrics().some(item =>
        item.pid === pid && item.creationTime === creationTime), worker), phase + ' renderer release', 5000)
    worker.osExited = JSON.parse(execFileSync('python', ['-I', '-B', helper, String(worker.pid), worker.created],
      { windowsHide: true, encoding: 'utf8', timeout: 8000 }))
    assert.equal(worker.osExited, true)
  }
}

module.exports = { observeWorkers }
