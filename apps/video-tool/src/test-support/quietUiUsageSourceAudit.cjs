'use strict'
// Offline saved history is projected by production Main; the UI follows the real source action.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, target) => { const p = path.relative(root, target); return !path.isAbsolute(p) && p !== '..' && !p.startsWith('..' + path.sep) }
if (!within(path.join(config.root, 'tmp'), config.profile) || !within(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) throw Error('Unsafe test profile')
app.setAppPath(config.applicationRoot); app.setName('HoodMagic'); app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
let finished = false
const result = { kind: 'production-application-offline-usage-source', records: [], network: [], errors: [] }
const done = error => { if (finished) return; finished = true; result.ok = !error; if (error) result.error = String(error.stack || error); fs.writeFileSync(path.join(config.output, 'usage-source-result.json'), JSON.stringify(result, null, 2)); app.exit(error ? 1 : 0) }
process.on('uncaughtException', done); process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => { result.network.push('main'); done(Error('Unexpected network')) })
const wait = async (fn, label) => { const start = Date.now(); for (;;) { const value = await fn(); if (value) return value; if (Date.now() - start > 18000) throw Error('Timed out ' + label); await new Promise(r => setTimeout(r, 50)) } }
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { result.network.push('renderer'); callback({ cancel: true }) })
  const window = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'production Main window')
  window.setSize(1266, 813)
  const ev = (fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.generation-source-anchor')), 'saved messages')
  const click = async selector => {
    const point = await wait(() => ev(selector => { const e = [...document.querySelectorAll(selector)].find(e => e.getClientRects().length); if (!e || e.disabled) return; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } }, selector), selector)
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
    await ev(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  const state = () => ev(id => { const e = document.querySelector(`[data-generation-source-id="${id}"]`), cs = getComputedStyle(e), a = document.activeElement, sources = []; for (const sheet of document.styleSheets) { const scan = rules => { for (const rule of rules) { if (rule.selectorText) { try { if (e.matches(rule.selectorText) && /background|color/.test(rule.style.cssText)) sources.push({ selector: rule.selectorText, style: rule.style.cssText }) } catch {} } else if (rule.cssRules) scan(rule.cssRules) } }; try { scan(sheet.cssRules) } catch {} } return { background: cs.backgroundColor, target: e.dataset.generationSourceId, tabIndex: e.tabIndex, activeId: a.getAttribute('data-generation-source-id'), focusVisible: a.matches(':focus-visible'), activeTag: a.tagName, rect: e.getBoundingClientRect().toJSON(), sources } }, config.messageId)
  for (const theme of ['dark', 'light']) {
    await click('.topbar-select button[data-value]'); await click(`.select-menu-option[data-value="${theme}"]`)
    await ev(() => document.activeElement.blur()); await ev(() => new Promise(r => setTimeout(r, 250)))
    const before = await state()
    // Observe native scrolling without replacing its behavior or any product API.
    await ev(() => { window.__usageSourceScrolls = []; const native = Element.prototype.scrollIntoView; if (!window.__usageNativeScroll) { window.__usageNativeScroll = native; Element.prototype.scrollIntoView = function (options) { if (this.hasAttribute('data-generation-source-id')) window.__usageSourceScrolls.push({ id: this.getAttribute('data-generation-source-id'), options }); return native.call(this, options) } } })
    await click('.topbar-settings-button')
    await wait(() => ev(() => !!document.querySelector('.settings-nav')), 'settings')
    const navIndex = await ev(() => [...document.querySelectorAll('.settings-nav button')].findIndex(b => ['Usage', '用量'].includes(b.textContent.trim())))
    if (navIndex < 0) throw Error('Usage navigation unavailable')
    await click(`.settings-nav button:nth-child(${navIndex + 1})`)
    await click(`.settings-retained-section:not([hidden]) [data-attempt-id="${config.attemptId}"] .canonical-usage-record-row > button`)
    fs.writeFileSync(path.join(config.output, 'usage-details-' + theme + '.png'), (await window.webContents.capturePage()).toPNG())
    await click(`.settings-retained-section:not([hidden]) [data-attempt-id="${config.attemptId}"] .canonical-usage-details > button`)
    try { await wait(() => ev(id => document.activeElement?.getAttribute('data-generation-source-id') === id, config.messageId), 'exact source activeElement') } catch (error) { result.failureDom = await ev(() => ({text: document.body.innerText, active: document.activeElement.outerHTML, scrolls:window.__usageSourceScrolls})); fs.writeFileSync(path.join(config.output, 'failure.png'), (await window.webContents.capturePage()).toPNG()); throw error }
    await ev(() => new Promise(r => setTimeout(r, 300)))
    const after = await state(), scrolls = await ev(() => window.__usageSourceScrolls)
    if (before.background !== after.background || after.tabIndex !== -1 || after.activeId !== config.messageId) throw Error('Source focus changed background, ID, or focus contract')
    if (!scrolls.some(s => s.id === config.messageId && s.options?.block === 'center')) throw Error('Actual source scroll missing')
    if (await ev(() => !!document.querySelector('.settings-dialog'))) throw Error('Settings failed to close')
    const metadata = await ev(() => ({ theme: document.documentElement.dataset.theme, language: document.documentElement.lang, viewport: [innerWidth, innerHeight] }))
    fs.writeFileSync(path.join(config.output, 'usage-source-' + theme + '.png'), (await window.webContents.capturePage()).toPNG())
    result.records.push({ ...metadata, zoom: window.webContents.getZoomFactor(), action: 'Settings Usage > measurement details > Return to source (native mouse input)', before, after, scrolls })
  }
  if (result.network.length) throw Error('Network observed')
  done()
}).catch(done)
setTimeout(() => done(Error('Usage source audit timed out')), 90000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
