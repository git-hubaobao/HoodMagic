'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/ux-desktop-'))
const output = path.join(root,'output/ux-20261216',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const report = { status:'Failed', checks:[], matrix:[], dpi:'Electron zoom simulation', build:fileHash(path.join(applicationRoot,'out/renderer/index.html')) }
const context = { run,output,report }
const settings = d => d.evaluate(async () => {
  const { interfaceLanguage,appearanceTheme,desktopPreferences } = await window.videoTool.getSettings()
  return { interfaceLanguage,appearanceTheme,...desktopPreferences }
})
async function select(d, key, value) {
  const button = '.general-settings-panel button[id$="' + key + '"]'
  if (await d.evaluate((s,v) => document.querySelector(s)?.dataset.value === v,button,value)) return
  await d.click(button)
  await d.click('[role=option][data-value="' + value + '"]')
  await d.wait(() => d.evaluate((s,v) => document.querySelector(s)?.dataset.value === v && !document.querySelector('.select-menu-popover'),button,value),key)
}
async function check(d) {
  await d.surface(1280,820)
  await d.capture('home')
  await d.click('.app-settings-button')
  await d.click('[data-settings-section=general]')
  for (const language of ['zh','en']) for (const theme of ['dark','light']) {
    await d.surface(1280,820)
    await select(d,'language',language)
    await select(d,'theme',theme)
    await d.wait(async () => {
      const state = await settings(d)
      return state.interfaceLanguage === language && state.appearanceTheme === theme
    },'saved theme and language')
    for (const [w,h] of [[800,640],[1280,820],[1440,900]]) for (const z of [1,1.25,1.5]) {
      const surface = await d.surface(w,h,z)
      const name = [language,theme,w,z].join('-')
      const first = await d.find('.general-settings-panel button[id$=theme]')
      await d.capture(name)
      const last = await d.find('.general-settings-panel .desktop-toggle:last-child input')
      const layout = await d.evaluate(() => {
        const root = document.documentElement, modal=document.querySelector('.settings-modal').getBoundingClientRect()
        return {lang:root.lang,theme:root.dataset.theme,width:innerWidth,height:innerHeight,
          overflow: [root.scrollWidth-innerWidth,root.scrollHeight-innerHeight],modal:modal.toJSON()}
      })
      const ok = !!first?.point && !!last?.point && layout.overflow.every(n=>n<=1) && layout.theme===theme &&
        layout.lang.startsWith(language) && layout.modal.x>=-1 && layout.modal.bottom<=layout.height+1
      report.matrix.push({name,surface,first,last,layout,ok})
      if(!ok) console.log('layout failed',name,first?.point,last?.point,layout)
    }
  }
  await d.surface(1280,820)
  await d.click('[data-settings-section=creation]')
  await select(d,'aspect','9:16')
  await select(d,'resolution','720')
  await d.wait(async()=> (await settings(d)).resolution===720,'saved defaults')
  await d.key('Escape')
  const catalog = toolbox(d,report)
  report.animation = await catalog.create('animation','Portrait')
  report.edit = await catalog.create('editing','Portrait')
  await dimensions(d)
  report.checks.push('portrait preferences applied to new blank animation and edit')
  await d.click('.nav-list .nav-button',undefined,5)
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.workspace-history')),'tasks')
  await d.capture('tasks')
  await d.click('.nav-list .nav-button',undefined,2)
  await d.capture('toolbox')
}
async function dimensions(d) {
  const dims = await d.evaluate(async (animation,editing) => {
    const a = (await window.videoTool.animation.get(animation)).content
    const b = (await window.videoTool.getEditProject(editing)).sequence.settings
    return [a.width,a.height,a.layers.length,b.width,b.height]
  },report.animation.id,report.edit.id)
  assert.deepEqual(dims,[720,1280,0,720,1280])
}
async function reopen(d) {
  const state = await settings(d)
  assert.equal(state.aspect,'9:16')
  assert.equal(state.resolution,720)
  assert.equal(state.appearanceTheme,'light')
  assert.equal(state.interfaceLanguage,'en')
  await dimensions(d)
  await d.surface(1280,820)
  await d.click('.app-settings-button')
  await d.click('[data-settings-section=creation]')
  await d.click('.general-settings-panel .settings-panel-heading button')
  await d.wait(async()=> (await settings(d)).aspect==='16:9','reset group')
  assert.equal((await settings(d)).appearanceTheme,'light')
  await dimensions(d)
  await d.capture('group-reset')
  report.checks.push('cold restart, group reset preserves theme, language and original work')
}
async function test(restart) {
  await launch(context,'profile',null,async d=>{
    try { await (restart ? reopen(d) : check(d)) }
    catch(e) {await d.capture('failure'); throw e}
  }, { restartPreferences:restart })
}
async function main() {
  console.log(output)
  await test(false)
  report.beforeRestart = report.profile
  await test(true)
  assert.equal(report.matrix.filter(s=>s.ok).length,36)
  report.status='Passed'
}
main().catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2))
  console.log(report.status,report.checks,report.error)
})
