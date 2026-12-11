'use strict'
// Production Main, Preload, store, and application navigation; never replaces a product API.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url'), { createHash } = require('node:crypto')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, target) => { const value = path.relative(root, target); return value && !path.isAbsolute(value) && value !== '..' && !value.startsWith('..' + path.sep) }
if (!within(path.join(config.root, 'tmp'), config.profile) || !within(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) throw Error('Unsafe isolated profile')
app.setAppPath(config.applicationRoot); app.setName('HoodMagic'); app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { kind: 'production-application-offline-history', phase: config.phase, profile: config.profile, checks: [], network: [] }
let finished = false, window
const done = error => { if (finished) return; finished = true; result.status = error ? 'Failed' : 'Passed'; if (error) result.error = String(error.stack || error); fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2)); app.exit(error ? 1 : 0) }
process.on('uncaughtException', done); process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected actual network request')))
const wait = async (fn, label) => { const started = Date.now(); for (;;) { const value = await fn(); if (value) return value; if (Date.now() - started > 25000) throw Error('Timed out ' + label); await new Promise(resolve => setTimeout(resolve, 80)) } }
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { result.network.push('renderer'); callback({ cancel: true }) })
  window = await wait(() => BrowserWindow.getAllWindows().find(candidate => /\/renderer\/index.html/.test(candidate.webContents.getURL()) && !candidate.webContents.isLoading()), 'production window')
  window.setSize(1280, 800); window.webContents.setBackgroundThrottling(false)
  const ev = (fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'App ready')
  const capture = async name => { await ev(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); fs.writeFileSync(path.join(config.output, config.phase + '-' + name + '.png'), (await window.webContents.capturePage()).toPNG()) }
  const click = async (selector, text) => {
    const point = await wait(() => ev((selector, text) => { const element = [...document.querySelectorAll(selector)].find(element => element.getClientRects().length && !element.disabled && (!text || element.textContent.trim() === text || element.getAttribute('aria-label') === text || element.querySelector('strong')?.textContent === text || element.querySelector('span')?.textContent === text)); if (!element) return null; element.scrollIntoView({ block: 'nearest' }); const rect = element.getBoundingClientRect(); return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) } }, selector, text), 'control ' + selector + ' ' + text)
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
    await ev(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  const active = '.settings-retained-section:not([hidden]) '
  const navigation = async name => { await click('.settings-nav button', name); await wait(() => ev(selector => !!document.querySelector(selector), active + '.canonical-usage-panel'), name) }
  if (config.phase === 'init') {
    await ev(() => window.videoTool.getSessionState())
    await click('.topbar-settings-button'); await navigation('用量')
    await wait(() => ev(selector => document.querySelector(selector)?.textContent.includes('还没有生成记录'), active + '.canonical-usage-panel'), 'true empty state')
    if (await ev(selector => !!document.querySelector(selector), active + '.canonical-usage-pagination')) throw Error('Empty pagination should not appear')
    await capture('empty'); result.checks.push('real-empty-state-without-pagination'); done(); return
  }
  const expected = JSON.parse(fs.readFileSync(path.join(config.output, 'expected.json'), 'utf8'))
  const page = await ev(() => window.videoTool.queryGenerationHistory({ timezone: 'Asia/Shanghai' }))
  result.summary = page.summary; result.projection = page.projection
  for (const [key, value] of Object.entries(expected)) if (page.summary[key] !== value) throw Error('Unexpected ' + key + ': ' + page.summary[key] + ' != ' + value)
  if (new Set(page.items.map(record => record.mediaKind)).size !== 4) throw Error('Four media not visible')
  if (page.items.some(record => record.origin !== 'local_generation') || !page.items.some(record => record.sourceAvailability === 'deleted')) throw Error('Migration/deleted source contract failed')
  result.checks.push('four-media-real-Main-query', 'receipt-replay-no-duplicate', 'external-history-excluded', 'deleted-workflow-readable')
  await click('.topbar-settings-button')
  await navigation('用量')
  await wait(() => ev(selector => document.querySelector(selector)?.textContent.includes('87'), active + '.canonical-usage-scorecards'), 'Token cards')
  const refreshCount = await ev(selector => [...document.querySelector(selector).querySelectorAll('button')].filter(button => button.textContent.trim() === '刷新').length, active + '.canonical-usage-panel')
  if (refreshCount !== 1) throw Error('Expected one page refresh')
  if (config.phase === 'incomplete') {
    if (page.projection.state !== 'incomplete') throw Error('Corrupt receipt not identified')
    await wait(() => ev(selector => document.querySelector(selector).textContent.includes('更新未完成'), active + '.canonical-usage-panel'), 'incomplete UI')
    await capture('incomplete-retained-totals'); result.checks.push('incomplete-status-retains-real-totals'); done(); return
  }
  if (page.projection.state !== 'complete') throw Error('Complete projection expected')
  await capture('tokens-dark')
  await ev(selector => { const input = document.querySelector(selector); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'no-match-fixture'); input.dispatchEvent(new Event('input', { bubbles: true })) }, active + '.canonical-usage-search input')
  await click(active + 'button', '应用筛选')
  await wait(() => ev(selector => document.querySelector(selector)?.textContent.includes('没有匹配当前筛选的记录'), active + '.canonical-usage-panel'), 'filter no match')
  if (await ev(selector => !!document.querySelector(selector), active + '.canonical-usage-pagination')) throw Error('No-match pagination should not appear')
  await capture('filter-no-match'); result.checks.push('filtered-empty-distinct-from-no-history')
  await click(active + 'button', '重置')
  await wait(() => ev(selector => document.querySelector(selector)?.textContent.includes('87'), active + '.canonical-usage-scorecards'), 'reset same scope')
  await navigation('任务')
  await wait(() => ev(selector => document.querySelector(selector)?.querySelectorAll('.canonical-usage-record').length === 11, active + '.canonical-usage-panel'), 'task rows')
  await capture('tasks-dark')
  const attemptId = 'usage-' + createHash('sha256').update(JSON.stringify(['legacy-video', 'usage-source-video'])).digest('hex')
  await click(active + `[data-attempt-id="${attemptId}"] .canonical-usage-record-row > button`)
  await wait(() => ev(selector => document.querySelector(selector)?.textContent.includes('本地验收历史'), active + '.canonical-usage-details'), 'real historical details')
  await click(active + `[data-attempt-id="${attemptId}"] .canonical-usage-details > button`)
  await wait(() => ev(() => document.activeElement?.getAttribute('data-generation-source-id') === 'usage-source-video'), 'exact source focus')
  result.checks.push('task-details-real-preload-main', 'return-source-exact-chat')
  await capture('source-navigation')
  if (config.phase === 'restart') { result.checks.push('cross-process-restart'); done(); return }
  const installationIds = await ev(async () => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const result = []
    for (const displayName of ['验收 Ark 配置一', '验收 Ark 很长的连接名称二']) result.push((await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official', url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-offline-fixture-only', displayName })).id)
    return result
  })
  result.installationIds = installationIds
  await click('.topbar-select button[data-value]'); await click('.select-menu-option[data-value="light"]')
  await click('.topbar-settings-button'); await click('.settings-nav button', '供应商')
  await wait(() => ev(() => !!document.querySelector('.settings-provider-sidebar')), 'provider settings')
  await click('.settings-provider-group > button', '火山引擎')
  const selectChild = async () => { await click('.settings-provider-instance', '验收 Ark 配置一'); await wait(() => ev(() => document.querySelector('.settings-provider-sidebar [aria-pressed=true]')?.textContent.includes('验收 Ark 配置一')), 'selected child'); const selected = await ev(() => [...document.querySelectorAll('.settings-provider-sidebar [aria-pressed=true]')].map(item => item.textContent)); if (selected.length !== 1) throw Error('Parent and child both selected'); return selected }
  result.selected = await selectChild(); await capture('provider-child-light'); result.checks.push('one-selected-provider-child')
  await ev(() => { const input = document.querySelector('.settings-provider-sidebar input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '配置一'); input.dispatchEvent(new Event('input', { bubbles: true })) })
  await wait(() => ev(() => document.querySelectorAll('.settings-provider-instance').length === 1), 'provider child search')
  if (await ev(() => document.querySelectorAll('.settings-provider-sidebar [aria-pressed=true]').length) !== 1) throw Error('Search broke selection')
  await capture('provider-search-light'); result.checks.push('search-retains-parent-context')
  await navigation('用量'); window.webContents.setZoomFactor(1.5)
  await capture('tokens-light-150pct'); window.webContents.setZoomFactor(1)
  result.checks.push('single-refresh', 'light-theme-and-150pct')
  if (result.network.length) throw Error('Unexpected network observed')
  done()
}).catch(async error => { if (window && !window.isDestroyed()) { try { result.failureDom = await window.webContents.executeJavaScript('document.body.innerText'); fs.writeFileSync(path.join(config.output, config.phase + '-failure.png'), (await window.webContents.capturePage()).toPNG()) } catch {} } done(error) })
setTimeout(() => done(Error('Usage App audit timed out')), 120000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
