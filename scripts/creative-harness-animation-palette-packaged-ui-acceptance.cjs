'use strict'

// Reuse the caller's sole packaged App. Only preferences use a direct write
// bridge for test setup; animation creation, edits and saving use visible UI.
// CDP composition and an explicit synthetic compositionend prepare and release
// the disabled visual state. Neither is OS IME acceptance. This helper never
// renders media or calls a supplier.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const digest = value => createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const labels = {
  animation: /^(动画制作|Animation)$/u, assistant: /^(创作助手|Creative Assistant)$/u,
  back: /^(返回动画列表|Back to animations)$/u, create: /^(新建动画|New animation)$/u,
  title: /^(动画名称|Animation title)$/u, source: /^(源码|Source)$/u,
  save: /^(保存|Save)$/u, render: /^(导出视频|Render video)$/u,
}
function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must be inside ' + parent)
}
async function waitFor(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const result = await read(); if (result) return result; await delay(60) }
  throw Error('Timeout: ' + label)
}
function colorChannels(value) {
  if (/^#[a-f\d]{6}$/iu.test(value)) return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16))
  const match = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/u.exec(value)
  assert(match && (match[4] === undefined || Number(match[4]) === 1), 'Expected an opaque RGB or six-digit token color: ' + value)
  return match.slice(1, 4).map(Number)
}
function contrast(first, second) {
  const luminance = value => colorChannels(value).map(channel => { const s = channel / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
  const values = [luminance(first), luminance(second)].sort((a, b) => a - b)
  return (values[1] + 0.05) / (values[0] + 0.05)
}
function assertPalette(facts, disabled) {
  assert.equal(facts.theme, 'light'); assert.equal(facts.disabled, disabled)
  assert.equal(Number(facts.opacity), 1, 'Primary controls must not rely on fading for their disabled palette.')
  assert.deepEqual(colorChannels(facts.background), colorChannels(disabled ? facts.tokens.disabledBackground : facts.tokens.brandBackground))
  assert.deepEqual(colorChannels(facts.color), colorChannels(disabled ? facts.tokens.disabledText : facts.tokens.brandText))
  assert(facts.borders.every(border => Number.parseFloat(border.width) === 0), 'Animation primary controls must retain zero decorative border width.')
  assert.equal(Number.parseFloat(facts.outlineWidth), 0)
  assert(facts.rect.width > 0 && facts.rect.height > 0 && facts.rect.left >= 0 && facts.rect.top >= 0 && facts.rect.right <= facts.viewport.width + 1 && facts.rect.bottom <= facts.viewport.height + 1, 'The captured primary control must fit within the actual viewport.')
  const ratio = contrast(facts.color, facts.background)
  if (!disabled) assert(ratio >= 4.5, 'Enabled primary text contrast is below 4.5:1: ' + ratio)
  return { ...facts, contrastRatio: ratio }
}
async function palette(locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element), box = element.getBoundingClientRect()
    return { disabled: element.disabled, label: element.textContent.trim(), theme: document.documentElement.dataset.theme, language: document.documentElement.lang,
      background: style.backgroundColor, color: style.color, opacity: style.opacity, cursor: style.cursor,
      borders: ['Top', 'Right', 'Bottom', 'Left'].map(side => ({ side, width: style['border' + side + 'Width'], style: style['border' + side + 'Style'], color: style['border' + side + 'Color'] })), outlineWidth: style.outlineWidth,
      tokens: { brandBackground: style.getPropertyValue('--brand-solid').trim(), brandText: style.getPropertyValue('--brand-on-solid').trim(), disabledBackground: style.getPropertyValue('--state-disabled-bg').trim(), disabledText: style.getPropertyValue('--state-disabled-text').trim() },
      rect: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height }, viewport: { width: innerWidth, height: innerHeight } }
  })
}

async function runCreativeHarnessAnimationPalettePackagedAcceptance({ s, output = path.join(s.output, 'animation-palette'), returnProjectId }) {
  assert(s?.app && s?.page && s?.profile, 'Reuse the caller unique packaged App and isolated profile.')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Animation palette evidence'); fs.mkdirSync(output, { recursive: true })
  const marker = 'PALETTE_' + randomUUID().replaceAll('-', '_'), compositionText = '\n// ' + marker + ' browser composition'
  const sourceText = 'function render(context: AnimationContext) { const { ctx } = context; ctx.fillStyle = "#41b377"; ctx.fillRect(10, 10, 80, 60); }'
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Caller unique packaged Windows App / actual UI + native window capture + read-only computed styles / CDP composition only as visual-state preparation',
    osImeEvidence: 'Unrun by this helper; CDP composition is not OS IME evidence', preferencePresetViaPublicApi: true, businessPublicApiWrites: 0, paidRequests: 0, mediaRenders: 0, checks: [], actions: [], captures: [] }
  const file = path.join(output, 'animation-palette-ui-report.json'), saveReport = () => fs.writeFileSync(file, JSON.stringify(report, null, 2))
  const step = async (id, run) => { const row = { id, status: 'Running' }; report.checks.push(row); saveReport(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { saveReport() } }
  const click = async (locator, label) => { if (s.click) await s.click(locator, 'animation palette: ' + label); else { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() } report.actions.push({ via: 'actual UI pointer', label }); saveReport() }
  const editor = () => s.page.getByTestId('animation-editor'), source = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  const render = () => editor().getByRole('button', { name: labels.render, exact: true }), nav = label => s.page.locator('.app-navigation-rail').getByRole('button', { name: label, exact: true })
  const stageReady = () => s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const preset = patch => s.page.evaluate(patch => window.videoTool.patchUserPreferences({ clientId: 'creative-animation-palette-acceptance', operationId: crypto.randomUUID(), sequence: Date.now(), patch }), patch)
  const prepareCapture = async () => {
    // Explicit screenshot view preparation only; not native-scroll evidence.
    await s.page.evaluate(() => { for (const selector of ['.view-stage', '.animation-editor', '.animation-stage-column']) for (const element of document.querySelectorAll(selector)) { element.scrollTop = 0; element.scrollLeft = 0 } })
    await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  const capture = async name => { const facts = await captureNativeWindow({ application: s.app, page: s.page, file: path.join(output, name + '.png') }); report.captures.push(facts); saveReport() }
  const saveEditor = async () => {
    await click(editor().getByRole('button', { name: labels.save, exact: true }), 'save through production Main')
    await waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'animation save completion')
  }
  let runtime, preferences, animationId, baseline, cdp, composing = false, safeSession = false, requestsBefore
  const readDocument = () => s.page.evaluate(id => window.videoTool.animation.get(id), animationId)
  const endVisualComposition = async () => {
    if (cdp) await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
    // This is a declared synthetic visual-state reset, not a claim that CDP
    // cancellation or insertion reproduced a real IME commit in Electron.
    await source().evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })))
    await waitFor(() => render().isEnabled(), 'synthetic visual compositionend re-enables Render video')
    composing = false
  }
  const settledPalette = async disabled => {
    let consecutive = 0
    return waitFor(async () => {
      const facts = await palette(render()), expectedBackground = disabled ? facts.tokens.disabledBackground : facts.tokens.brandBackground, expectedText = disabled ? facts.tokens.disabledText : facts.tokens.brandText
      const matches = facts.disabled === disabled && Number(facts.opacity) === 1 &&
        JSON.stringify(colorChannels(facts.background)) === JSON.stringify(colorChannels(expectedBackground)) &&
        JSON.stringify(colorChannels(facts.color)) === JSON.stringify(colorChannels(expectedText))
      consecutive = matches ? consecutive + 1 : 0
      return consecutive >= 2 && facts
    }, 'actual primary CSS transition settles on ' + (disabled ? 'disabled' : 'enabled') + ' tokens')
  }
  try {
    await step('caller-packaged-app-isolated-profile-and-light-preset', async () => {
      const caller = await s.app.browserWindow(s.page), owner = await caller.evaluate(window => ({ id: window.webContents.id }))
      runtime = await s.app.evaluate(({ app, BrowserWindow }, owner) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== owner.id) throw Error('The caller must own the unique real App renderer.')
        const window = windows[0]; return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), appWebContentsId: window.webContents.id, bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }
      }, owner)
      assert(runtime.packaged); assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      requireWithin(fs.realpathSync(path.join(root, 'tmp')), fs.realpathSync(runtime.profile), 'Actual packaged profile')
      assert.equal(fs.realpathSync(runtime.profile).toLowerCase(), fs.realpathSync(s.profile).toLowerCase()); safeSession = true
      const settings = await s.page.evaluate(() => window.videoTool.getSettings()); preferences = { appearanceTheme: settings.appearanceTheme, interfaceLanguage: settings.interfaceLanguage }
      requestsBefore = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      await preset({ appearanceTheme: 'light', interfaceLanguage: 'en' }); await s.page.reload(); await s.page.locator('.app-settings-button').waitFor()
      await s.app.evaluate(({ BrowserWindow }, id) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === id); window.setSize(1440, 1000); window.webContents.setZoomFactor(1) }, runtime.appWebContentsId)
      report.runtime = runtime; return { existingCallerAppReused: true, isolatedProfileVerified: true, theme: 'light', language: 'en', setup: 'public preference patch; Renderer reload, no business mutation API' }
    })
    await step('native-create-and-save-dedicated-palette-animation', async () => {
      const before = await s.page.evaluate(() => window.videoTool.animation.list())
      await click(nav(labels.animation), 'open animation workspace'); await stageReady()
      if (await editor().count()) await click(editor().getByRole('button', { name: labels.back, exact: true }), 'return to animation catalog')
      await click(s.page.getByRole('button', { name: labels.create, exact: true }), 'create independent palette animation'); await editor().waitFor()
      const created = await waitFor(async () => { const added = (await s.page.evaluate(() => window.videoTool.animation.list())).filter(item => !before.some(old => old.id === item.id)); assert(added.length <= 1); return added[0] }, 'new native animation identity')
      animationId = created.id; report.animationId = animationId
      await editor().getByRole('textbox', { name: labels.title, exact: true }).fill(marker)
      await click(editor().getByRole('button', { name: labels.source, exact: true }), 'open editable source'); await source().fill(sourceText); await saveEditor()
      baseline = await readDocument(); assert.equal(baseline.content.source, sourceText)
      return { animationId, revision: baseline.revision, sourceSha256: digest(sourceText), businessMutationPath: 'real create/title/source/save controls' }
    })
    await step('light-enabled-primary-uses-opaque-brand-palette-without-border', async () => {
      await waitFor(() => render().isEnabled(), 'enabled Render video control'); await prepareCapture()
      const facts = assertPalette(await settledPalette(false), false); assert.equal(facts.language, 'en-US')
      await capture('01-light-enabled-primary'); return { palette: facts }
    })
    await step('light-disabled-primary-uses-explicit-disabled-palette-during-cdp-composition', async () => {
      await click(source(), 'focus real source textbox'); await source().press('Control+End')
      cdp = await s.page.context().newCDPSession(s.page)
      composing = true
      await cdp.send('Input.imeSetComposition', { text: compositionText, selectionStart: compositionText.length, selectionEnd: compositionText.length })
      await waitFor(async () => !await render().isEnabled(), 'production composing state disables Render video')
      assert.equal(await source().inputValue(), sourceText + compositionText)
      const unchanged = await readDocument(); assert.deepEqual(unchanged, baseline, 'Composition must not auto-save an unfinished source edit.')
      await prepareCapture(); const facts = assertPalette(await settledPalette(true), true); assert.equal(facts.cursor, 'not-allowed')
      await capture('02-light-disabled-primary-browser-composition')
      return { preparation: 'CDP Input.imeSetComposition targeting actual source textbox; synthetic browser composition, not OS IME', unfinishedSourceRetained: true, storedRevisionUnchanged: unchanged.revision, palette: facts }
    })
    await step('synthetic-composition-end-then-normal-ui-save-restores-enabled-primary', async () => {
      // Chromium Input.insertText does not reliably end an already active
      // composition in packaged Electron. Explicitly cancel that visual-state
      // preparation, then make and save a normal UI edit. This is not presented
      // as evidence of an OS or CDP composition commit.
      await endVisualComposition()
      await source().fill(sourceText + compositionText); await saveEditor()
      const document = await readDocument(); assert.equal(document.content.source, sourceText + compositionText); assert(document.revision > baseline.revision)
      await prepareCapture(); const facts = assertPalette(await settledPalette(false), false); await capture('03-light-primary-reenabled-after-real-save')
      const requestsAfter = typeof s.modelRequestCount === 'function' ? await s.modelRequestCount() : undefined
      if (requestsBefore !== undefined) assert.equal(requestsAfter, requestsBefore, 'Palette acceptance must not make model requests.')
      assert.equal((await s.page.evaluate(id => window.videoTool.animation.renders(id), animationId)).length, 0)
      return { palette: facts, preparationEndedBy: 'CDP empty composition plus explicit synthetic DOM compositionend; followed by normal textarea fill and UI Save; not OS IME or CDP commit evidence', revision: document.revision, sourceSha256: digest(document.content.source), persistedByProductionMain: true, mediaRenders: 0, modelRequestsBefore: requestsBefore, modelRequestsAfter: requestsAfter }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally {
    const restore = { status: 'Passed', compositionEnded: !composing, preferences: !preferences, geometry: false, originalProject: !returnProjectId }
    try {
      if (composing) { await endVisualComposition(); restore.compositionEnded = true }
      if (cdp) await cdp.detach()
      if (safeSession && animationId && await editor().count()) await saveEditor()
    } catch (error) { restore.status = 'Failed'; restore.compositionError = String(error.stack || error) }
    try {
      if (safeSession && preferences) { await preset(preferences); await s.page.reload(); await s.page.locator('.app-settings-button').waitFor(); restore.preferences = true }
      if (safeSession && returnProjectId) {
        await click(nav(labels.assistant), 'return to caller creative project'); await stageReady()
        const snapshot = (await s.page.evaluate(() => window.videoTool.creative({ type: 'snapshot' }))).snapshot, project = snapshot.projects.find(project => project.id === returnProjectId)
        assert(project, 'Caller parent project must remain available.')
        const escaped = project.value.title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), row = s.page.locator('.creative-project-row').filter({ hasText: new RegExp('^' + escaped + '$', 'u') })
        await row.waitFor({ state: 'attached' }); if (!await row.isVisible()) await click(s.page.locator('.creative-tree-toggle'), 'open caller parent tree')
        await click(row, 'restore caller selected parent'); await stageReady(); restore.originalProject = true
      }
    } catch (error) { restore.status = 'Failed'; restore.viewError = String(error.stack || error) }
    try { if (safeSession) { await s.app.evaluate(({ BrowserWindow }, original) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.id === original.appWebContentsId); if (!window) throw Error('Original caller window unavailable.'); window.setBounds(original.bounds); window.webContents.setZoomFactor(original.zoom) }, runtime); restore.geometry = true } }
    catch (error) { restore.status = 'Failed'; restore.geometryError = String(error.stack || error) }
    if (!safeSession) { restore.status = 'Unrun'; restore.reason = 'Packaged isolated-profile preconditions were not established.' }
    if (report.status === 'Passed' && restore.status !== 'Passed') report.status = 'Failed'
    report.restoration = restore; report.finishedAt = new Date().toISOString(); saveReport()
  }
  assert.equal(report.status, 'Passed', 'Animation palette acceptance or restoration failed; inspect ' + file)
  return report
}

module.exports = { runCreativeHarnessAnimationPalettePackagedAcceptance, colorChannels, contrast, assertPalette }
