'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const { root, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { isolate } = require('./project-canvas-fixtures/template-electron.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/local-assistant-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output)
const report = { packaged: process.argv.includes('--packaged') }
async function verify(host) {
  await isolate(host)
  const inspect = () => host.main(() => {
    const { electron, pickers, child } = globalThis.__mediaInAppAudit
    return { main: process.pid, windows: electron.BrowserWindow.getAllWindows().map(w => [w.id, w.webContents.getOSProcessId()]),
      pickers: pickers.length, projectLaunched: !!child }
  })
  const snapshot = () => host.evaluate(async () => {
    const { snapshot } = await window.videoTool.creative({type:'snapshot'})
    return { projects: snapshot.projects.length, sessions: snapshot.sessions.filter(s=>s.value.role==='primary').length,
      boards: snapshot.tasks.filter(t=>t.value.taskKind==='canvas' && t.value.phase==='committed').length,
      composer: !!document.querySelector('.creative-composer textarea') }
  })
  await wait(() => host.evaluate(() => !!document.querySelector('.project-home-actions .primary-button:enabled')), 'home')
  report.before = await inspect()
  assert.equal(report.before.windows.length, 1)
  assert.equal((await snapshot()).projects, 0)
  for (const [index, selector] of ['.project-home-actions .primary-button','.creative-new-project'].entries()) {
    await wait(() => host.evaluate(s => !!document.querySelector(s+':enabled'), selector), selector)
    await host.evaluate(s => document.querySelector(s).click(), selector)
    await wait(async () => {
      report.state = await snapshot()
      return report.state.composer && report.state.sessions === index + 1
    }, 'local chat ' + index)
    assert.equal(report.state.projects, 1)
    assert.equal(report.state.boards, 1)
    report.after = await inspect()
    assert.deepEqual(report.after, report.before)
  }
  assert.equal(report.after.pickers, 0)
  assert.equal(report.after.projectLaunched, false)
  await host.surface(1280, 900)
  await host.click('.app-settings-button')
  await host.click('[data-settings-section=assistant]')
  await host.click('details.creative-advanced > summary')
  await wait(() => host.evaluate(() => !!document.querySelector('details.creative-advanced[open]')), 'advanced assistant settings')
  report.advanced = await host.evaluate(async () => {
    const panel = document.querySelector('details.creative-advanced[open]')
    const { result } = await window.videoTool.creative({ type: 'settings' })
    return {
      controls: [...panel.querySelectorAll('label')].map(label => label.textContent.trim()),
      legacyPreference: 'creationMode' in result.settings,
    }
  })
  assert.equal(report.advanced.legacyPreference, false)
  assert.doesNotMatch(report.advanced.controls.join(' '), /默认作品落点偏好|Preferred workspace for new work|聊天|Chat/u)
  assert.match(report.advanced.controls.join(' '), /每个项目生成预算|Generation budget per project/u)
  await host.capture('assistant-advanced')
}
launch({ run, output, report }, 'host', null, verify, { packaged: report.packaged }).then(()=>{report.status='Passed'}).catch(error=>{
  report.error=String(error.stack)
  process.exitCode=1
}).finally(()=>{
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report,null,2))
  console.log(output, report.status, report.state, report.after, report.error)
})
