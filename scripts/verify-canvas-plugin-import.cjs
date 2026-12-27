'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/plugin-import-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output, {recursive:true})
console.log(output)
const report = {status:'Failed', archive:fileHash(path.join(applicationRoot,'release/win-unpacked/resources/app.asar'))}
const setup={run,output,report}
const pkg = path.join(run,'shot-cards.hmcanvas')
const card = '[data-canvas-plugin-id="hoodmagic.shot-cards"]'
const settings = async d=>{
  await d.click('.app-settings-button')
  await d.click('[data-settings-section=extensions]')
  await d.wait(()=>d.find('.canvas-plugin-settings'),'plugin settings')
}
const close = d=>d.click('.settings-modal .modal-close-button')
async function test(d) {
  await d.surface(1440,900)
  await d.click('.nav-button',['画板'])
  await d.click('.new-task-button',['新建画板'])
  await d.click('form button[type=submit]')
  await d.wait(()=>d.find('.canvas-start-actions button'),'empty canvas')
  await settings(d)
  await d.capture('extensions')
  await d.click('.canvas-plugin-tabs button',['插件安装'])
  // Only the OS file picker is substituted. The package goes through the application's real Main loader.
  await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},pkg)
  await d.click('.canvas-plugin-import button')
  await d.wait(()=>d.find('.canvas-plugin-confirm'),'permissions preview')
  await d.capture('preview')
  assert.equal(await d.evaluate(async()=> (await window.videoTool.listCanvasPlugins()).plugins.length),0)
  await d.click('.canvas-plugin-confirm button',['安装并启用'])
  await d.wait(()=>d.find(card+' [aria-checked=true]'),'enabled')
  await d.capture('installed')
  await close(d)
  await d.click('.canvas-start-actions button',['添加节点'])
  await d.wait(()=>d.find('.canvas-context-menu button',['角色连续性']),'new command')
  await d.capture('commands')
  await d.click('.canvas-context-menu button',['角色连续性'])
  await d.click('.canvas-plugin-node textarea')
  await d.type('shot01')
  await d.wait(()=>d.evaluate(()=>document.querySelector('.canvas-plugin-node textarea')?.value==='shot01'),'edit')
  await d.click('.canvas-plugin-node .workflow-node-footer button',undefined,0)
  await d.wait(()=>d.evaluate(()=>document.querySelector('.canvas-plugin-node')?.innerText.includes('已关联')),'linked text asset')
  await d.capture('node')
  await settings(d)
  await d.click(card+' [role=switch]')
  await d.wait(()=>d.find(card+' [aria-checked=false]'),'disabled')
  await close(d)
  await d.wait(()=>d.evaluate(()=>document.querySelector('.canvas-plugin-node pre')?.innerText==='shot01'),'fallback')
  await d.click('.nav-button',['工具箱'])
  await d.click('.toolbox-content > header button',['管理插件'])
  await d.click(card+' [role=switch]')
  await d.wait(()=>d.find(card+' [aria-checked=true]'),'enabled again')
  await close(d)
  await d.wait(()=>d.find('.toolbox-plugins .toolbox-directory'),'toolbox nodes')
  await d.capture('toolbox')
  await d.click('.toolbox-plugins .toolbox-directory',undefined,1)
  await d.wait(()=>d.evaluate(()=> document.querySelectorAll('.canvas-plugin-node textarea').length===2),'added to board')
  report.board=await d.evaluate(async()=> (await window.videoTool.getSessionState()).activeWorkspaceItem.id)
}
async function reopen(d) {
  await d.click('.nav-button',['画板'])
  await d.click('[data-workspace-item-id="'+report.board+'"]')
  await d.click('.react-flow__controls-fitview')
  await d.wait(()=>d.evaluate(()=>[...document.querySelectorAll('.canvas-plugin-node textarea')].some(el=>el.value==='shot01')),'reopen')
  await d.delay(500)
  await d.capture('restored')
  await settings(d)
  await d.click(card+' button',['卸载'])
  await d.click('.canvas-plugin-confirm button',['确认卸载'])
  await d.wait(()=>d.evaluate(async()=> (await window.videoTool.listCanvasPlugins()).statuses.length===0),'uninstalled')
  await close(d)
  await d.wait(()=>d.evaluate(()=>[...document.querySelectorAll('.canvas-plugin-node pre')].some(el=>el.innerText==='shot01')),'data retained')
}
const audit = fn=>async d=>{
  try { await fn(d) } catch(e){ await d.capture('failure');console.log(await d.evaluate(()=>document.body.innerText.slice(0,900)));throw e }
}
async function main() {
  await import('../examples/canvas-plugins/shot-cards/build.mjs')
  const {pack}=await import('../packages/canvas-plugin-sdk/registry.mjs')
  fs.writeFileSync(pkg,pack(path.join(root,'examples/canvas-plugins/shot-cards')))
  await launch(setup,'app',null,audit(test),{packaged:true})
  report.install=report.app
  await launch(setup,'app',null,audit(reopen),{packaged:true,restartPreferences:true})
  report.status='Passed'
}
main().catch(e=>{report.error=String(e.stack||e);console.error(e);process.exitCode=1})
  .finally(()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)))
