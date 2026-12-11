'use strict'

// Reuses one caller-owned packaged App and an existing animation/render.
// Direct business API calls are reads. Preferences and the reversible compile-error
// source edit use visible UI. This helper never launches, closes or reloads App.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const { readAnimationGeometry, assertAnimationGeometry, resetAnimationScroll } = require('./creative-harness-animation-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const hash = value => createHash('sha256').update(value).digest('hex')
const fileHash = file => hash(fs.readFileSync(file))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
function requireWithin(parent, file, label) {
  const relative = path.relative(path.resolve(parent), path.resolve(file))
  assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), label + ' must remain inside ' + parent)
}
async function waitFor(read, label, timeout = 20000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { const value = await read(); if (value) return value; await delay(60) }
  throw Error('Timeout: ' + label)
}

async function runCreativeHarnessAnimationFinalVisualAcceptance({ s, animationId = 'animation-588cc59099911357b05f360338e06c28', renderId, output = path.join(s.output, 'animation-final-visual') }) {
  assert(s?.app && s?.page && s?.profile, 'Reuse the caller unique packaged App and isolated profile.')
  requireWithin(path.join(root, 'tmp'), s.profile, 'Isolated profile')
  requireWithin(path.join(root, 'output/creative-harness'), output, 'Visual evidence')
  fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'animation-final-visual-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), animationId,
    evidenceClass: 'Caller unique packaged Windows App / production Main readback / existing animation and MP4 / actual UI / complete native-window captures',
    directBusinessPublicApiWrites: 0, uiBusinessEdits: ['reversible animation source save'], renderActionInvocations: 0, paidActionInvocations: 0, trustedIme: 'Unrun', visualReview: 'Unrun',
    checks: [], actions: [], captures: [], cleanup: {} }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const page = s.page, editor = () => page.getByTestId('animation-editor')
  const document = () => page.evaluate(id => window.videoTool.animation.get(id), animationId)
  const renders = () => page.evaluate(id => window.videoTool.animation.renders(id), animationId)
  const preferences = () => page.evaluate(() => window.videoTool.getSettings())
  const creativeConfiguration = () => page.evaluate(async () => {
    const [settings, extensions] = await Promise.all([window.videoTool.creative({ type: 'settings' }), window.videoTool.creative({ type: 'extensions' })])
    return { settings: settings.result, extensions: extensions.result }
  })
  const source = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const capture = async name => { const facts = await captureNativeWindow({ application: s.app, page, file: path.join(output, name + '.png') }); report.captures.push(facts); save(); return facts }
  const step = async (id, action) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await action()); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); report.failedStep = id; throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click()
    report.actions.push({ via: 'visible UI pointer', label, at: new Date().toISOString() }); save()
  }
  let ownedWindow, originalPreferences, originalWindow, initialDocument, initialRenders, initialCreativeConfiguration, selectedRender, runtime, injectedSource, sourceModified = false, requestsBefore
  const setWindow = async (width, height, zoom) => { await ownedWindow.evaluate((window, size) => { window.webContents.setZoomFactor(size.zoom); window.setSize(size.width, size.height) }, { width, height, zoom }); await paint() }
  const setPreferences = async ({ appearanceTheme, interfaceLanguage }) => {
    assert.equal(await page.locator('.settings-modal:visible').count(), 0, 'Do not take over another Settings draft.')
    await click(page.locator('.app-settings-button'), 'open Settings for visual preferences')
    await click(page.locator('.settings-nav').getByRole('button', { name: /^(通用|General)$/u, exact: true }), 'General settings')
    for (const [key, value, name, option] of [
      ['appearanceTheme', appearanceTheme, /^(选择界面主题|Select appearance theme)$/u, appearanceTheme === 'dark' ? /^(深色|Dark)$/u : /^(浅色|Light)$/u],
      ['interfaceLanguage', interfaceLanguage, /^(选择界面语言|Select interface language)$/u, interfaceLanguage === 'zh' ? /^中文$/u : /^English$/u],
    ]) {
      const control = page.getByRole('button', { name, exact: true })
      if (await control.getAttribute('data-value') !== value) {
        await click(control, 'open preference ' + key)
        await click(page.getByRole('option', { name: option, exact: true }), 'choose ' + key + ' ' + value)
        await page.keyboard.press('Escape')
      }
      await waitFor(async () => (await preferences())[key] === value, key + ' persisted by UI')
    }
    await click(page.locator('.settings-modal-header button').last(), 'close saved General Settings')
    await page.locator('.settings-modal').waitFor({ state: 'hidden' })
    await waitFor(() => page.evaluate(value => document.documentElement.dataset.theme === value.appearanceTheme && document.documentElement.lang === (value.interfaceLanguage === 'zh' ? 'zh-CN' : 'en-US'), { appearanceTheme, interfaceLanguage }), 'theme and locale applied')
  }
  const ensureSource = async () => { if (!await source().count()) await click(editor().getByRole('button', { name: /^(源码|Source)$/u, exact: true }), 'show existing source'); await source().waitFor() }
  const preview = async () => {
    const expectedRevision = (await document()).revision
    await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u, exact: true }), 'compile and preview locally')
    await waitFor(async () => {
      const facts = await editor().locator('.animation-preview-facts').innerText()
      if (!facts.includes(` r${expectedRevision} · `) || /内容已更改|Content changed/u.test(facts)) return false
      return editor().locator('.animation-stage img').evaluate(image => image.complete && image.naturalWidth > 0)
    }, 'current persisted revision preview finished and decoded')
  }
  const restoreSource = async () => {
    await ensureSource()
    const current = await source().inputValue()
    assert(current === injectedSource || current === initialDocument.content.source, 'Unexpected source edit: refusing to overwrite a sibling or human change.')
    if (current !== initialDocument.content.source) await source().fill(initialDocument.content.source)
    await click(editor().getByRole('button', { name: /^(保存|Save)$/u, exact: true }), 'restore exact original source through UI')
    const restored = await waitFor(async () => { const value = await document(); return value.content.source === initialDocument.content.source && !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()) ? value : false }, 'exact original source persisted')
    assert.deepEqual(restored.content, initialDocument.content, 'Restore must retain all original layers, tracks, parameters, assets and title.')
    sourceModified = false
    report.cleanup.source = { status: 'Passed', restoredRevision: restored.revision, sourceSha256: hash(restored.content.source), fullContentRetained: true }; save()
    return restored
  }
  try {
    await step('caller-package-existing-animation-and-render-preflight', async () => {
      assert.equal(await page.locator('.settings-modal:visible').count(), 0, 'Close caller Settings before this helper.')
      ownedWindow = await s.app.browserWindow(page)
      const senderId = await ownedWindow.evaluate(window => window.webContents.id)
      runtime = await s.app.evaluate(({ app, BrowserWindow }, senderId) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== senderId) throw Error('Requires the caller sole main App renderer.')
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), asar: app.getAppPath(), senderId }
      }, senderId)
      assert(runtime.packaged)
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
      report.packageIdentity = { ...runtime, executableSha256: fileHash(runtime.executable), asarSha256: fileHash(runtime.asar) }
      originalWindow = await ownedWindow.evaluate(window => ({ bounds: window.getBounds(), zoom: window.webContents.getZoomFactor() }))
      originalPreferences = await preferences(); assert(['dark', 'light'].includes(originalPreferences.appearanceTheme) && ['zh', 'en'].includes(originalPreferences.interfaceLanguage))
      initialDocument = await document(); assert.equal(initialDocument.id, animationId)
      initialCreativeConfiguration = await creativeConfiguration()
      const catalog = await page.evaluate(() => window.videoTool.animation.list())
      const catalogIndex = catalog.findIndex(value => value.id === animationId)
      assert(catalogIndex >= 0, 'The existing stable animation identity must be in the native catalog.')
      assert.deepEqual(catalog[catalogIndex], initialDocument)
      initialRenders = await renders()
      assert(initialRenders.every(value => ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.state)), 'Do not visually inspect over an active render.')
      selectedRender = initialRenders.find(value => (!renderId || value.id === renderId) && value.state === 'succeeded' && value.format === 'mp4')
      assert(selectedRender?.contentId && selectedRender.entryId, 'An existing successful registered MP4 is required; this helper never renders a replacement.')
      report.render = { id: selectedRender.id, state: selectedRender.state, sourceRevision: selectedRender.sourceRevision, contentId: selectedRender.contentId, entryId: selectedRender.entryId }
      if (typeof s.modelRequestCount === 'function') requestsBefore = await s.modelRequestCount()
      await setWindow(1440, 1000, 1)
      await click(page.getByRole('button', { name: /^(动画制作|Animation)$/u, exact: true }), 'open Animation entry')
      if (await editor().count()) {
        assert(!/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'Caller animation contains an unsaved draft; leave it untouched.')
        await click(editor().getByRole('button', { name: /^(返回动画列表|Back to animations)$/u, exact: true }), 'return to existing catalog for stable-identity selection')
      }
      const cards = page.locator('.animation-project')
      await waitFor(async () => await cards.count() === catalog.length, 'complete existing animation catalog visible')
      const visibleCatalog = await cards.evaluateAll(items => items.map(item => ({ title: item.querySelector('h2').textContent, version: item.querySelector('small').textContent })))
      const expectedCatalog = await page.evaluate(items => items.map(item => ({ title: item.content.title, version: `r${item.revision} · ${new Date(item.updatedAt).toLocaleString()}` })), catalog)
      assert.deepEqual(visibleCatalog, expectedCatalog, 'Visible catalog order and saved metadata must match the native stable-identity list.')
      assert.deepEqual((await page.evaluate(() => window.videoTool.animation.list())).map(value => ({ id: value.id, revision: value.revision, updatedAt: value.updatedAt })), catalog.map(value => ({ id: value.id, revision: value.revision, updatedAt: value.updatedAt })), 'Do not select through a stale catalog after a concurrent edit.')
      await click(cards.nth(catalogIndex), 'open existing animation by verified native catalog identity and visible order')
      await editor().waitFor(); await ensureSource(); assert.equal(await source().inputValue(), initialDocument.content.source)
      await preview()
      return { animationId, catalogIndex, catalogIds: catalog.map(value => value.id), visibleCatalog, initialRevision: initialDocument.revision, sourceSha256: hash(initialDocument.content.source), renderId: selectedRender.id, createdAnimations: 0, submittedRenders: 0 }
    })
    await step('existing-MP4-localized-zh-en-status', async () => {
      const views = []
      for (const interfaceLanguage of ['zh', 'en']) {
        await setPreferences({ appearanceTheme: 'dark', interfaceLanguage }); await setWindow(1440, 1000, 1)
        const card = editor().locator('.animation-outputs article[data-render-state="succeeded"]').filter({ hasText: `r${selectedRender.sourceRevision} · MP4` })
        assert.equal(await card.count(), 1, 'Existing MP4 revision must identify one result card.')
        await card.scrollIntoViewIfNeeded()
        const text = await card.locator(':scope > div:first-child > span').innerText()
        assert.equal(text, `${interfaceLanguage === 'zh' ? '已完成' : 'Succeeded'} · ${selectedRender.completedFrames}/${selectedRender.totalFrames}`)
        const geometry = await readAnimationGeometry(page); assertAnimationGeometry(geometry)
        await capture(`01-existing-MP4-${interfaceLanguage}`); views.push({ language: interfaceLanguage, state: await card.getAttribute('data-render-state'), text, geometry })
      }
      return { renderId: selectedRender.id, views }
    })
    await step('four-theme-language-narrow-real-parameter-controls', async () => {
      const views = []
      for (const [appearanceTheme, interfaceLanguage] of [['dark', 'zh'], ['dark', 'en'], ['light', 'zh'], ['light', 'en']]) {
        await setWindow(1440, 1000, 1); await setPreferences({ appearanceTheme, interfaceLanguage }); await setWindow(1000, 1100, 1.25)
        await click(editor().locator('.animation-mobile-tabs').getByRole('button', { name: /^(参数|Parameters)$/u, exact: true }), 'show responsive Parameters')
        await resetAnimationScroll(page)
        const topGeometry = await readAnimationGeometry(page); assert(topGeometry.viewport.width < 850); assertAnimationGeometry(topGeometry, { toolbarAtTop: true })
        await capture(`02-${appearanceTheme}-${interfaceLanguage}-narrow-top`)
        await editor().locator('.animation-inspector > .animation-section-heading').evaluate(heading => heading.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })); await paint()
        const controls = await page.evaluate(() => [...document.querySelectorAll('.animation-inspector > label')].slice(0, 5).map(label => {
          const control = label.querySelector('input,select,button'), box = control.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
          return { label: label.textContent.trim(), left: box.left, right: box.right, top: box.top, bottom: box.bottom, fullyVisible: box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, centreHit: control.contains(document.elementFromPoint(x, y)) }
        }))
        assert.equal(controls.length, 5)
        for (const control of controls) assert(control.fullyVisible && control.centreHit, 'Actual parameter is clipped or occluded: ' + JSON.stringify(control))
        const parametersGeometry = await readAnimationGeometry(page); assertAnimationGeometry(parametersGeometry)
        await capture(`02-${appearanceTheme}-${interfaceLanguage}-narrow-parameters`); views.push({ appearanceTheme, interfaceLanguage, controls, topGeometry, parametersGeometry })
      }
      return { views, preparation: 'Real Settings UI; window zoom and explicit heading scroll are screenshot preparation, not trusted scroll/IME evidence.' }
    })
    await step('light-zh-en-narrow-readonly-creative-extension-animation-settings', async () => {
      const views = []
      for (const interfaceLanguage of ['zh', 'en']) {
        await setWindow(1440, 1000, 1); await setPreferences({ appearanceTheme: 'light', interfaceLanguage }); await setWindow(1000, 1100, 1.25)
        await click(page.locator('.app-settings-button'), 'open read-only narrow Settings visual inspection')
        for (const [section, name] of [['assistant', /^(创作助手|Creative Assistant)$/u], ['extensions', /^(扩展|Extensions)$/u], ['animation', /^(动画环境|Animation environment)$/u]]) {
          await click(page.locator('.settings-nav').getByRole('button', { name, exact: true }), 'view read-only ' + section + ' settings')
          const panel = page.locator('.settings-retained-section:not([hidden]) > .creative-settings')
          await panel.waitFor({ state: 'visible' })
          if (section === 'animation') await panel.locator('output').waitFor({ state: 'visible' })
          await panel.locator(':scope > h2').evaluate(heading => heading.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' })); await paint()
          const facts = await panel.evaluate((element, section) => {
            const rect = node => { const box = node.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } }
            const visible = node => { const box = rect(node), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return { box, fullyVisible: box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight, centreHit: Boolean(hit && node.contains(hit)) } }
            const heading = element.querySelector(':scope > h2')
            const controls = section === 'animation'
              ? [...element.querySelectorAll(':scope > button')].slice(0, 3).map(control => ({ label: control.textContent.trim(), ...visible(control) }))
              : [...element.querySelectorAll(':scope > label')].slice(0, 3).map(label => { const control = label.querySelector('input,textarea,select,button'); return { label: label.textContent.trim(), ...visible(control) } })
            const panes = [document.querySelector('.settings-modal'), document.querySelector('.settings-content'), element].map(node => ({ className: node.className, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, box: rect(node) }))
            return { viewport: { width: innerWidth, height: innerHeight }, documentWidth: document.documentElement.scrollWidth, title: heading.textContent.trim(), heading: visible(heading), controls, panes }
          }, section)
          assert(facts.viewport.width < 850); assert(facts.documentWidth <= facts.viewport.width + 1)
          assert(facts.heading.fullyVisible && facts.heading.centreHit, 'Settings title is clipped or occluded: ' + section)
          assert.equal(facts.controls.length, 3)
          for (const control of facts.controls) assert(control.fullyVisible && control.centreHit, 'Settings first control group is clipped or occluded: ' + JSON.stringify(control))
          for (const pane of facts.panes) assert(pane.clientWidth > 0 && pane.scrollWidth <= pane.clientWidth + 1 && pane.box.left >= -1 && pane.box.right <= facts.viewport.width + 1, 'Settings horizontal overflow: ' + JSON.stringify(pane))
          const expectedTitle = section === 'assistant' ? (interfaceLanguage === 'zh' ? '创作助手' : 'Creative Assistant') : section === 'extensions' ? (interfaceLanguage === 'zh' ? 'Skills 与 MCP' : 'Skills & MCP') : (interfaceLanguage === 'zh' ? '动画环境' : 'Animation environment')
          assert.equal(facts.title, expectedTitle)
          await capture(`05-light-${interfaceLanguage}-narrow-settings-${section}`); views.push({ appearanceTheme: 'light', interfaceLanguage, section, ...facts })
        }
        await click(page.locator('.settings-modal-header button').last(), 'close read-only Settings and return to existing animation')
        await page.locator('.settings-modal').waitFor({ state: 'hidden' }); await editor().waitFor({ state: 'visible' })
      }
      assert.deepEqual(await creativeConfiguration(), initialCreativeConfiguration, 'Read-only settings inspection must retain Assistant configuration and every installed extension.')
      return { views, settingsNavigationClicksOnly: true, installs: 0, connectionTests: 0, modelTests: 0, environmentMaintenance: 0, preparation: 'Explicit heading scroll is screenshot preparation. Control visibility and hit tests are geometry assertions; human visual review remains Unrun.' }
    })
    await step('visible-compile-diagnostic-click-and-exact-source-restoration', async () => {
      await setWindow(1440, 1000, 1); await setPreferences({ appearanceTheme: 'dark', interfaceLanguage: 'zh' }); await ensureSource()
      assert.equal(await source().inputValue(), initialDocument.content.source)
      injectedSource = initialDocument.content.source + '\n}'
      sourceModified = true; await source().fill(injectedSource)
      await click(editor().getByRole('button', { name: /^(预览当前帧|Preview frame)$/u, exact: true }), 'compile deliberately invalid reversible source')
      const diagnostic = editor().locator('.animation-diagnostic').first(); await diagnostic.waitFor()
      const text = await diagnostic.innerText(), match = /^(\d+):(\d+) · (.+)$/su.exec(text); assert(match, 'Diagnostic must expose line, column and message.')
      await diagnostic.scrollIntoViewIfNeeded(); await paint()
      const visible = await diagnostic.evaluate(element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) }); assert(visible)
      await capture('03-visible-compile-diagnostic')
      await click(diagnostic, 'click diagnostic to locate source')
      const selection = await source().evaluate(field => ({ focused: document.activeElement === field, start: field.selectionStart, end: field.selectionEnd, length: field.value.length }))
      const expected = Math.min(injectedSource.length, injectedSource.split('\n').slice(0, Number(match[1]) - 1).reduce((length, line) => length + line.length + 1, 0) + Number(match[2]) - 1)
      assert(selection.focused); assert.equal(selection.start, expected); assert.equal(selection.end, Math.min(injectedSource.length, expected + 1))
      const invalidDocument = await document(); assert.equal(invalidDocument.content.source, injectedSource); assert.deepEqual({ ...invalidDocument.content, source: initialDocument.content.source }, initialDocument.content)
      const restored = await restoreSource(); await preview(); await waitFor(async () => await editor().locator('.animation-diagnostic').count() === 0, 'diagnostics clear after exact source restoration')
      await source().scrollIntoViewIfNeeded(); await capture('04-source-restored-preview')
      return { diagnostic: { text, line: Number(match[1]), column: Number(match[2]), selection }, invalidRevision: invalidDocument.revision, restoredRevision: restored.revision, exactContentRestored: true, renderSubmissions: 0 }
    })
    await step('render-ledger-package-and-caller-preferences-retained', async () => {
      assert.deepEqual((await document()).content, initialDocument.content)
      assert.deepEqual(await renders(), initialRenders, 'The existing render ledger must remain unchanged.')
      assert.deepEqual(await creativeConfiguration(), initialCreativeConfiguration, 'Assistant configuration and installed extensions must remain unchanged.')
      assert.equal(fileHash(runtime.executable), report.packageIdentity.executableSha256); assert.equal(fileHash(runtime.asar), report.packageIdentity.asarSha256)
      if (requestsBefore !== undefined) { const after = await s.modelRequestCount(); assert.equal(after, requestsBefore); report.modelRequests = after - requestsBefore } else report.modelRequests = 'Unrun: caller did not provide a request counter'
      await setWindow(1440, 1000, 1); await setPreferences(originalPreferences)
      await ownedWindow.evaluate((window, original) => { window.webContents.setZoomFactor(original.zoom); window.setBounds(original.bounds) }, originalWindow); await paint()
      report.cleanup.preferences = 'Passed'; report.cleanup.window = 'Passed'
      return { existingRenderCount: initialRenders.length, retainedRenderId: selectedRender.id, packageUnchanged: true, preferencesRestored: true, windowRestored: true }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    // Capture first. Restore only this helper's exact injected source, never a
    // different human/Agent edit. Other failure UI remains open for inspection.
    await capture('failure').catch(failure => { report.failureCaptureError = String(failure.message) })
    if (sourceModified && initialDocument) {
      try { await restoreSource() } catch (failure) { report.cleanup.source = { status: 'Failed', error: String(failure.stack || failure) } }
    }
    report.cleanup.preferences = report.cleanup.preferences || 'Unrun: failure state retained for inspection'
    report.cleanup.window = report.cleanup.window || 'Unrun: failure state retained for inspection'
  } finally { report.finishedAt = new Date().toISOString(); save() }
  return { status: report.status, report: reportFile, output, animationId, renderId: selectedRender?.id, checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error }
}

module.exports = { runCreativeHarnessAnimationFinalVisualAcceptance }
