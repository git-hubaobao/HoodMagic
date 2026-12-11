'use strict'

// Caller owns the only packaged App. This helper never launches/restarts it.
// UI creates and mutates only the helper's new copy/project. The sole direct
// write is an explicitly identified public Main lease fixture for that copy;
// release always includes its exact editor ID. Existing unknown gates stay intact.
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const labels = {
  animation: /^(动画制作|Animation)$/u, assistant: /^(创作助手|Creative Assistant)$/u,
  back: /^(返回动画列表|Back to animations)$/u, all: /^(全部|All)$/u,
  trash: /^(回收站|Trash)$/u, search: /^(搜索动画|Search animations)$/u,
  projectFilter: /^(所属项目筛选|Filter by project)$/u, allProjects: /^(全部项目|All projects)$/u,
  duplicate: /^(复制|Duplicate)$/u, duplicateConfirm: /^(复制动画|Duplicate animation)$/u,
  moveTrash: /^(移入回收站|Move to trash)$/u, cancel: /^(取消|Cancel)$/u,
  openAnimation: /^(打开动画|Open animation)$/u, title: /^(动画名称|Animation title)$/u,
  recheck: /^(重新检查删除影响|Recheck deletion impact)$/u,
  manage: /^(管理项目关联|Manage project associations)$/u,
  purgeMenu: /^(永久删除|Permanently delete)$/u, purge: /^(永久删除动画|Permanently delete animation)$/u,
  restore: /^(从回收站恢复|Restore from trash)$/u,
  newProject: /^(新建项目|New project)$/u, projectName: /^(项目名称|Project name)$/u,
  createProject: /^(建立项目|Create project)$/u, projects: /^(全部项目|Projects)$/u,
}

async function run(t, { resume = false } = {}) {
  assert(t?.s?.page && t?.s?.app && t?.report?.identity && t?.check && t?.capture, 'Reuse the caller-owned actual package context.')
  const sourceId = t.report.animation?.animationId ?? t.report.continuation?.animation?.animationId
  assert(sourceId, 'Complete the native animation scenario before this helper; no source identity is guessed.')
  const previous = t.report.animationBlockers, identity = structuredClone(t.report.identity)
  if (resume) {
    assert(previous?.copyId && previous.projectId && previous.copyTitle && previous.projectTitle && previous.token && previous.leaseAndEditor, 'Resume only the helper-owned copy already associated with the helper-owned project after completed F07.')
    assert.equal(previous.sourceId, sourceId); assert.deepEqual(previous.protectedIdentity, identity)
    assert.notEqual(previous.copyId, sourceId); assert.equal(previous.leaseFixtureHeld, false, 'Do not resume with an outstanding helper lease.')
    assert(t.report.checks.some(check => check.id === 'F07-final4-owned-lease-blocker-to-exact-native-editor' && check.status === 'Passed'), 'The original F07 check must remain Passed; it is not rerun by resume.')
  }
  const p = t.s.page, token = resume ? previous.token : randomUUID().slice(0, 8), editorId = 'ux-blocker-editor-' + token
  const title = resume ? previous.copyTitle : 'UX blocker copy ' + token, projectTitle = resume ? previous.projectTitle : 'UX blocker project ' + token
  const facts = { status: 'Unrun', startedAt: new Date().toISOString(), token, sourceId, protectedIdentity: identity, actions: [],
    boundary: 'Caller-owned final package, real Main/preload/SQLite and actual pointer UI. A helper-owned public editorLease is an explicit Main fixture, not a second physical human editor. All copy/project/link/trash/restore actions use visible UI. No SQLite injection, original mutation, paid API, model prompt, render, gate resolution, permanent deletion or release of another editor lease.',
    nativeSourceReferenceNavigation: { status: 'Unrun', reason: 'The formal project-document, Storyboard and Director APIs do not admit a new live editable animationId reference. This helper does not inject unsupported JSON/SQLite state. Exact native-reference target projection and navigation retain their separate Main/Renderer evidence.' },
    ...(resume ? { copyId: previous.copyId, copyTitle: title, copyCreatedRevision: previous.copyCreatedRevision, projectId: previous.projectId, projectTitle, leaseFixtureHeld: false, leaseAndEditor: structuredClone(previous.leaseAndEditor), reusedChecks: ['F07-final4-owned-lease-blocker-to-exact-native-editor'], resumedFrom: { startedAt: previous.startedAt, status: previous.status, error: previous.error, stage: 'Exact helper copy is in trash and still linked to its exact helper project; no previous mutation is replayed.' } } : {}),
  }
  if (t.report.animationBlockers) (t.report.animationBlockerAttempts ??= []).push(t.report.animationBlockers)
  t.report.animationBlockers = facts; t.save()
  const record = (kind, value) => { facts.actions.push({ kind, ...value, at: new Date().toISOString() }); t.save() }
  const click = (target, label) => t.s.click(target, 'animation blockers: ' + label)
  const api = (name, ...args) => p.evaluate(({ name, args }) => window.videoTool.animation[name](...args), { name, args })
  const impact = id => api('deletionImpact', id), document = id => api('get', id)
  const catalog = () => p.getByTestId('animation-workspace'), editor = () => p.getByTestId('animation-editor'), dialog = () => p.locator('.animation-catalog-dialog')
  const card = id => catalog().locator(`[data-animation-id="${id}"]`)
  const stageReady = () => p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const chooseCard = async (id, choice) => {
    const target = card(id); await target.waitFor({ state: 'visible' })
    await click(target.locator('.animation-project-menu button'), 'open exact copy/source card ' + id)
    await click(p.getByRole('menuitem', { name: choice, exact: true }), 'choose explicit catalog action')
  }
  const showCatalog = async (search, trash = false) => {
    await click(button(p.locator('.app-navigation-rail'), labels.animation), 'open animation host')
    await stageReady()
    if (await editor().isVisible()) {
      assert(!/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'Caller must finish any pre-existing animation draft; this helper never saves someone else\'s edits.')
      await click(button(editor(), labels.back), 'save barrier and return from clean existing editor')
    }
    await catalog().waitFor({ state: 'visible' })
    assert.equal(await catalog().locator('.animation-pending-operation').count(), 0, 'Do not consume or clear a previous unknown animation operation.')
    const filter = button(catalog(), labels.projectFilter)
    if (await filter.getAttribute('data-value') !== 'all') {
      await click(filter, 'read-only all-project filter')
      await click(p.getByRole('option', { name: labels.allProjects, exact: true }), 'all projects option')
      await p.keyboard.press('Escape')
    }
    await catalog().getByRole('textbox', { name: labels.search, exact: true }).fill(search)
    await click(button(catalog().locator('.animation-catalog-tabs'), trash ? labels.trash : labels.all), 'read-only normal/trash filter')
    await waitFor(async () => !/正在读取|Loading/u.test(await catalog().locator('.animation-catalog-status').innerText()), 'animation catalog query settled')
  }
  const ensureTree = async () => {
    const tree = p.locator('.creative-tree')
    if (!await tree.isVisible()) await click(p.locator('.creative-tree-toggle'), 'open projects drawer')
    await tree.waitFor({ state: 'visible' }); return tree
  }
  const unknownGates = async () => (await t.api({ type: 'effectGates', projectId: identity.projectId })).result
  const releaseOwnFixture = async () => {
    if (!facts.copyId || !facts.leaseFixtureHeld) return
    await api('editorLease', { animationId: facts.copyId, editorId, action: 'release' })
    facts.leaseFixtureHeld = false; record('release-helper-owned-public-lease', { animationId: facts.copyId, editorId })
  }
  assert.equal(await p.locator('.settings-modal').count(), 0, 'Close settings through the caller before this helper; no pending setting is discarded.')
  assert.equal(await dialog().count(), 0, 'Do not dismiss a pre-existing lifecycle dialog.')
  const sourceBefore = await document(sourceId), sourceRenders = await api('renders', sourceId), gatesBefore = await unknownGates(), modelRequestsBefore = await t.s.modelRequestCount()
  if (resume) {
    assert.equal(hash(sourceBefore), previous.sourceBefore.hash, 'The protected source must still match the original attempt.')
    assert.equal(hash(sourceRenders), previous.sourceBefore.rendersHash, 'The protected renders must still match the original attempt.')
    assert.deepEqual(gatesBefore, previous.unknownGatesBefore, 'The protected unknown gates must still match the original attempt.')
  }
  facts.sourceBefore = { revision: sourceBefore.revision, hash: hash(sourceBefore), rendersHash: hash(sourceRenders) }
  facts.unknownGatesBefore = gatesBefore; t.save()
  try {
    if (!resume) await t.check('F07-final4-owned-lease-blocker-to-exact-native-editor', async () => {
      await showCatalog(sourceBefore.content.title)
      await card(sourceId).waitFor({ state: 'visible' })
      await chooseCard(sourceId, labels.duplicate); await dialog().waitFor({ state: 'visible' })
      await dialog().getByRole('textbox').fill(title)
      await click(button(dialog(), labels.duplicateConfirm), 'create helper-owned copy via actual UI')
      await dialog().waitFor({ state: 'hidden' })
      const copy = await waitFor(async () => {
        const page = await api('listCatalog', { search: title, trash: false, limit: 100 })
        assert(page.items.length <= 1, 'Unique helper title must resolve to only one new source.')
        return page.items[0]
      }, 'helper copy durable Main identity')
      assert.notEqual(copy.id, sourceId); assert.deepEqual(copy.projectIds, [])
      facts.copyId = copy.id; facts.copyTitle = title; facts.copyCreatedRevision = copy.revision; t.save()
      await showCatalog(title); await card(copy.id).waitFor({ state: 'visible' })
      const before = await impact(copy.id)
      assert.equal(before.canTrash, true); assert(!before.blockers.some(item => item.code === 'animation_manual_lease_active'), 'Do not take over another editor.')
      await api('editorLease', { animationId: copy.id, editorId, action: 'acquire' })
      facts.leaseFixtureHeld = true; record('acquire-helper-owned-public-lease', { animationId: copy.id, editorId, fixtureBoundary: 'Actual Main lease fixture, no second physical editor.' })
      const blocked = await impact(copy.id), ownBlocker = blocked.blockers.find(item => item.id === editorId)
      assert.equal(blocked.canTrash, false); assert.deepEqual(ownBlocker?.target, { kind: 'animation', id: copy.id })
      await chooseCard(copy.id, labels.moveTrash); await dialog().waitFor({ state: 'visible' })
      assert.equal(await button(dialog(), labels.moveTrash).isDisabled(), true)
      await button(dialog(), labels.openAnimation).waitFor({ state: 'visible' })
      await t.capture('final4-animation-blocker-owned-lease-protected')
      await click(button(dialog(), labels.openAnimation), 'explicit blocker destination while Main lease remains active')
      await dialog().locator('[role="alert"]').waitFor({ state: 'visible' })
      assert.equal(await editor().count(), 0, 'A different editor cannot bypass an active lease.')
      assert((await impact(copy.id)).blockers.some(item => item.id === editorId), 'A failed open must not release the helper fixture lease.')
      record('other-editor-open-safely-refused', { animationId: copy.id, error: await dialog().locator('[role="alert"]').innerText() })
      await releaseOwnFixture()
      await click(button(dialog(), labels.openAnimation), 'open exact destination after explicit owner release')
      await editor().waitFor({ state: 'visible' }); await stageReady()
      assert.equal(await editor().getByRole('textbox', { name: labels.title, exact: true }).inputValue(), title)
      const realEditor = await impact(copy.id), realLease = realEditor.blockers.find(item => item.code === 'animation_manual_lease_active')
      assert(realLease && realLease.id !== editorId); assert.deepEqual(realLease.target, { kind: 'animation', id: copy.id })
      assert.equal((await document(copy.id)).revision, copy.revision, 'Opening a source does not write another version.')
      await t.capture('final4-animation-blocker-exact-editor-open')
      await click(button(editor(), labels.back), 'actual editor save barrier and controller lease release')
      await catalog().waitFor({ state: 'visible' })
      await waitFor(async () => !(await impact(copy.id)).blockers.some(item => item.code === 'animation_manual_lease_active'), 'real editor Back releases its own lease')
      await showCatalog(title); await chooseCard(copy.id, labels.moveTrash); await dialog().waitFor({ state: 'visible' })
      await click(button(dialog(), labels.recheck), 'explicit recheck after returning from native editor')
      const clear = await impact(copy.id); assert.equal(clear.canTrash, true)
      await waitFor(async () => !await button(dialog(), labels.moveTrash).isDisabled(), 'fresh Main impact enables only the explicit trash action')
      await t.capture('final4-animation-blocker-rechecked-clear')
      await click(button(dialog(), labels.cancel), 'retain helper copy without deletion')
      const result = { copyId: copy.id, copyRevision: copy.revision, blocked, realEditorLease: realLease, rechecked: clear, fixtureLeaseReleased: true, actualEditorReleasePath: 'Visible Back -> controller.close -> Main editorLease release', sourceUnchanged: hash(await document(sourceId)) === facts.sourceBefore.hash }
      facts.leaseAndEditor = result; return result
    })
    await t.check('F06-F08-final4-project-association-blocker-manage-and-recheck' + (resume ? '-resume' : ''), async () => {
      const choice = () => dialog().locator('label.animation-project-choice').filter({ hasText: projectTitle }).locator('input[type="checkbox"]')
      let project, linked
      if (resume) {
        project = (await t.s.snapshot()).projects.find(item => item.id === facts.projectId)
        assert.equal(project?.value.title, projectTitle, 'Resume only the exact existing helper project.')
        const trashed = (await api('listCatalog', { search: title, trash: true, limit: 100 })).items.find(item => item.id === facts.copyId)
        assert(trashed?.deletedAt && trashed.title === title, 'Resume only the exact already-trashed helper copy; do not replay a trash operation.')
        assert(!(await api('listCatalog', { search: title, trash: false, limit: 100 })).items.some(item => item.id === facts.copyId))
        linked = await impact(facts.copyId)
        assert.deepEqual(linked.projectLinks.map(link => link.projectId), [project.id])
        record('resume-exact-helper-copy-project-from-trash', { animationId: facts.copyId, projectId: project.id, revision: trashed.revision, replayedBusinessWrites: 0 })
      } else {
        await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'open assistant to create a dedicated helper project')
        await stageReady(); const tree = await ensureTree(), beforeIds = new Set((await t.s.snapshot()).projects.map(item => item.id))
        await click(button(tree, labels.newProject), 'new helper-owned project')
        const form = tree.locator('.creative-create')
        await form.getByRole('textbox', { name: labels.projectName, exact: true }).fill(projectTitle)
        await click(button(form, labels.createProject), 'create dedicated project via actual UI')
        project = await waitFor(async () => (await t.s.snapshot()).projects.find(item => !beforeIds.has(item.id) && item.value.title === projectTitle), 'new dedicated project Main identity')
        facts.projectId = project.id; facts.projectTitle = projectTitle; t.save()
        await showCatalog(title); await chooseCard(facts.copyId, labels.manage); await dialog().waitFor({ state: 'visible' })
        await choice().waitFor({ state: 'visible' }); assert.equal(await choice().isChecked(), false)
        await click(choice(), 'explicitly associate only helper copy and helper project')
        await click(button(dialog(), labels.manage), 'save explicit association')
        await dialog().waitFor({ state: 'hidden' })
        linked = await waitFor(async () => { const value = await impact(facts.copyId); return value.projectLinks.some(link => link.projectId === project.id) && value }, 'real project association')
        assert.deepEqual(linked.projectLinks.map(link => link.projectId), [project.id])
        await showCatalog(title); await chooseCard(facts.copyId, labels.moveTrash); await dialog().waitFor({ state: 'visible' })
        await click(button(dialog(), labels.moveTrash), 'trash only helper-owned copy')
        await dialog().waitFor({ state: 'hidden' })
        const trashed = await waitFor(async () => (await api('listCatalog', { search: title, trash: true, limit: 100 })).items.find(item => item.id === facts.copyId), 'helper copy durable in trash catalog')
        assert(trashed.deletedAt, 'The trash catalog, rather than editable get, exposes deleted state.')
      }
      await showCatalog(title, true); await chooseCard(facts.copyId, labels.purgeMenu); await dialog().waitFor({ state: 'visible' })
      assert.equal(await button(dialog(), labels.purge).isDisabled(), true)
      const protectedImpact = await impact(facts.copyId); assert.equal(protectedImpact.canPurge, false)
      assert(protectedImpact.blockers.some(item => item.code === 'animation_project_reference' && item.id === project.id))
      await t.capture('final4-animation-blocker-real-project-reference')
      await click(button(dialog(), labels.manage), 'processing entry opens exact source association editor')
      await choice().waitFor({ state: 'visible' }); assert.equal(await choice().isChecked(), true)
      assert.deepEqual((await impact(facts.copyId)).projectLinks.map(link => link.projectId), [project.id], 'Opening the processing entry cannot alter ownership.')
      await click(choice(), 'explicitly detach only the helper project')
      await click(button(dialog(), labels.manage), 'confirm helper association removal')
      await dialog().waitFor({ state: 'hidden' })
      await waitFor(async () => (await impact(facts.copyId)).projectLinks.length === 0, 'explicit association detach durable')
      await chooseCard(facts.copyId, labels.purgeMenu); await dialog().waitFor({ state: 'visible' })
      await click(button(dialog(), labels.recheck), 'explicit recheck after handling project reference')
      await waitFor(async () => !await button(dialog(), labels.purge).isDisabled(), 'fresh impact permits a later explicit permanent delete')
      const clear = await impact(facts.copyId); assert.equal(clear.canPurge, true)
      await t.capture('final4-animation-blocker-project-rechecked')
      await click(button(dialog(), labels.cancel), 'preserve copy and all originals; do not permanently delete')
      await chooseCard(facts.copyId, labels.restore)
      const restored = await waitFor(async () => (await api('listCatalog', { search: title, trash: false, limit: 100 })).items.find(item => item.id === facts.copyId), 'helper copy restored to editable catalog')
      assert(!restored.deletedAt)
      await showCatalog(title); await card(facts.copyId).waitFor({ state: 'visible' })
      const result = { copyId: facts.copyId, projectId: project.id, associatedImpact: linked, protectedImpact, clearImpact: clear, finalCopy: await document(facts.copyId), permanentDeletionPerformed: false }
      facts.projectReference = result; return result
    })
    const sourceAfter = await document(sourceId), rendersAfter = await api('renders', sourceId), gatesAfter = await unknownGates()
    assert.deepEqual(sourceAfter, sourceBefore, 'Protected source, content and revision stay unchanged.')
    assert.deepEqual(rendersAfter, sourceRenders, 'Protected render/source receipts stay unchanged.')
    assert.deepEqual(gatesAfter, gatesBefore, 'Existing unknown gates are neither consumed nor rewritten.')
    assert.equal(await t.s.modelRequestCount(), modelRequestsBefore, 'Blocker UI must not send model requests.')
    facts.protectedSourceAfter = { revision: sourceAfter.revision, hash: hash(sourceAfter), rendersHash: hash(rendersAfter) }
    facts.existingUnknownGatesUnchanged = true; facts.addedModelRequests = 0
    await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'return to original assistant context')
    await stageReady(); const tree = await ensureTree()
    await click(button(tree.locator('.creative-sidebar-views'), labels.projects), 'show active project list')
    const projectSearch = tree.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }); await projectSearch.fill('')
    await click(tree.locator(`[data-project-id="${identity.projectId}"]`), 'restore original protected project selection')
    await ensureTree(); await click(tree.locator(`[data-session-id="${identity.sessionId}"]`), 'restore original protected session selection')
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === identity.sessionId, 'original assistant selection restored')
    facts.status = 'Passed'; facts.finishedAt = new Date().toISOString(); t.save(); return facts
  } catch (error) {
    facts.status = 'Failed'; facts.error = String(error.stack ?? error); facts.finishedAt = new Date().toISOString(); t.save(); throw error
  } finally {
    if (facts.leaseFixtureHeld) {
      try { await releaseOwnFixture() }
      catch (error) { facts.cleanup = { status: 'Failed', animationId: facts.copyId, editorId, error: String(error.message ?? error), instruction: 'Release only this exact helper-owned editor lease; never release another editor ID.' }; t.save() }
    }
  }
}

module.exports = { run }
