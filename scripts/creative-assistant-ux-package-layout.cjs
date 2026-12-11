'use strict'

// Run only against the caller-owned packaged App. Preferences are changed with
// real controls; evaluate is limited to layout/style inspection and window QA.
const assert = require('node:assert/strict')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { readWindowGeometry } = require('./creative-assistant-ux-window-geometry.cjs')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const settingsLabels = /^(通用|General)$/u
const expectedSections = ['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks']

async function waitForReadyComposer(t, primary, fact) {
  const composer = t.s.page.getByTestId('creative-composer')
  const started = Date.now()
  Object.assign(fact, { status: 'Unrun', timeoutMs: 12000, startedAt: new Date(started).toISOString(), waitStartedAt: null, deadlineAt: null, waitElapsedMs: 0 })
  try {
    fact.sessionId = await composer.getAttribute('data-session-id')
    fact.buttonBefore = { enabled: await primary.isEnabled(), disabled: await primary.isDisabled() }
    assert(fact.sessionId, 'Green button inspection requires the actual selected session')
    const snapshot = await t.s.snapshot(), session = snapshot.sessions.find(value => value.id === fact.sessionId)
    assert(session?.projectId, 'Selected composer session must exist in the actual Main snapshot')
    const project = snapshot.projects.find(value => value.id === session.projectId)
    assert(project, 'Selected composer session must have its actual Main parent project')
    fact.session = { id: session.id, projectId: session.projectId, revision: session.revision, lifecycle: session.value.lifecycle }
    fact.project = { id: project.id, revision: project.revision, lifecycle: project.value.lifecycle }
    fact.mainReadiness = (await t.api({ type: 'readiness', projectId: project.id, sessionId: session.id })).result
    fact.readinessCheckedAt = new Date().toISOString()
    assert.equal(fact.mainReadiness?.canSubmit, true, 'Actual selected-session Main readiness must permit input')
    assert.equal(fact.mainReadiness?.model?.state, 'ready', 'Actual selected-session Main model must be ready')
    const waitStarted = Date.now()
    fact.waitStartedAt = new Date(waitStarted).toISOString()
    fact.deadlineAt = new Date(waitStarted + fact.timeoutMs).toISOString()
    try {
      await waitFor(async () => {
        fact.lastObservedSessionId = await composer.getAttribute('data-session-id')
        assert.equal(fact.lastObservedSessionId, session.id, 'Green button wait must retain the same selected session')
        return primary.isEnabled()
      }, 'same selected-session composer enabled after confirmed Main readiness', 12000)
    } finally { fact.waitElapsedMs = Date.now() - waitStarted }
    fact.status = 'Passed'
  } catch (error) { fact.status = 'Failed'; throw error }
  finally {
    fact.elapsedMs = Date.now() - started
    fact.finishedAt = new Date().toISOString()
    t.save()
  }
}

async function waitForAssistantSettings(t, settle, fact) {
  const started = Date.now()
  Object.assign(fact, { status: 'Unrun', timeoutMs: 12000, startedAt: new Date(started).toISOString() })
  const read = () => t.s.page.evaluate(() => {
    const selected = document.querySelector('.settings-nav button[aria-pressed="true"]')
    const panel = [...document.querySelectorAll('.creative-settings')].find(element => !element.closest('[hidden]') && element.getBoundingClientRect().width > 0)
    const model = panel?.querySelector('button[aria-label="默认文本模型"],button[aria-label="Default text model"]')
    const modelLabel = model?.textContent?.trim() ?? ''
    const modelState = !model ? 'missing' : /^(正在加载模型…|Loading models…)$/u.test(modelLabel) ? 'loading' : /^(模型暂不可用|Models unavailable)$/u.test(modelLabel) ? 'failed' : 'ready'
    return { selectedSection: selected?.getAttribute('data-settings-section'), panelVisible: !!panel, panelHeading: panel?.querySelector('h2')?.textContent, modelState, modelLabel, modelDisabled: model?.disabled, runtimeState: panel?.querySelector('[data-runtime-state]')?.getAttribute('data-runtime-state') }
  })
  const complete = value => value.selectedSection === 'assistant' && value.panelVisible && /^(创作助手|Creative Assistant)$/u.test(value.panelHeading ?? '') && ['ready', 'failed'].includes(value.modelState)
  try {
    fact.before = await read()
    await waitFor(async () => { fact.observed = await read(); return complete(fact.observed) }, 'selected assistant panel and completed real model-list state', 12000)
    await settle()
    fact.settled = await read()
    assert(complete(fact.settled), 'Assistant settings must retain matching navigation/panel and completed model-list state after actual animation settle')
    fact.status = 'Passed'
  } catch (error) { fact.status = 'Failed'; throw error }
  finally { fact.elapsedMs = Date.now() - started; fact.finishedAt = new Date().toISOString(); t.save() }
}

async function run(t) {
  const p = t.s.page
  const state = await p.evaluate(() => ({ theme: document.documentElement.dataset.theme, language: document.documentElement.lang }))
  const measurements = []
  const settle = () => p.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await Promise.all(document.getAnimations().filter(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const openSettings = async () => {
    await t.s.click(p.locator('.app-settings-button'), 'ordinary settings entry defaults to General')
    await p.locator('.settings-modal').waitFor()
    assert.equal(await p.locator('.settings-nav button[aria-pressed="true"]').getAttribute('data-settings-section'), 'general')
    assert.deepEqual(await p.locator('.settings-nav button').evaluateAll(elements => elements.map(el => el.getAttribute('data-settings-section'))), expectedSections)
  }
  const closeSettings = async () => {
    await t.s.click(button(p.locator('.settings-modal'), /^(关闭|Close)$/u).first(), 'close actual settings modal')
    await p.locator('.settings-modal').waitFor({ state: 'hidden' })
  }
  const preferences = async (theme, language) => {
    await openSettings()
    await t.s.click(button(p, /^(选择界面主题|Select appearance theme)$/u), 'choose actual appearance preference')
    await t.s.click(p.getByRole('option').filter({ hasText: theme === 'dark' ? /^(深色|Dark)$/u : /^(浅色|Light)$/u }), 'persist theme preference')
    await p.keyboard.press('Escape')
    await t.s.click(button(p, /^(选择界面语言|Select interface language)$/u), 'choose actual interface language')
    await t.s.click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'persist language preference')
    await p.keyboard.press('Escape')
    await waitFor(() => p.evaluate(({ theme, language }) => document.documentElement.dataset.theme === theme && document.documentElement.lang.startsWith(language), { theme, language }), 'persisted preferences rendered')
    await closeSettings()
    await settle()
  }
  const measure = async (label, required = ['.creative-header', '.creative-composer'], requestedGeometry) => {
    await settle()
    const windowGeometry = requestedGeometry ? await readWindowGeometry(t, requestedGeometry) : undefined
    const fact = await p.evaluate(required => {
      const rect = element => {
        if (!element) return { missing: true }
        const r = element.getBoundingClientRect(), s = getComputedStyle(element)
        return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, display: s.display, visibility: s.visibility }
      }
      return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
        required: required.map(selector => ({ selector, ...rect(document.querySelector(selector)) })),
        body: { scrollWidth: document.body.scrollWidth, clientWidth: document.body.clientWidth } }
    }, required)
    assert(fact.scrollWidth <= fact.width + 1, label + ': whole-window horizontal overflow')
    for (const item of fact.required) {
      assert(!item.missing, label + ': required surface missing ' + item.selector)
      assert(item.width > 0 && item.height > 0 && item.display !== 'none' && item.visibility !== 'hidden', label + ': required surface not visible ' + item.selector)
      assert(item.x >= -1 && item.right <= fact.width + 1 && item.y >= -1 && item.bottom <= fact.height + 1, label + ': required surface clipped ' + JSON.stringify(item))
    }
    measurements.push({ label, ...fact, ...(windowGeometry ? { windowGeometry } : {}) })
    await t.capture(label)
    return fact
  }
  try {
    await t.check('G01-G03-final-package-settings-default-order-and-deep-links', async () => {
      await openSettings()
      await t.s.click(button(p.locator('.settings-nav'), /^(创作助手|Creative Assistant)$/u), 'inspect actual assistant settings')
      const assistantSettingsCapture = {}
      t.report.checks.at(-1).assistantSettingsCapture = assistantSettingsCapture
      await waitForAssistantSettings(t, settle, assistantSettingsCapture)
      const assistant = p.locator('.creative-settings').filter({ visible: true })
      assert.equal(await assistant.locator('pre:visible').count(), 0)
      await t.capture('layout-00-actual-assistant-settings')
      await closeSettings()
      const projectMenu = button(p.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u)
      if (!await projectMenu.isVisible()) await t.s.click(button(p.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'show sidebar settings direct entry')
      await t.s.click(projectMenu, 'open actual project sidebar menu')
      const deep = p.getByRole('menuitem', { name: /^(助手设置|Assistant settings)$/u, exact: true })
      await t.s.click(deep, 'direct assistant settings link')
      assert.equal(await p.locator('.settings-nav button[aria-pressed="true"]').getAttribute('data-settings-section'), 'assistant')
      await closeSettings()
      return { sections: expectedSections, ordinaryDefault: 'general', assistantDeepLink: 'assistant', rawDiagnosticsInitiallyVisible: false, assistantSettingsCapture, boundary: 'Actual packaged Main and persistent preferences, no model/provider request.' }
    })
    await t.check('G04-G05-final-package-two-themes-two-languages-three-widths-two-zooms', async () => {
      for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
        await t.s.setSize(1280, 820)
        await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
        await preferences(theme, language)
        for (const [width, height] of [[1280, 820], [1024, 768], [800, 768]]) for (const zoom of [1, 1.25]) {
          await t.s.setSize(width, height)
          await t.s.app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(zoom), zoom)
          await waitFor(() => p.evaluate(() => document.querySelector('.creative-composer')?.getBoundingClientRect().width > 0), 'assistant relayout')
          await measure(`layout-${theme}-${language}-${width}-${Math.round(zoom * 100)}`, undefined, { width, height, zoom })
          await openSettings()
          assert.equal(await button(p.locator('.settings-nav'), settingsLabels).count(), 1)
          await measure(`layout-settings-${theme}-${language}-${width}-${Math.round(zoom * 100)}`, ['.settings-modal', '.settings-nav', '.general-settings-panel'], { width, height, zoom })
          await closeSettings()
        }
      }
      return { combinations: measurements.length / 2, screenshots: measurements.length, measurements, preferenceInput: 'actual Settings SelectMenu choices', windowInput: 'owned BrowserWindow sizing and webContents zoom', paidRequests: 0 }
    })
    await t.check('G04-final-package-green-composer-single-surface', async () => {
      await t.s.setSize(1280, 820)
      await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
      const field = p.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }), original = await field.inputValue()
      const requestsBefore = await t.s.modelRequestCount()
      const facts = []
      // Keep readiness evidence on the actual check even when a gate fails.
      const check = t.report.checks.at(-1)
      assert.equal(check?.id, 'G04-final-package-green-composer-single-surface')
      check.facts = facts
      t.save()
      for (const theme of ['dark', 'light']) {
        await preferences(theme, 'zh')
        await field.fill('仅检查按钮状态，不提交模型请求。')
        const primary = button(p.locator('.creative-composer'), /^(发送|Send)$/u)
        const fact = { theme, readinessWait: {} }
        facts.push(fact)
        await waitForReadyComposer(t, primary, fact.readinessWait)
        assert.equal(await primary.isEnabled(), true)
        await p.mouse.move(2, 2)
        const inspect = () => primary.evaluate(el => {
          const css = getComputedStyle(el), rect = el.getBoundingClientRect()
          return { background: css.backgroundColor, shadow: css.boxShadow, outline: css.outline, outlineWidth: css.outlineWidth, outlineOffset: css.outlineOffset, hover: el.matches(':hover'), active: el.matches(':active'), focusVisible: el.matches(':focus-visible'), rect: { width: rect.width, height: rect.height },
            children: [...el.querySelectorAll('span,svg')].map(child => ({ background: getComputedStyle(child).backgroundColor, shadow: getComputedStyle(child).boxShadow })) }
        })
        await settle()
        const normal = await inspect()
        await primary.hover()
        await settle()
        const hover = await inspect(), box = await primary.boundingBox()
        assert.equal(hover.hover, true)
        await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await p.mouse.down()
        let pressed
        try { await settle(); pressed = await inspect(); assert.equal(pressed.active, true) }
        finally { await p.mouse.move(2, 2); await p.mouse.up() }
        await field.click(); await p.keyboard.press('Shift+Tab')
        // Walk native Tab navigation until the actual enabled submit is reached.
        for (let i = 0; i < 12 && !await primary.evaluate(el => document.activeElement === el); i++) await p.keyboard.press('Tab')
        const focusedByKeyboard = await primary.evaluate(el => document.activeElement === el)
        assert.equal(focusedByKeyboard, true)
        await settle()
        const focus = await inspect()
        assert.equal(focus.focusVisible, true)
        assert.equal(focus.outlineWidth, '2px')
        assert.equal(focus.outlineOffset, '3px')
        for (const value of [normal, hover, pressed, focus]) {
          assert.equal(value.shadow, 'none')
          assert(value.children.every(child => child.background === 'rgba(0, 0, 0, 0)' && child.shadow === 'none'))
          assert(Math.abs(value.rect.width - normal.rect.width) < 0.5 && Math.abs(value.rect.height - normal.rect.height) < 0.5)
        }
        assert.notEqual(normal.background, hover.background)
        assert.notEqual(pressed.background, hover.background)
        await t.capture('layout-primary-' + theme + '-keyboard-focus')
        await field.fill(''); assert.equal(await primary.isDisabled(), true)
        await settle()
        const disabled = await inspect()
        assert.equal(disabled.shadow, 'none')
        assert(disabled.children.every(child => child.background === 'rgba(0, 0, 0, 0)' && child.shadow === 'none'))
        Object.assign(fact, { normal, hover, pressed, focus, disabled, focusedByKeyboard })
      }
      await field.fill(original)
      const requestsAfter = await t.s.modelRequestCount()
      assert.equal(requestsAfter, requestsBefore, 'Button inspection must never submit a model request')
      return { facts, extraGreySurface: false, submittedRequests: requestsAfter - requestsBefore, boundary: 'Actual packaged composer. Other 22 variants covered by production Renderer component matrix, not represented as all actual package screens.' }
    })
  } finally {
    if (await p.locator('.settings-modal').count()) await closeSettings().catch(() => {})
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await preferences(state.theme || 'dark', state.language.startsWith('en') ? 'en' : 'zh').catch(() => {})
    t.report.packageLayout = { measurements, physicalWindowsIme: 'Unrun' }; t.save()
  }
}
module.exports = { run, waitForReadyComposer, waitForAssistantSettings }
