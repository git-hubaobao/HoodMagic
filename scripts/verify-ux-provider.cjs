'use strict'
// U04. The desktop bridge is observed read-only. Only provider directory traffic
// is simulated, using the existing Main transport and an empty, isolated project.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { applicationRoot, root, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { fixtureRoutes, assertFixtureRequests } = require('./provider-settings-lifecycle-acceptance.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/ux-provider-'))
const output = path.join(root, 'output/ux-20261216/A', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const build = () => ['main/index.js', 'preload/index.cjs', 'renderer/index.html'].map(file => fileHash(path.join(applicationRoot, 'out', file)))
const report = { status: 'Unrun', build: build(), checks: [], realProviders: 'Unrun' }
const draft = '保留这份草稿，先把分镜节奏调整到 5 秒。'
const form = '.settings-provider-detail .settings-provider-form '
const prompt = '.creative-composer textarea'
async function verify(d) {
  const fill = async (selector, value) => {
    await d.click(selector)
    await d.key('A', ['control'])
    assert.ok(await d.evaluate(selector => document.activeElement?.matches(selector), selector))
    await d.main((id, value) => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.insertText(value), d.getWindowId(), value)
    await d.wait(() => d.evaluate((selector, value) => document.querySelector(selector)?.value === value, selector, value), selector)
  }
  const models = () => d.evaluate(() => window.videoTool.listManagedProviderModels())
  const read = () => d.evaluate(() => window.videoTool.listProviderInstallations())
  const model = async () => (await models()).find(m => m.lifecycle === 'managed' && m.upstreamModel === 'gemini-3.8-flash')
  const session = () => d.evaluate(() => document.querySelector('.creative-composer')?.dataset.sessionId)
  await d.surface(1280,820)
  report.stage = 'empty project, draft'
  assert.equal((await models()).length,0)
  assert.equal((await read()).length,0)
  await fill(prompt,draft)
  report.session = await session()
  assert.ok(report.session)
  await d.capture('draft')
  report.stage = 'settings'
  await d.click('.app-settings-button')
  await d.click('[data-settings-section=api]')
  const google = '.settings-provider-group[data-provider-order-id=google]'
  await d.click(google+' .settings-provider-group-add')
  await d.capture('configuration')
  const service = form+'button[aria-label="选择服务"]'
  await d.click(service)
  report.hit = await d.evaluate(() => {
    const element = document.querySelector('[role=option][data-value="google.text"]')
    if (!element) return null
    const { x, y, width, height } = element.getBoundingClientRect()
    const describe = node => node.outerHTML.split('>')[0].slice(0,250)
    return { parent:describe(element.closest('.select-menu-popover')), inert:element.closest('[inert]')?.className,
      hits:document.elementsFromPoint(x + width / 2, y + height / 2).map(describe) }
  })
  await d.wait(() => d.evaluate(() => {
    const option = document.querySelector('[role=option][data-value="google.text"]')
    if (!option) return false
    const { x, y, width, height } = option.getBoundingClientRect()
    return option.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }), 'visible service choice')
  report.option = await d.find('[role=option][data-value="google.text"]')
  await d.click('[role=option][data-value="google.text"]')
  await d.wait(() => d.evaluate(selector => document.querySelector(selector)?.getAttribute('aria-expanded')==='false' && !document.querySelector('.select-menu-popover'), service), 'single choice closed')
  assert.ok(await d.evaluate(selector => document.activeElement?.matches(selector), service))
  report.checks.push('single choice closes and returns focus')
  await fill(form+'input[aria-label="配置名称"]','Offline directory')
  await fill(form+'input[name=baseUrl]','https://generativelanguage.googleapis.com/v1beta')
  await fill(form+'input[name=apiKey]','provider-chain-synthetic-ux')
  await d.click(form+'button[type=submit]')
  const provider = await d.wait(async () => (await read()).find(p => p.displayName==='Offline directory'), 'saved connection')
  assert.equal(provider.serviceScope,'google.text')
  await d.wait(() => d.evaluate(() => document.querySelector('.settings-provider-detail input[name=apiKey]')?.value===''), 'saved key cleared')
  report.stage = 'offline directory'
  await d.click('.settings-provider-detail button',['拉取模型','同步模型'])
  const rows = await d.wait(() => d.evaluate(() => {
    const list = [...document.querySelectorAll('.settings-preview-row')]
    return list.length && list.map(row => ({ upstream:row.querySelector('span > small')?.textContent, disabled:row.querySelector(':scope > input').disabled, label:row.querySelector(':scope > input').getAttribute('aria-label') }))
  }), 'preview')
  report.rows = rows
  const reviewed = rows.find(row => row.upstream === 'gemini-3.8-flash')
  assert.ok(reviewed && !reviewed.disabled)
  assert.ok(rows.find(row => row.upstream === 'gemini-native-unreviewed')?.disabled)
  assert.equal((await models()).filter(m=>m.lifecycle==='managed').length,0)
  await d.capture('available-and-unsupported')
  report.checks.push('fetch adds no managed models, unknown model disabled')
  await d.click('.settings-preview-row > input',[reviewed.label])
  await d.click('[data-modal-top=true] footer button',['添加所选模型'])
  report.stage = 'enable and default'
  const added = await d.wait(model,'added model')
  if (!added.enabled) {
    await d.click('.media-model-row button[aria-label="启用模型"]')
    await d.wait(async () => (await model())?.enabled,'enabled')
  }
  if (!(await model()).isDefault) await d.click('.media-model-row button[aria-label="设为默认模型"]')
  await d.wait(async () => (await model())?.isDefault,'default')
  assert.equal((await model()).providerInstallationId,provider.id)
  assert.equal(await d.evaluate(async () => (await window.videoTool.listProviderRuntimeCatalog()).defaults.text),added.id)
  await d.capture('default-text')
  report.checks.push('saved connection, enabled reviewed model, default read back through Main')
  report.stage = 'return to draft'
  await d.key('Escape')
  await d.wait(() => d.evaluate(() => !document.querySelector('.settings-modal')), 'settings closed')
  assert.equal(await session(),report.session)
  assert.equal(await d.evaluate(selector => document.querySelector(selector).value,prompt),draft)
  const saved = await d.evaluate(async id => (await window.videoTool.creative({type:'snapshot'})).snapshot.sessions.find(s=>s.id===id)?.value.draft,report.session)
  assert.equal(saved,draft)
  await d.capture('same-session')
  report.checks.push('same conversation ID and intact local and persisted drafts')
}
launch({run,output,report},'U04',{file:path.join(run,'offline.hoodcreative'),createTitle:'离线配置测试'}, async d => {
  try { await verify(d) } catch(error) {
    report.detail = await d.evaluate(() => ({ visible:document.body.innerText.slice(-1200), focus:document.activeElement?.getAttribute('aria-label') })).catch(()=>null)
    await d.capture('failure').catch(()=>{})
    throw error
  }
}, {providerRoutes:fixtureRoutes()}).then(()=>{
  const requests = fs.readFileSync(path.join(output,'U04-requests.ndjson'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
  assertFixtureRequests(requests)
  report.checks.push('one simulated GET, no generation and no outside network')
  assert.deepEqual(report.build,build())
  report.status='Passed'
}).catch(error=>{ report.status='Failed'; report.error=String(error.stack); process.exitCode=1 }).finally(()=>{
  fs.writeFileSync(path.join(output,'U04.json'),JSON.stringify(report,null,2))
  console.log(output,report.status,report.stage,report.checks,report.detail,report.error??'')
})
