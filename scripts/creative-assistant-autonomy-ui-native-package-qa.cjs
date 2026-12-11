'use strict'

// The caller owns the existing isolated packaged App and local model fixture.
// UI creates and saves the source. The scripted model must learn its identity
// from actual project links and full native reads, never the observer's ID.
// Re-entry only inspects the original checkpoint; it cannot submit a new call.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(value).digest('hex')
const readNative = (t, id) => t.s.page.evaluate(async id => ({ document: await window.videoTool.animation.get(id), versions: await window.videoTool.animation.versions(id), impact: await window.videoTool.animation.deletionImpact(id) }), id)
const catalog = (t, projectId) => t.s.page.evaluate(projectId => window.videoTool.animation.listCatalog({ projectId, trash: false, limit: 100 }), projectId)

function checkpointFile(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  assert(output.startsWith(evidenceRoot + path.sep), 'Keep evidence in this task execution directory.')
  const relative = path.relative(path.join(root, 'tmp/creative-runtime'), profile)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Operate only the already-owned isolated profile.')
  return path.join(output, 'ui-created-native-checkpoint.jsonl')
}

function append(t, value, stage, extra = {}) {
  Object.assign(value, extra, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(checkpointFile(t), JSON.stringify(clone(value)) + '\n', 'utf8')
  t.save()
}

async function observe(t, value) {
  const snapshot = await t.s.snapshot(), current = snapshot.sessions.find(s => s.id === value.owner.sessionId)
  const catalogPage = await catalog(t, value.owner.projectId)
  const matches = catalogPage.items.filter(row => [value.createdTitle, value.humanTitle, value.finalHumanTitle].includes(row.title))
  const id = value.animationId ?? (matches.length === 1 ? matches[0].id : undefined)
  const nativeFact = id ? await readNative(t, id).catch(error => ({ readError: String(error.message ?? error) })) : undefined
  const messages = current?.value.messages.filter(message => message.role === 'user' && message.text === value.goal) ?? []
  return { currentSession: current, readiness: (await t.api({ type: 'readiness', sessionId: value.owner.sessionId })).result,
    approvals: (await t.api({ type: 'toolApprovals', ...value.owner, includeResolved: true })).result,
    gates: (await t.api({ type: 'effectGates', ...value.owner, includeResolved: true })).result,
    catalogMatches: matches, nativeFact, originalMessages: messages }
}

async function inspect(t) {
  const file = checkpointFile(t)
  assert(fs.existsSync(file), 'An original checkpoint is required for read-only inspection.')
  const value = JSON.parse(fs.readFileSync(file, 'utf8').trim().split(/\r?\n/u).at(-1))
  assert.equal(value.profile, path.resolve(t.media.profile))
  const observation = await observe(t, value)
  const out = { status: 'Unrun', recordedAt: new Date().toISOString(), originalStatus: value.status, originalStage: value.stage,
    checkpoint: file, observation, originalNeverResubmitted: true,
    boundary: 'Read-only observation of the exact original UI/model attempt. This does not overwrite an earlier Failed check or claim unperformed UI controls.' }
  const artifact = path.join(t.output, `ui-created-native-readonly-inspection-${Date.now()}-${randomUUID().slice(0, 6)}.json`)
  fs.writeFileSync(artifact, JSON.stringify(out, null, 2) + '\n', { flag: 'wx' })
  ;(t.report.uiCreatedNativeInspections ??= []).push({ artifact, status: out.status }); t.save()
  return out
}

async function run(t) {
  const file = checkpointFile(t)
  if (fs.existsSync(file)) return inspect(t)
  assert(t.ux && typeof t.ux.selectCalls === 'function', 'Reuse the existing authorized deterministic model fixture.')
  const identity = t.identity ?? t.report.identity, owner = { projectId: identity.projectId, sessionId: identity.sessionId }
  const snapshot = await t.s.snapshot(), project = snapshot.projects.find(row => row.id === owner.projectId)
  assert(project?.value.title, 'Use the caller existing project and actual visible project title.')
  const nonce = randomUUID().slice(0, 10), marker = `UI_NATIVE_${nonce}`
  const value = { schemaVersion: 1, status: 'Unrun', owner, profile: path.resolve(t.media.profile), packageIdentity: clone(t.report.packageIdentity),
    scriptSha256: sha(fs.readFileSync(__filename)), marker, projectTitle: project.value.title,
    createdTitle: `Created in native UI ${marker}`, humanTitle: `Human saved native ${marker}`, finalHumanTitle: `Human continued after assistant ${marker}`,
    visibleHeading: `Assistant continued this native work ${nonce}`, modelRequests: [], linked: [],
    boundary: 'Actual package UI creates a new Animation, associates this existing project, saves a real human title and releases its editor lease. A title-only goal makes fixed official runtime discover complete schemas, page actual project links, read native sources, save the matching source once and read it again. Existing local scripted model only; no real inference, media, database writes, private IPC, grant, OAuth or upload.' }
  value.goal = `Find the animation named “${value.humanTitle}” in this project. Change its visible title-layer text to “${value.visibleHeading}”, keep the animation name and all its other content, save it and verify the saved result.`
  fs.closeSync(fs.openSync(file, 'wx'))
  append(t, value, 'original-attempt-created-before-any-ui-mutation')
  const result = { status: 'Unrun', startedAt: new Date().toISOString(), checkpoint: file, owner, packageIdentity: value.packageIdentity, scriptSha256: value.scriptSha256, boundary: value.boundary }
  const artifact = path.join(t.output, `ui-created-native-attempt-${Date.now()}-${nonce}.json`)
  const p = t.s.page, prior = t.ux.selectCalls
  let model
  try {
    await native.policy(t, 'automatic')
    await t.check('M02-P-ui-create-associate-human-save-native-animation', async () => {
      const before = await catalog(t, owner.projectId)
      append(t, value, 'before-native-rail-and-catalog-controls', { beforeCatalogIds: before.items.map(row => row.id), createButtonActivations: 0 })
      await t.s.click(button(p.locator('.app-navigation-rail'), rx('动画制作', 'Animation')), 'open actual native animation rail')
      const workspace = p.getByTestId('animation-workspace')
      await workspace.waitFor()
      await t.s.click(button(workspace, rx('新建动画', 'New animation')), 'open actual native creation dialog')
      const dialog = p.locator('.animation-catalog-dialog')
      await dialog.waitFor()
      await dialog.getByLabel(rx('动画名称', 'Animation name'), { exact: true }).fill(value.createdTitle)
      const association = dialog.locator('.animation-project-choice').filter({ hasText: value.projectTitle })
      assert.equal(await association.count(), 1, 'Select the exact existing project by its real visible title.')
      await association.getByRole('checkbox').check()
      append(t, value, 'before-single-actual-native-create-submit', { createButtonActivations: 1 })
      await t.s.click(button(dialog, rx('新建动画', 'New animation')), 'create this exact UI source and selected project association once')
      const editor = p.getByTestId('animation-editor')
      await editor.waitFor({ timeout: 30000 })
      const created = await waitFor(async () => {
        const matches = (await catalog(t, owner.projectId)).items.filter(row => row.title === value.createdTitle)
        assert(matches.length <= 1, 'One UI submission must not create duplicate native sources.')
        return matches.length === 1 && await readNative(t, matches[0].id)
      }, 'actual UI-created animation and project association persisted', 30000)
      assert(!value.beforeCatalogIds.includes(created.document.id))
      assert(created.impact.projectLinks.some(row => row.projectId === owner.projectId))
      append(t, value, 'native-ui-create-confirmed', { animationId: created.document.id, uiCreated: created })
      assert.equal(await editor.locator('.animation-title').inputValue(), value.createdTitle)
      append(t, value, 'before-first-human-title-save')
      await editor.locator('.animation-title').fill(value.humanTitle)
      await t.s.click(button(editor, rx('保存', 'Save')), 'save actual human title in this same native editor')
      const human = await waitFor(async () => {
        const actual = await readNative(t, value.animationId)
        return actual.document.revision > created.document.revision && actual.document.content.title === value.humanTitle && actual
      }, 'real human title and native CAS version saved', 30000)
      assert(human.impact.blockers.some(row => row.code === 'animation_manual_lease_active'))
      append(t, value, 'first-human-save-confirmed', { human })
      await t.capture('r2-eighth-ui-created-animation-human-saved-source')
      append(t, value, 'before-native-back-releases-human-editor')
      await t.s.click(button(editor, rx('返回动画列表', 'Back to animations')), 'close actual native editor through its save barrier')
      await workspace.waitFor()
      const released = await waitFor(async () => {
        const actual = await readNative(t, value.animationId)
        return !actual.impact.blockers.some(row => row.code === 'animation_manual_lease_active') && actual
      }, 'actual original editor lease released', 20000)
      assert.deepEqual(released.document, human.document)
      append(t, value, 'native-editor-save-barrier-and-release-confirmed', { released })
      return { owner, animationId: value.animationId, uiCreated: created, human, released,
        createButtonActivations: value.createButtonActivations, scope: 'Actual UI create + project checkbox + human title Save + Back to animations. Public native reads observe facts only; no SDK/native create was substituted.' }
    })

    const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
    const { createRuntimeDiscoveryFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-runtime-discovery-fixture.mjs')).href)
    model = { discovery: createRuntimeDiscoveryFixture(), phase: 'links', afterId: undefined, pages: 0, candidates: [], index: 0, pending: undefined, target: undefined, saved: undefined, verified: undefined }
    t.ux.selectCalls = async context => {
      if (!context.userText.includes(marker)) return prior(context)
      value.modelRequests.push({ requestIndex: context.requestIndex, body: clone(context.body) })
      if (model.pending) {
        const pending = model.pending, receipt = creativeScenarioReplies(context.body).get(pending.id)
        assert(receipt, 'Each original native call must return through the actual official model request.')
        value.linked.push({ ...pending, receipt: clone(receipt) })
        append(t, value, 'actual-original-tool-receipt', { lastModelPhase: model.phase })
        assert(!receipt.error && !receipt.isError && !receipt.code, JSON.stringify(receipt))
        if (pending.tool === 'project_context_page') {
          const page = receipt.result
          assert.equal(page.collection, 'links'); assert(Array.isArray(page.items)); assert(++model.pages <= 20)
          for (const row of page.items) if (row.value?.objectKind === 'animation' && row.value?.access === 'write' && !model.candidates.includes(row.value.objectId)) model.candidates.push(row.value.objectId)
          if (page.hasMore) { assert(page.nextAfterId && page.nextAfterId !== model.afterId); model.afterId = page.nextAfterId }
          else { assert(model.candidates.length > 0, 'Discover this project owned sources from actual Main links.'); model.phase = 'find' }
        } else if (pending.tool === 'animation_get' && model.phase === 'find') {
          const document = receipt.result
          assert.equal(document.id, pending.args.animationId)
          if (document.content.title === value.humanTitle) {
            model.target = clone(document)
            const content = clone(document.content), layer = content.layers.find(row => row.kind === 'text')
            assert(layer, 'The UI-created title template contains real editable text.')
            layer.text = value.visibleHeading; model.content = content; model.phase = 'save'
            append(t, value, 'model-discovered-by-real-link-and-exact-title', { modelDiscoveredId: document.id, modelRead: document })
          } else model.index++
        } else if (pending.tool === 'animation_save') {
          const saved = receipt.result
          assert.equal(saved.id, model.target.id); assert(saved.revision > model.target.revision); assert.deepEqual(saved.content, model.content)
          model.saved = clone(saved); model.phase = 'verify'
          append(t, value, 'assistant-original-native-save-confirmed', { assistantSaved: saved })
        } else if (pending.tool === 'animation_get' && model.phase === 'verify') {
          assert.deepEqual(receipt.result, model.saved); model.verified = clone(receipt.result); model.phase = 'done'
          append(t, value, 'assistant-original-native-readback-confirmed', { assistantVerified: receipt.result })
        } else throw Error('Unexpected original native result phase ' + model.phase)
        model.pending = undefined
      }
      if (model.phase === 'done') return []
      let tool, args
      if (model.phase === 'links') { tool = 'project_context_page'; args = { collection: 'links', limit: 25, ...(model.afterId ? { afterId: model.afterId } : {}) } }
      if (model.phase === 'find') { assert(model.index < model.candidates.length, 'The title-only goal must find the actual human-saved source through model-visible links.'); tool = 'animation_get'; args = { animationId: model.candidates[model.index] } }
      if (model.phase === 'save') { tool = 'animation_save'; args = { animationId: model.target.id, expectedRevision: model.target.revision, content: model.content } }
      if (model.phase === 'verify') { tool = 'animation_get'; args = { animationId: model.target.id } }
      const discovery = model.discovery(context.body, context.call, tool)
      if (discovery) return [discovery]
      const selected = context.call(tool, args)
      selected.function.arguments = JSON.stringify({ input: args })
      model.pending = { id: selected.id, tool, args: clone(args) }
      append(t, value, 'before-exact-model-selected-call', { lastSelectedCall: model.pending })
      return [selected]
    }
    await t.check('M02-P-ui-created-native-model-discovers-saves-and-reads-original', async () => {
      await ui.selectConversation(t, owner.sessionId)
      const beforeSession = (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId)
      assert(beforeSession)
      const ready = (await t.api({ type: 'readiness', sessionId: owner.sessionId })).result
      assert(ready.controls.canStart, 'Run this one goal only after prior original work has settled.')
      assert.equal(ready.runtime.state, 'ready'); assert.equal(ready.model.state, 'ready')
      value.beforeUserTurnIds = beforeSession.value.messages.filter(row => row.role === 'user').map(row => row.turnId)
      assert(!value.goal.includes(value.animationId), 'The UI observer ID must never be inserted into the user goal.')
      append(t, value, 'before-single-title-only-goal-submit', { assistantSubmitCount: 1 })
      await p.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true }).fill(value.goal)
      await t.s.click(button(p.getByTestId('creative-composer'), rx('发送', 'Send')), 'send only the human animation title and desired visible content')
      const message = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.find(row => row.role === 'user' && row.text === value.goal && !value.beforeUserTurnIds.includes(row.turnId)), 'one actual original title-only input', 30000)
      append(t, value, 'original-title-only-user-input-admitted', { originalTurnId: message.turnId })
      await waitFor(async () => {
        const state = (await t.api({ type: 'readiness', sessionId: owner.sessionId })).result
        if (['failed', 'reconciliation_required'].includes(state.run.state)) throw Error(JSON.stringify(state.run))
        return state.run.turnId === value.originalTurnId && state.run.state === 'completed' && model.phase === 'done'
      }, 'same original official input finishes native edit and readback', 150000)
      assert.equal(model.target.id, value.animationId, 'Only compare with the UI observer after model discovery has completed.')
      assert.equal(model.target.revision, value.human.document.revision)
      assert.deepEqual(model.target.content, value.human.document.content)
      assert.equal(value.linked.filter(row => row.tool === 'animation_save').length, 1)
      assert.equal(value.assistantSubmitCount, 1)
      assert.equal((await t.s.snapshot()).sessions.find(row => row.id === owner.sessionId).value.messages.filter(row => row.role === 'user' && row.text === value.goal).length, 1)
      const observation = await observe(t, value)
      assert.deepEqual(observation.nativeFact.document, model.verified)
      assert.equal(observation.gates.filter(row => row.active).length, 0)
      assert.equal(observation.approvals.filter(row => row.status === 'pending').length, 0)
      append(t, value, 'original-assistant-edit-and-observation-confirmed', { afterAssistant: observation })
      await t.capture('r2-eighth-ui-created-animation-assistant-original-readback')
      return { owner, originalTurnId: value.originalTurnId, animationId: value.animationId, originalUserGoal: value.goal,
        discoveredFromActualLinks: true, loadedCompleteSchemas: true, assistantSubmitCount: 1, nativeSaveCalls: 1,
        before: value.human.document, saved: model.saved, verified: model.verified, linked: value.linked,
        checkpoint: file, scope: 'M02/ui-created-native-edit actual P; title-only user goal, official runtime deterministic model, real Main project links/schema/native save/CAS/readback. No UI observer ID is supplied to the model selection.' }
    })

    await t.check('M02-P-ui-created-native-same-host-human-continues-after-assistant', async () => {
      append(t, value, 'before-open-original-source-in-same-native-host')
      await t.s.click(button(p.locator('.app-navigation-rail'), rx('动画制作', 'Animation')), 'return to this exact source in its native animation host')
      const workspace = p.getByTestId('animation-workspace'); await workspace.waitFor()
      await workspace.getByRole('textbox', { name: rx('搜索动画', 'Search animations'), exact: true }).fill(value.humanTitle)
      const card = workspace.locator(`[data-animation-id="${value.animationId}"]`)
      await card.waitFor(); assert.equal(await card.count(), 1)
      await t.s.click(card.locator('.animation-project-open'), 'open the exact same UI-created source after assistant save')
      const editor = p.getByTestId('animation-editor'); await editor.waitFor()
      assert.equal(await editor.locator('.animation-title').inputValue(), value.humanTitle)
      const before = await readNative(t, value.animationId)
      assert.deepEqual(before.document, model.verified)
      append(t, value, 'before-final-human-native-save')
      await editor.locator('.animation-title').fill(value.finalHumanTitle)
      await t.s.click(button(editor, rx('保存', 'Save')), 'continue actual human editing of the original source after assistant changes')
      const human = await waitFor(async () => {
        const actual = await readNative(t, value.animationId)
        return actual.document.revision > model.verified.revision && actual.document.content.title === value.finalHumanTitle && actual
      }, 'human continuation saves same native identity and new version', 30000)
      assert.deepEqual({ ...human.document.content, title: value.humanTitle }, model.verified.content)
      await t.capture('r2-eighth-ui-created-animation-final-human-continuation')
      await t.s.click(button(editor, rx('返回动画列表', 'Back to animations')), 'release this final human editor through its save barrier')
      await workspace.waitFor()
      const final = await waitFor(async () => {
        const actual = await readNative(t, value.animationId)
        return !actual.impact.blockers.some(row => row.code === 'animation_manual_lease_active') && actual
      }, 'final native human lease releases', 20000)
      assert.deepEqual(final.document, human.document)
      value.status = 'Passed'; append(t, value, 'same-original-source-human-continuation-complete', { finalHuman: human, final })
      return { owner, animationId: value.animationId, originalTurnId: value.originalTurnId, before, human, final, checkpoint: file,
        sourceCreatedThroughUi: true, sourceRemainsEditable: true, originalNeverResubmitted: true, scope: 'Same original native Animation editor, real human title Save, persisted version/history and save-barrier lease release after the single assistant edit.' }
    })
    result.status = 'Passed'; result.observation = await observe(t, value)
    return result
  } catch (error) {
    value.status = 'Failed'; append(t, value, 'original-attempt-failed-preserved', { error: String(error.stack ?? error) })
    result.status = 'Failed'; result.error = value.error
    result.observation = await observe(t, value).catch(failure => ({ readError: String(failure.stack ?? failure) }))
    throw error
  } finally {
    t.ux.selectCalls = prior
    result.finishedAt = new Date().toISOString()
    fs.writeFileSync(artifact, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
    ;(t.report.uiCreatedNativeAttempts ??= []).push({ artifact, status: result.status, checkpoint: file }); t.save()
  }
}

module.exports = { run, inspect }
