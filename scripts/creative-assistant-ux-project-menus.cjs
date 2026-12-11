'use strict'

// Reuses the caller's packaged App. Business mutations below use actual visible
// UI controls. API probes only read production Main state. Native file pickers
// are deliberately not stubbed: archive menu availability and archive roundtrip
// have separate evidence, and the latter remains Unrun in this helper.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')

const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  close: /^(关闭|Close)$/u,
  general: /^(通用|General)$/u,
  projects: /^(全部项目|Projects)$/u,
  archived: /^(已归档|Archived)$/u,
  trash: /^(回收站|Trash)$/u,
  renameProject: /^(重命名项目|Rename project)$/u,
  renameSession: /^(重命名会话|Rename chat)$/u,
  newSession: /^(新建会话|New chat)$/u,
  archiveSession: /^(归档会话|Archive chat)$/u,
  restoreSession: /^(恢复会话|Restore chat)$/u,
  archiveProject: /^(归档项目|Archive project)$/u,
  restoreProject: /^(恢复项目|Restore project)$/u,
  toTrash: /^(移入回收站|Move to trash)$/u,
  permissions: /^(权限与扩展|Permissions & extensions)$/u,
  materials: /^(项目资料|Project materials)$/u,
  up: /^(上移项目|Move project up)$/u,
  down: /^(下移项目|Move project down)$/u,
  export: /^(导出项目|Export project)$/u,
  import: /^(导入项目|Import project)$/u,
  purgeMenu: /^(永久删除项目…|Delete project permanently…)$/u,
  purgeConfirm: /^(永久删除项目|Delete project permanently)$/u,
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const stable = records => [...records].sort((a, b) => a.id.localeCompare(b.id))

async function run(t) {
  assert(t?.s?.page && t?.s?.app && t?.report?.identity, 'Reuse the root caller packaged App and protected identity.')
  const { s } = t, p = s.page, token = randomUUID().slice(0, 8)
  const identity = structuredClone(t.report.identity), ownIds = new Set()
  const report = {
    status: 'Unrun', startedAt: new Date().toISOString(), token,
    boundary: 'Actual packaged UI / production Main, preload, SQLite and receipts. Read-only probes; no business API writes, dialog stubs, model or media requests.',
    protectedIdentity: identity, ownProjects: [], actions: [], languages: [], archiveRoundtrip: 'Unrun',
  }
  t.report.projectMenus = report; t.save()
  const record = (kind, facts) => { report.actions.push({ kind, ...facts, at: new Date().toISOString() }); t.save() }
  const click = (locator, label) => s.click(locator, label)
  const tree = () => p.locator('.creative-tree')
  const projectRow = id => tree().locator(`[data-project-id="${id}"]`)
  const sessionRow = id => tree().locator(`[data-session-id="${id}"]`)
  const projectTrigger = id => projectRow(id).locator('..').locator('.action-menu-trigger')
  const sessionTrigger = id => sessionRow(id).locator('..').locator('.action-menu-trigger')
  const project = async id => (await s.snapshot()).projects.find(value => value.id === id)
  const session = async id => (await s.snapshot()).sessions.find(value => value.id === id)
  const ensureTree = async () => {
    if (!await tree().isVisible()) await click(p.locator('.creative-tree-toggle'), 'open actual project sidebar')
    await tree().waitFor({ state: 'visible' })
  }
  const view = async name => { await ensureTree(); await click(tree().locator('.creative-sidebar-views').getByRole('button', { name, exact: true }), 'project list ' + name) }
  const select = async (projectId, sessionId) => {
    await view(labels.projects)
    await tree().getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }).fill('')
    await click(projectRow(projectId), 'select exact project ' + projectId)
    if (sessionId) { await ensureTree(); await click(sessionRow(sessionId), 'select exact session ' + sessionId) }
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === (sessionId ?? (await sessionOfProject(projectId)).id), 'actual exact project/session selection')
  }
  const sessionOfProject = async id => (await s.snapshot()).sessions.find(value => value.projectId === id && value.value.role === 'primary' && value.value.lifecycle !== 'archived')
  const openMenu = async trigger => {
    await ensureTree(); await trigger.waitFor({ state: 'visible' }); await trigger.scrollIntoViewIfNeeded()
    const name = await trigger.getAttribute('aria-label')
    await trigger.focus(); await trigger.press('Enter')
    const menu = p.getByRole('menu', { name, exact: true }); await menu.waitFor({ state: 'visible' })
    await waitFor(() => menu.evaluate(element => element.contains(document.activeElement) && document.activeElement?.getAttribute('role') === 'menuitem'), 'menu initial keyboard focus after presentation frame')
    return { menu, name }
  }
  const choose = async (trigger, name) => {
    const opened = await openMenu(trigger)
    const options = await opened.menu.getByRole('menuitem').evaluateAll(elements => elements.filter(element => !element.disabled).map(element => element.textContent.trim()))
    const index = options.findIndex(text => typeof name === 'string' ? text === name : name.test(text))
    assert(index >= 0, 'Enabled menu option must be visible: ' + name + ' in ' + options.join(', '))
    await p.keyboard.press('Home')
    for (let n = 0; n < index; n++) await p.keyboard.press('ArrowDown')
    const focused = await p.evaluate(() => ({ role: document.activeElement?.getAttribute('role'), text: document.activeElement?.textContent?.trim() }))
    assert.equal(focused.role, 'menuitem'); assert.equal(focused.text, options[index])
    record('actual keyboard menu', { menu: opened.name, keys: ['Enter', 'Home', ...Array(index).fill('ArrowDown'), 'Enter'], option: focused.text })
    await p.keyboard.press('Enter'); await opened.menu.waitFor({ state: 'hidden' })
  }
  const rename = async (kind, id, title) => {
    const before = kind === 'project' ? await project(id) : await session(id)
    await choose(kind === 'project' ? projectTrigger(id) : sessionTrigger(id), kind === 'project' ? labels.renameProject : labels.renameSession)
    const dialog = p.locator('.creative-dialog').filter({ has: p.getByRole('heading', { name: /^(重命名|Rename)$/u, exact: true }) })
    const input = dialog.getByRole('textbox', { name: /^(名称|Name)$/u, exact: true })
    await input.fill(title); await input.press('Enter'); await dialog.waitFor({ state: 'hidden' })
    return waitFor(async () => { const current = kind === 'project' ? await project(id) : await session(id); return current?.revision === before.revision + 1 && current.value.title === title ? current : false }, 'exact renamed ' + kind)
  }
  const lifecycle = async (kind, id, menuLabel, next) => {
    const before = kind === 'project' ? await project(id) : await session(id)
    assert(kind !== 'project' || ownIds.has(id), 'Never mutate a baseline project.')
    await choose(kind === 'project' ? projectTrigger(id) : sessionTrigger(id), menuLabel)
    return waitFor(async () => { const current = kind === 'project' ? await project(id) : await session(id); return current?.revision === before.revision + 1 && current.value.lifecycle === next ? current : false }, 'persisted ' + kind + ' lifecycle ' + next)
  }
  const setLanguage = async language => {
    await p.keyboard.press('Escape')
    await click(p.locator('.app-settings-button'), 'open ordinary Settings for ' + language)
    const modal = p.locator('.settings-modal'); await modal.waitFor()
    await click(modal.locator('.settings-nav').getByRole('button', { name: labels.general, exact: true }), 'General settings')
    const control = modal.getByRole('button', { name: /^(选择界面语言|Select interface language)$/u, exact: true })
    if (await control.getAttribute('data-value') !== language) {
      await click(control, 'interface language menu')
      await click(p.getByRole('option', { name: language === 'zh' ? '中文' : 'English', exact: true }), 'actual interface language ' + language)
      await p.keyboard.press('Escape')
    }
    await waitFor(async () => (await p.evaluate(() => window.videoTool.getSettings())).interfaceLanguage === language, 'persisted interface language ' + language)
    await click(modal.getByRole('button', { name: labels.close, exact: true }).first(), 'close Settings')
    await modal.waitFor({ state: 'hidden' }); await ensureTree()
  }
  const create = async title => {
    const before = new Set((await s.snapshot()).projects.map(value => value.id))
    await ensureTree(); await click(button(tree(), /^(新建项目|New project)$/u), 'new isolated menu test project')
    const form = tree().locator('.creative-create')
    await form.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(title)
    await click(button(form, /^(建立项目|Create project)$/u), 'create only dedicated empty project')
    const made = await waitFor(async () => (await s.snapshot()).projects.find(value => !before.has(value.id) && value.value.title === title), 'new dedicated project identity')
    ownIds.add(made.id); report.ownProjects.push({ id: made.id, title, initiallyEmpty: true }); t.save()
    await waitFor(async () => !!(await sessionOfProject(made.id)), 'new primary session')
    return made
  }
  const recordUnrun = (id, reason) => {
    const row = { id, status: 'Unrun', reason, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() }
    t.report.checks.push(row); t.save()
  }
  let baseline, originalLanguage, base, copy, selectedBefore
  try {
    await t.check('B01-B02-project-menu-preflight-original-identity-protection', async () => {
      assert.equal(await p.locator('.settings-modal:visible').count(), 0, 'Caller must finish any existing Settings draft first.')
      await p.keyboard.press('Escape')
      await click(p.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'actual Creative Assistant')
      await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
      const context = p.locator('.creative-context')
      if (await context.isVisible()) await click(button(context, labels.close).first(), 'close existing auxiliary context')
      selectedBefore = await p.getByTestId('creative-assistant').getAttribute('data-session-id')
      originalLanguage = (await p.evaluate(() => window.videoTool.getSettings())).interfaceLanguage
      assert(['zh', 'en'].includes(originalLanguage))
      baseline = await s.snapshot(); report.modelRequestsBefore = await s.modelRequestCount()
      report.baselineCounts = Object.fromEntries(['projects', 'sessions', 'tasks', 'documents', 'work', 'links'].map(kind => [kind, baseline[kind].length]))
      assert(baseline.projects.some(value => value.id === identity.projectId)); assert(baseline.sessions.some(value => value.id === identity.sessionId))
      report.baselineIds = Object.fromEntries(['projects', 'sessions', 'tasks', 'documents', 'work', 'links'].map(kind => [kind, baseline[kind].map(value => value.id)]))
      return { protectedIdentity: identity, baselineCounts: report.baselineCounts, originalLanguage, selectedBefore }
    })
    await t.check('B01-menu-create-dedicated-empty-project-and-disposable-copy', async () => {
      await setLanguage('zh')
      base = await create('UX 菜单验收 ' + token)
      copy = await create('UX 菜单验收空副本 ' + token)
      const state = await s.snapshot()
      for (const id of ownIds) for (const kind of ['tasks', 'documents', 'work', 'links']) assert.equal(state[kind].filter(value => value.projectId === id).length, 0, kind + ' must remain empty')
      return { baseId: base.id, disposableEmptyCopyId: copy.id, actualUiCreated: true, nativeWorks: 0 }
    })
    for (const language of ['zh', 'en']) {
      await t.check('B01-B02-G04-project-session-menus-' + language, async () => {
        await setLanguage(language); await select(base.id)
        const title = (language === 'zh' ? '人工项目重命名 ' : 'Human project rename ') + token
        const renamed = await rename('project', base.id, title)
        const sessionIdsBefore = new Set((await s.snapshot()).sessions.map(value => value.id))
        await choose(projectTrigger(base.id), labels.newSession)
        const made = await waitFor(async () => (await s.snapshot()).sessions.find(value => value.projectId === base.id && !sessionIdsBefore.has(value.id)), 'new exact menu-created session')
        await ensureTree()
        const sessionTitle = (language === 'zh' ? '人工会话重命名 ' : 'Human chat rename ') + token
        const renamedSession = await rename('session', made.id, sessionTitle)
        const archivedSession = await lifecycle('session', made.id, labels.archiveSession, 'archived')
        await ensureTree()
        // The Chinese pass opens this per-project filter. Its expanded state
        // survives restoring the last archived session and changing language,
        // even while the toggle temporarily disappears with zero archived rows.
        // Normalize through the actual Hide control before proving the collapsed
        // list, instead of incorrectly requiring archiving to reset that state.
        const hideArchived = tree().getByRole('button', { name: /^(隐藏归档会话|Hide archived chats)$/u, exact: true })
        const showArchived = tree().getByRole('button', { name: /^(已归档会话|Archived chats) \(\d+\)$/u, exact: true })
        await waitFor(async () => await hideArchived.isVisible() || await showArchived.isVisible(), 'actual archived chat filter rendered')
        const archivedFilterWasExpanded = await hideArchived.isVisible()
        if (archivedFilterWasExpanded) {
          await sessionRow(made.id).waitFor()
          assert.match(await sessionRow(made.id).locator('small').innerText(), /^(已归档|Archived)$/u)
          await click(hideArchived, 'collapse previously expanded archived chats')
        }
        await waitFor(async () => await sessionRow(made.id).count() === 0, 'Collapsed archived filter hides exact archived chat')
        await click(showArchived, 'show actual archived chats')
        await sessionRow(made.id).waitFor()
        const restoredSession = await lifecycle('session', made.id, labels.restoreSession, 'active')
        const projectBeforeFilter = await s.snapshot(), search = tree().getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true })
        await search.fill(title); await projectRow(base.id).waitFor()
        assert.equal(await tree().locator('[data-project-id]').count(), 1)
        const opened = await openMenu(projectTrigger(base.id))
        assert(await opened.menu.getByRole('menuitem', { name: labels.up, exact: true }).isDisabled())
        assert(await opened.menu.getByRole('menuitem', { name: labels.down, exact: true }).isDisabled())
        await p.keyboard.press('End')
        assert.match(await p.evaluate(() => document.activeElement?.textContent?.trim() ?? ''), labels.toTrash)
        await p.keyboard.press('Home')
        assert.match(await p.evaluate(() => document.activeElement?.textContent?.trim() ?? ''), labels.newSession)
        await p.keyboard.press('Escape'); await opened.menu.waitFor({ state: 'hidden' })
        assert.equal(await projectTrigger(base.id).evaluate(element => element === document.activeElement), true, 'Escape restores trigger focus.')
        assert.deepEqual(stable((await s.snapshot()).projects), stable(projectBeforeFilter.projects), 'Project search must not mutate membership or records.')
        await search.fill('')
        const orderBefore = (await s.snapshot()).projects.filter(value => value.value.lifecycle === 'active').map(value => value.id)
        const baseIndex = orderBefore.indexOf(base.id), copyIndex = orderBefore.indexOf(copy.id)
        assert.equal(Math.abs(baseIndex - copyIndex), 1, 'Sort only the adjacent dedicated project pair.')
        const direction = copyIndex > baseIndex ? labels.up : labels.down
        const beforeMove = await project(copy.id)
        await choose(projectTrigger(copy.id), direction)
        await waitFor(async () => (await project(copy.id)).revision === beforeMove.revision + 1, 'native project sort revision')
        const orderAfter = (await s.snapshot()).projects.filter(value => value.value.lifecycle === 'active').map(value => value.id)
        assert.equal(orderAfter.indexOf(copy.id), baseIndex); assert.equal(orderAfter.indexOf(base.id), copyIndex)
        await choose(projectTrigger(copy.id), copyIndex > baseIndex ? labels.down : labels.up)
        await waitFor(async () => (await s.snapshot()).projects.filter(value => value.value.lifecycle === 'active').map(value => value.id).join('|') === orderBefore.join('|'), 'restore dedicated pair ordering')
        const grantsBefore = (await t.api({ type: 'directoryGrants', projectId: base.id })).result
        const extensionsBefore = (await t.api({ type: 'extensions' })).result
        await choose(projectTrigger(base.id), labels.permissions)
        const permissions = p.locator('.creative-dialog').filter({ has: p.locator('#creative-permissions-title') })
        await permissions.waitFor(); assert((await permissions.locator('#creative-permissions-title').innerText()).startsWith(language === 'zh' ? '权限与扩展' : 'Permissions & extensions'))
        await permissions.locator('.creative-permissions').waitFor()
        await t.capture('22-project-permissions-' + language)
        await click(button(permissions, labels.close).first(), 'close read-only permissions dialog')
        assert.deepEqual((await t.api({ type: 'directoryGrants', projectId: base.id })).result, grantsBefore)
        assert.deepEqual((await t.api({ type: 'extensions' })).result, extensionsBefore)
        await choose(projectTrigger(base.id), labels.materials)
        const materials = p.locator('.creative-context[data-context-kind="materials"]'); await materials.waitFor()
        assert.equal(await materials.getByRole('textbox', { name: /^(创作简报|Brief)$/u, exact: true }).inputValue(), '')
        await click(button(materials, labels.close).first(), 'close read-only project materials')
        const archivedProject = await lifecycle('project', base.id, labels.archiveProject, 'archived')
        await view(labels.archived); await projectRow(base.id).waitFor()
        await t.capture('23-project-archived-' + language)
        const restoredProject = await lifecycle('project', base.id, labels.restoreProject, 'active')
        await view(labels.projects); await projectRow(base.id).waitFor()
        const trashedProject = await lifecycle('project', base.id, labels.toTrash, 'trashed')
        await view(labels.trash); await projectRow(base.id).waitFor()
        await t.capture('24-project-trash-' + language)
        const trashRestoredProject = await lifecycle('project', base.id, labels.restoreProject, 'active')
        await view(labels.projects); await select(base.id, made.id); await ensureTree()
        const facts = { language, projectId: base.id, projectTitle: renamed.value.title, sessionId: made.id, sessionTitle: renamedSession.value.title,
          sessionRevisions: [renamedSession.revision, archivedSession.revision, restoredSession.revision],
          projectRevisions: [renamed.revision, archivedProject.revision, restoredProject.revision, trashedProject.revision, trashRestoredProject.revision],
          orderBefore, orderAfter, archivedFilterWasExpanded, archivedCollapsedAndExpandedViaActualUi: true,
          keyboard: ['Enter', 'Home', 'End', 'ArrowDown', 'Escape'], searchMembershipUnchanged: true, permissionMutation: false }
        report.languages.push(facts); t.save(); return facts
      })
    }
    await t.check('B01-import-export-menu-available-keyboard-no-dialog-substitution', async () => {
      await select(base.id); await ensureTree()
      const exported = await openMenu(projectTrigger(base.id))
      assert(await exported.menu.getByRole('menuitem', { name: labels.export, exact: true }).isEnabled())
      await p.keyboard.press('Escape'); await exported.menu.waitFor({ state: 'hidden' })
      const imported = await openMenu(tree().getByRole('button', { name: /^(项目栏菜单|Projects menu)$/u, exact: true }))
      assert(await imported.menu.getByRole('menuitem', { name: labels.import, exact: true }).isEnabled())
      await p.keyboard.press('Home'); assert.match(await p.evaluate(() => document.activeElement?.textContent?.trim() ?? ''), labels.import)
      await t.capture('25-project-import-export-menu')
      await p.keyboard.press('Escape'); await imported.menu.waitFor({ state: 'hidden' })
      return { importEnabled: true, exportEnabled: true, chooserOpened: false, archiveRoundtrip: 'Unrun', boundary: 'Availability and actual keyboard navigation only; no archive file or import mutation was attempted.' }
    })
    recordUnrun('B01-native-project-export-file-dialog-roundtrip', 'The root App is shared with the caller. This helper has no native Windows file-dialog driver and does not stub Electron dialogs or call a write API to substitute actual picker interaction. Visible export entry is separately verified.')
    recordUnrun('B01-native-project-import-file-dialog-roundtrip', 'Native file-dialog export/import roundtrip requires the caller native chooser driver. No imported-project or remapped-original claim is made by this helper.')
    await t.check('B02-G04-permanent-delete-only-reviewed-script-empty-copy', async () => {
      assert(ownIds.has(copy.id) && copy.id !== base.id && copy.id !== identity.projectId)
      assert(!baseline.projects.some(value => value.id === copy.id))
      await view(labels.projects)
      await lifecycle('project', copy.id, labels.toTrash, 'trashed')
      await view(labels.trash)
      const impact = (await t.api({ type: 'projectDeletionImpact', projectId: copy.id })).result
      assert.equal(impact.projectId, copy.id); assert.equal(impact.canDelete, true)
      assert.equal(impact.detachedTasks.length, 0); assert.equal(impact.retainedObjects.length, 0); assert.equal(impact.blockers.length, 0)
      for (const kind of ['documents', 'workItems', 'links', 'leases']) assert.equal(impact.counts[kind], 0, 'Refuse permanent delete of a nonempty copy: ' + kind)
      assert((await s.snapshot()).sessions.filter(value => value.projectId === copy.id).every(value => !value.value.messages.length && !value.value.draft), 'Only an empty script-created copy may be deleted.')
      await choose(projectTrigger(copy.id), labels.purgeMenu)
      const dialog = p.locator('.creative-project-deletion'); await dialog.waitFor()
      const confirmation = button(dialog, labels.purgeConfirm)
      await waitFor(async () => await dialog.getByRole('checkbox').count() === 1, 'actual deletion impact rendered')
      assert((await dialog.innerText()).includes(impact.title)); assert.equal(await dialog.locator('.creative-deletion-counts dd').count(), 3)
      assert(await confirmation.isDisabled())
      await click(dialog.getByRole('checkbox'), 'acknowledge actual empty-project deletion impact')
      const name = dialog.getByRole('textbox', { name: /^(输入项目名称以确认|Type the project name to confirm)$/u, exact: true })
      await name.fill(impact.title + ' wrong'); assert(await confirmation.isDisabled(), 'Wrong project name must not authorize deletion.')
      await name.fill(impact.title); assert(await confirmation.isEnabled())
      await t.capture('26-reviewed-empty-copy-permanent-deletion')
      await confirmation.focus(); await confirmation.press('Enter')
      await dialog.waitFor({ state: 'hidden' }); await waitFor(async () => !(await project(copy.id)), 'Main removed only script-created empty project')
      const after = await s.snapshot()
      assert(!after.sessions.some(value => value.projectId === copy.id)); assert(await project(base.id)); assert(await project(identity.projectId))
      report.deletedEmptyCopy = { projectId: copy.id, reviewedImpact: impact, exactTitleConfirmation: true }
      return { projectId: copy.id, reviewedImpact: impact, deleted: true, wrongTitleRejected: true, originalProjectRetained: true, originalWorksRetained: true }
    })
    await t.check('B01-B02-G04-project-menu-baseline-preservation-and-zero-model-requests', async () => {
      const after = await s.snapshot()
      for (const kind of ['projects', 'sessions', 'tasks', 'documents', 'work', 'links']) {
        const ids = new Set(baseline[kind].map(value => value.id))
        assert.deepEqual(stable(after[kind].filter(value => ids.has(value.id))), stable(baseline[kind]), 'Preserve every baseline ' + kind + ' record and revision.')
      }
      assert.deepEqual(t.report.identity, identity, 'Never overwrite caller original protected identity.')
      assert.equal(await s.modelRequestCount(), report.modelRequestsBefore, 'Menu navigation must not call the model.')
      return { baselineCounts: report.baselineCounts, unchangedKinds: ['projects', 'sessions', 'tasks', 'documents', 'work', 'links'], modelRequests: 0, protectedIdentity: identity }
    })
    report.status = 'Passed'
    return report
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error); throw error
  } finally {
    try {
      await p.keyboard.press('Escape')
      const deletion = p.locator('.creative-project-deletion')
      if (await deletion.isVisible()) await click(button(deletion, /^(取消|Cancel)$/u), 'cancel unfinished deletion review')
      if (originalLanguage && (await p.evaluate(() => window.videoTool.getSettings())).interfaceLanguage !== originalLanguage) await setLanguage(originalLanguage)
      if (baseline) {
        const prior = baseline.sessions.find(value => value.id === selectedBefore && value.value.lifecycle === 'active')
        await select(prior?.projectId ?? identity.projectId, prior?.id ?? identity.sessionId)
      }
      report.restoredLanguage = originalLanguage; report.restoredSelection = selectedBefore ?? identity.sessionId
    } catch (error) {
      const wasFailed = report.status === 'Failed'
      report.status = 'Failed'; report.restoreStatus = 'Failed'; report.restoreError = String(error.stack || error)
      if (!wasFailed) { t.save(); throw error }
    }
    report.finishedAt = new Date().toISOString(); t.save()
  }
}

module.exports = { run }
