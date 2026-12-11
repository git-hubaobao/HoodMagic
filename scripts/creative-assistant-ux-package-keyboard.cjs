'use strict'

// Reuse the caller-owned packaged App. All changes below are real keyboard UI
// actions; Main probes are read-only. Never launch another App, seed storage,
// answer a decision, install/probe a provider, render or delete an animation.
const assert = require('node:assert/strict')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  close: /^(关闭|Close)$/u,
  projects: /^(全部项目|Projects)$/u,
  general: /^(通用|General)$/u,
  animation: /^(动画制作|Animation)$/u,
  all: /^(全部|All)$/u,
  trash: /^(回收站|Trash)$/u,
}

async function run(t, options = {}) {
  assert(t?.s?.page && t?.s?.app && t?.report?.identity, 'Reuse the caller-owned actual packaged App.')
  const p = t.s.page, identity = structuredClone(t.report.identity)
  const addedReferences = []
  const originalPreferences = await p.evaluate(() => ({ theme: document.documentElement.dataset.theme, language: document.documentElement.lang.startsWith('en') ? 'en' : 'zh' }))
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), identity, cases: [],
    boundary: 'Actual package native Tab/Arrow/Home/End/Enter/Escape/Space input, production Main readback. No App launch, direct business API writes, model/probe/media requests, decision submission, animation lifecycle mutation or native file dialog.',
    physicalWindowsIme: 'Unrun',
    reusedEvidence: ['Renderer bilingual context-picker and assistant interaction matrices', 'Shared FormSelect/Popover keyboard behavior', 'Root actual package layout theme/language/width/zoom matrix'] }
  if (t.report.packageKeyboard) (t.report.packageKeyboardAttempts ??= []).push(t.report.packageKeyboard)
  t.report.packageKeyboard = facts; t.save()
  const record = (kind, value) => { const row = { kind, ...value }; facts.cases.push(row); t.save(); return row }
  const unrun = (kind, reason) => record(kind, { status: 'Unrun', reason })
  const focused = locator => locator.evaluate(element => element === document.activeElement)
  const active = () => p.evaluate(() => ({ role: document.activeElement?.getAttribute('role'), name: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim(), value: document.activeElement?.getAttribute('data-value') }))
  const tabTo = async locator => {
    await locator.waitFor({ state: 'attached', timeout: 8000 })
    assert.equal(await locator.count(), 1, 'Keyboard destination must be one exact control.')
    await locator.waitFor({ state: 'visible' }); assert(await locator.isEnabled(), 'Keyboard destination must be enabled.')
    await locator.scrollIntoViewIfNeeded()
    let tabs = 0
    while (!await focused(locator) && tabs < 320) { await p.keyboard.press('Tab'); tabs++ }
    assert(await focused(locator), 'Native Tab cannot reach ' + await locator.getAttribute('aria-label') + ': ' + JSON.stringify(await active()))
    return tabs
  }
  const activate = async locator => { const tabs = await tabTo(locator); await p.keyboard.press('Enter'); return tabs }
  const input = async (locator, value) => { await tabTo(locator); await p.keyboard.press('Control+A'); if (value) await p.keyboard.insertText(value); else await p.keyboard.press('Backspace') }
  const openSettings = async () => {
    await activate(p.locator('.app-settings-button')); await p.locator('.settings-modal').waitFor()
    assert.equal(await p.locator('.settings-nav button[aria-pressed="true"]').getAttribute('data-settings-section'), 'general')
  }
  const closeSettings = async () => { await activate(button(p.locator('.settings-modal'), labels.close).first()); await p.locator('.settings-modal').waitFor({ state: 'hidden' }) }
  const selectValue = async (trigger, value) => {
    const tabs = await tabTo(trigger), name = await trigger.getAttribute('aria-label')
    await p.keyboard.press('ArrowDown')
    const panelId = await trigger.getAttribute('aria-controls')
    assert(panelId, 'The actual select owns a stable popup ID.')
    const list = p.locator(`[id="${panelId}"]`).getByRole('listbox'); await list.waitFor()
    await waitFor(() => p.evaluate(() => document.activeElement?.getAttribute('role') === 'option' || document.activeElement?.classList.contains('select-menu-search')), 'select initial presentation focus')
    // The shared menu places focus in requestAnimationFrame. Wait for its
    // initial frame before sending navigation so it cannot move focus back to
    // the search field after an already-delivered ArrowDown.
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const search = p.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers)$/u, exact: true })
    if (await search.isVisible()) await p.keyboard.press('ArrowDown')
    await waitFor(() => list.evaluate(element => element.contains(document.activeElement) && document.activeElement?.getAttribute('role') === 'option'), 'keyboard focus reaches an option in this exact list')
    const values = await list.getByRole('option').evaluateAll(elements => elements.filter(el => !el.disabled).map(el => el.getAttribute('data-value')))
    const index = values.indexOf(value); assert(index >= 0, 'Selected value must be an enabled real option: ' + value)
    await p.keyboard.press('End'); assert.equal((await active()).value, values.at(-1))
    await p.keyboard.press('Home'); assert.equal((await active()).value, values[0])
    for (let n = 0; n < index; n++) await p.keyboard.press('ArrowDown')
    assert.equal((await active()).value, value)
    await p.keyboard.press('Enter')
    await waitFor(async () => await trigger.getAttribute('data-value') === value, 'persistent select accepts keyboard choice')
    // Shared SelectMenu intentionally keeps a selection list open. Escape is
    // the existing explicit dismissal path, including for theme and language.
    if (await list.isVisible()) await p.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })
    assert(await focused(trigger), 'Dismissing a select restores keyboard focus.')
    await waitFor(async () => await trigger.getAttribute('data-value') === value, 'actual select value rendered')
    return { name, value, tabs, enabledOptions: values.length, keys: ['Tab', 'ArrowDown', 'End', 'Home', 'ArrowDown', 'Enter', 'Escape'] }
  }
  const openMenu = async trigger => {
    const tabs = await activate(trigger), name = await trigger.getAttribute('aria-label')
    const menu = p.getByRole('menu', { name, exact: true }); await menu.waitFor()
    await waitFor(() => menu.evaluate(element => element.contains(document.activeElement) && document.activeElement?.getAttribute('role') === 'menuitem'), 'menu initial keyboard focus')
    const items = await menu.getByRole('menuitem').evaluateAll(elements => elements.filter(el => !el.disabled).map(el => el.textContent.trim()))
    assert(items.length)
    await p.keyboard.press('End'); assert.equal((await active()).name, items.at(-1))
    await p.keyboard.press('ArrowDown'); assert.equal((await active()).name, items[0])
    await p.keyboard.press('ArrowUp'); assert.equal((await active()).name, items.at(-1))
    await p.keyboard.press('Home'); assert.equal((await active()).name, items[0])
    return { menu, trigger, name, tabs, items }
  }
  const closeMenu = async opened => { await p.keyboard.press('Escape'); await opened.menu.waitFor({ state: 'hidden' }); assert(await focused(opened.trigger), 'Escape restores actual menu trigger focus.') }
  const chooseMenu = async (trigger, label) => {
    const opened = await openMenu(trigger), index = opened.items.findIndex(text => label.test(text))
    assert(index >= 0, 'Enabled menu action must exist: ' + label)
    for (let n = 0; n < index; n++) await p.keyboard.press('ArrowDown')
    assert.equal((await active()).name, opened.items[index]); await p.keyboard.press('Enter'); await opened.menu.waitFor({ state: 'hidden' })
    return { name: opened.name, items: opened.items, selected: opened.items[index], tabs: opened.tabs }
  }
  const tree = async () => {
    const panel = p.locator('.creative-tree')
    if (!await panel.isVisible()) await activate(p.locator('.creative-tree-toggle'))
    await panel.waitFor(); return panel
  }
  const selectSession = async (projectId, sessionId) => {
    await p.keyboard.press('Escape')
    await activate(button(p.locator('.app-navigation-rail'), labels.assistant))
    await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    const context = p.locator('.creative-context')
    if (await context.isVisible()) await activate(button(context, labels.close).first())
    let sidebar = await tree(); await activate(button(sidebar.locator('.creative-sidebar-views'), labels.projects))
    await input(sidebar.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }), '')
    await activate(sidebar.locator(`[data-project-id="${projectId}"]`)); sidebar = await tree()
    await activate(sidebar.locator(`[data-session-id="${sessionId}"]`))
    await waitFor(async () => await p.getByTestId('creative-composer').getAttribute('data-session-id') === sessionId, 'exact keyboard-selected session')
  }
  const preferences = async (theme, language) => {
    await openSettings()
    await selectValue(button(p, /^(选择界面主题|Select appearance theme)$/u), theme)
    await selectValue(button(p, /^(选择界面语言|Select interface language)$/u), language)
    await waitFor(() => p.evaluate(({ theme, language }) => document.documentElement.dataset.theme === theme && document.documentElement.lang.startsWith(language), { theme, language }), 'actual theme/language keyboard selection')
    await closeSettings()
  }
  const getSession = async id => (await t.s.snapshot()).sessions.find(row => row.id === id)
  const semanticSession = row => ({ draft: row.value.draft, context: row.value.draftContext ?? [], modelId: row.value.modelId ?? '', title: row.value.title, messages: row.value.messages, runtimeSessionId: row.value.runtimeSessionId })
  const catalog = trash => p.evaluate(trash => window.videoTool.animation.listCatalog({ trash, projectId: 'all', sort: 'updated', limit: 100 }), trash)
  const showAnimationCatalog = async () => {
    await activate(button(p.locator('.app-navigation-rail'), labels.animation))
    await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
    const editor = p.getByTestId('animation-editor')
    if (await editor.isVisible()) await activate(button(editor, /^(返回动画列表|Back to animations)$/u))
    await p.locator('.animation-catalog-header').waitFor()
  }
  let before, requestsBefore
  try {
    assert.equal(await p.locator('.settings-modal:visible').count(), 0, 'Caller must settle any current Settings save or draft.')
    requestsBefore = await t.s.modelRequestCount()
    await selectSession(identity.projectId, identity.sessionId)
    before = semanticSession(await getSession(identity.sessionId))
    const combinations = options.combinations ?? [{ theme: 'light', language: 'zh' }, { theme: 'dark', language: 'en' }]
    for (const pair of combinations) {
      await preferences(pair.theme, pair.language)
      await selectSession(identity.projectId, identity.sessionId)
      const suffix = `${pair.theme}-${pair.language}`
      await t.check('G04-package-keyboard-project-session-menus-' + suffix, async () => {
        let sidebar = await tree()
        const projects = await openMenu(button(sidebar.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u))
        await closeMenu(projects)
        const result = []
        for (const [kind, id, label] of [['project', identity.projectId, /^(重命名项目|Rename project)$/u], ['session', identity.sessionId, /^(重命名会话|Rename chat)$/u]]) {
          sidebar = await tree()
          const trigger = sidebar.locator(`[data-${kind}-id="${id}"]`).locator('..').locator('.action-menu-trigger')
          result.push(await chooseMenu(trigger, label))
          const dialog = p.locator('.creative-dialog').filter({ has: p.getByRole('heading', { name: /^(重命名|Rename)$/u, exact: true }) })
          await dialog.waitFor(); await tabTo(dialog.getByRole('textbox', { name: /^(名称|Name)$/u, exact: true }))
          await p.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
        }
        await t.capture('keyboard-project-session-' + suffix)
        return record('project-session-' + suffix, { status: 'Passed', menus: result, projectsMenu: projects.items, cancelledRename: true })
      })
      await t.check('G04-package-keyboard-model-and-input-references-' + suffix, async () => {
        const composer = p.getByTestId('creative-composer'), current = await getSession(identity.sessionId)
        const model = await selectValue(button(composer, /^(会话模型|Chat model)$/u), current.value.modelId ?? '')
        await waitFor(async () => (await getSession(identity.sessionId)).value.modelId === current.value.modelId || !(await getSession(identity.sessionId)).value.modelId && !current.value.modelId, 'same semantic session model persisted')
        const refs = (await t.api({ type: 'inputReferences', projectId: identity.projectId })).result
        assert(Array.isArray(refs), 'Read actual Main authorized input references.')
        const selections = []
        for (const [kind, name] of [['library_entry', /^(选择素材|Choose assets)$/u], ['object', /^(引用已有作品|Reference existing work)$/u], ['extension', /^(使用扩展|Use extension)$/u]]) {
          const saved = await getSession(identity.sessionId), prior = saved.value.draftContext ?? []
          const candidate = refs.find(ref => ref.kind === kind && ref.inputSupport !== 'unsupported' && !prior.some(value => value.kind === ref.kind && value.id === ref.id))
          await chooseMenu(button(composer, /^(添加|Add)$/u), name)
          const picker = p.locator('.creative-reference-picker'); await picker.waitFor()
          if (!candidate) {
            await tabTo(picker.getByRole('textbox', { name: /^(搜索引用|Search references)$/u, exact: true }))
            await p.keyboard.press('Escape'); await picker.waitFor({ state: 'hidden' })
            selections.push(unrun('reference-selection-' + kind + '-' + suffix, 'No unselected authorized supported reference in this actual project; opening and keyboard-closing the picker was exercised.'))
            continue
          }
          await input(picker.getByRole('textbox', { name: /^(搜索引用|Search references)$/u, exact: true }), candidate.id)
          const row = picker.locator('.creative-reference-list button').filter({ has: p.locator('strong', { hasText: candidate.label ?? candidate.id }) })
          addedReferences.push({ kind, id: candidate.id, label: candidate.label ?? candidate.id })
          await activate(row); await picker.waitFor({ state: 'hidden' })
          await waitFor(async () => (await getSession(identity.sessionId)).value.draftContext?.some(value => value.kind === kind && value.id === candidate.id), 'exact context saved by production Main')
          const remove = button(composer, `${pair.language === 'zh' ? '移除引用' : 'Remove reference'}: ${candidate.label ?? candidate.id}`)
          await activate(remove)
          await waitFor(async () => JSON.stringify((await getSession(identity.sessionId)).value.draftContext ?? []) === JSON.stringify(prior), 'remove only newly selected reference and restore baseline')
          addedReferences.pop()
          selections.push({ kind, status: 'Passed', id: candidate.id, revision: candidate.revision, version: candidate.version, restoredContext: true })
        }
        assert.equal(await composer.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).inputValue(), before.draft)
        await t.capture('keyboard-composer-' + suffix)
        return record('composer-' + suffix, { status: 'Passed', model, selections, draftPreserved: true })
      })
      await t.check('G04-package-keyboard-settings-advanced-' + suffix, async () => {
        await openSettings(); await activate(button(p.locator('.settings-nav'), /^(创作助手|Creative Assistant)$/u))
        const values = [], assistant = p.locator('.settings-retained-section:not([hidden]) .creative-settings')
        await activate(button(assistant, /^(检查助手环境|Check assistant environment)$/u))
        await assistant.locator('.creative-diagnostics').waitFor()
        await waitFor(async () => !await button(assistant, /^(检查助手环境|Check assistant environment)$/u).isDisabled(), 'actual read-only environment diagnostic settled')
        for (const selector of ['.creative-advanced', '.creative-diagnostics']) {
          const detail = assistant.locator(selector), summary = detail.locator(':scope > summary')
          if (!await detail.count()) {
            values.push({ selector, status: 'Unrun', reason: 'No diagnostic result exists in this Settings session; no diagnostic operation was synthesized.' })
            continue
          }
          const original = await detail.getAttribute('open') !== null
          await tabTo(summary); await p.keyboard.press('Enter'); assert.equal(await detail.getAttribute('open') !== null, !original)
          await p.keyboard.press('Enter'); assert.equal(await detail.getAttribute('open') !== null, original)
          values.push({ selector, original, keys: ['Tab', 'Enter', 'Enter'] })
        }
        await activate(button(p.locator('.settings-nav'), /^(扩展|Extensions)$/u))
        for (const label of [/^(从仓库添加 Skill|Add Skill from repository)$/u, /^(新增 MCP|Add MCP)$/u]) {
          const summary = p.locator('.settings-modal summary').filter({ hasText: label }), detail = summary.locator('..')
          const original = await detail.getAttribute('open') !== null
          await tabTo(summary); await p.keyboard.press('Enter'); assert.equal(await detail.getAttribute('open') !== null, !original)
          await p.keyboard.press('Enter'); assert.equal(await detail.getAttribute('open') !== null, original)
          values.push({ label: String(label), original })
        }
        await t.capture('keyboard-settings-advanced-' + suffix); await closeSettings()
        return record('settings-' + suffix, { status: 'Passed', toggles: values, readOnlyEnvironmentCheck: true, providerRequests: 0, extensionMutation: false })
      })
      await t.check('G04-package-keyboard-animation-catalog-and-card-menus-' + suffix, async () => {
        await showAnimationCatalog()
        const workspace = p.getByTestId('animation-workspace'), initial = { active: await catalog(false), trash: await catalog(true) }
        const filter = await selectValue(button(workspace, /^(所属项目筛选|Filter by project)$/u), 'independent')
        await selectValue(button(workspace, /^(所属项目筛选|Filter by project)$/u), 'all')
        const sort = await selectValue(button(workspace, /^(动画排序|Sort animations)$/u), 'title')
        await selectValue(button(workspace, /^(动画排序|Sort animations)$/u), 'updated')
        const search = workspace.getByRole('textbox', { name: /^(搜索动画|Search animations)$/u, exact: true })
        await input(search, '__keyboard_no_match__'); await input(search, '')
        const menus = []
        for (const [trash, requested] of [[false, options.activeAnimationId], [true, options.trashAnimationId]]) {
          await activate(button(workspace.locator('.animation-catalog-tabs'), trash ? labels.trash : labels.all))
          const source = trash ? initial.trash : initial.active
          const item = requested ? source.items.find(row => row.id === requested) : source.items[0]
          if (!item) { menus.push(unrun((trash ? 'trash' : 'active') + '-animation-menu-' + suffix, 'No exact actual animation fixture exists in this catalog. No fixture or lifecycle mutation was synthesized.')); continue }
          await input(search, item.title)
          const card = workspace.locator(`.animation-project[data-animation-id="${item.id}"]`); await card.waitFor()
          const trigger = card.locator('.action-menu-trigger'), menu = await openMenu(trigger)
          await t.capture('keyboard-animation-' + (trash ? 'trash-' : 'active-') + suffix)
          await closeMenu(menu)
          if (!trash) {
            await chooseMenu(trigger, /^(重命名|Rename)$/u)
            const dialog = p.locator('.animation-catalog-dialog'); await dialog.waitFor()
            await tabTo(dialog.getByRole('textbox', { name: /^(动画名称|Animation name)$/u, exact: true }))
            await p.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
          }
          menus.push({ status: 'Passed', trash, animationId: item.id, menu: menu.items, cancelledRename: !trash })
          await input(search, '')
        }
        await activate(button(workspace.locator('.animation-catalog-tabs'), labels.all))
        const after = { active: await catalog(false), trash: await catalog(true) }
        assert.deepEqual(after, initial, 'Keyboard filtering/search/sorting and cancelled menus must not change documents or project associations.')
        return record('animation-' + suffix, { status: 'Passed', filter, sort, menus, unchangedCatalogAndMembership: true })
      })
      await selectSession(identity.projectId, identity.sessionId)
    }
    const state = await t.s.snapshot(), answered = state.documents.find(row => row.value.kind === 'decision' && row.value.status === 'answered' && typeof row.value.sessionId === 'string' && row.value.choices?.length)
    if (answered) {
      await t.check('G04-package-keyboard-inline-decision-FormSelect-cancelled', async () => {
        await selectSession(answered.projectId, answered.value.sessionId)
        const card = p.locator(`.creative-decisions [data-decision-id="${answered.id}"]`); await card.waitFor()
        await activate(button(card, /^(修改决定|Revise decision)$/u))
        const alternative = answered.value.choices.find(choice => choice.id !== answered.value.answer) ?? answered.value.choices[0]
        const choice = await selectValue(card.getByRole('button', { name: /^(决定选项|Decision choice):/u }), alternative.id)
        await t.capture('keyboard-inline-decision-choice')
        await activate(button(card, /^(取消修改|Cancel revision)$/u))
        assert.deepEqual((await t.s.snapshot()).documents.find(row => row.id === answered.id), answered, 'Cancelling keyboard decision editing cannot submit or change a decision.')
        return record('inline-decision', { status: 'Passed', decisionId: answered.id, choice, cancelled: true, MainDecisionUnchanged: true })
      })
    } else unrun('inline-decision', 'No existing answered decision with real choices; this helper does not ask a model or submit a decision to fabricate coverage.')
    await selectSession(identity.projectId, identity.sessionId)
    assert.deepEqual(semanticSession(await getSession(identity.sessionId)), before, 'Keyboard QA preserves session draft/context/model/messages/runtime identity.')
    assert.equal(await t.s.modelRequestCount(), requestsBefore, 'Keyboard QA never submits a model/probe request.')
    facts.status = facts.cases.some(row => row.status === 'Unrun') ? 'Unrun' : 'Passed'
    facts.modelRequests = 0; return facts
  } catch (error) { facts.status = 'Failed'; facts.error = String(error.stack ?? error); throw error }
  finally {
    await p.keyboard.press('Escape').catch(() => {})
    if (await p.locator('.settings-modal:visible').count()) await closeSettings().catch(() => {})
    await selectSession(identity.projectId, identity.sessionId).catch(error => { facts.restoreSelectionError = String(error) })
    for (const reference of addedReferences) {
      try {
        const current = await getSession(identity.sessionId)
        if (current.value.draftContext?.some(value => value.kind === reference.kind && value.id === reference.id)) {
          const language = await p.evaluate(() => document.documentElement.lang.startsWith('en') ? 'en' : 'zh')
          await activate(button(p.getByTestId('creative-composer'), `${language === 'zh' ? '移除引用' : 'Remove reference'}: ${reference.label}`))
          await waitFor(async () => !(await getSession(identity.sessionId)).value.draftContext?.some(value => value.kind === reference.kind && value.id === reference.id), 'cleanup removes only this helper added reference')
        }
      } catch (error) { (facts.restoreReferenceErrors ??= []).push({ reference, error: String(error) }) }
    }
    await preferences(originalPreferences.theme || 'dark', originalPreferences.language).catch(error => { facts.restorePreferencesError = String(error) })
    facts.finishedAt = new Date().toISOString(); t.save()
  }
}

module.exports = { run }
