'use strict'

// The caller owns the only packaged App and official runtime. All business
// changes below use visible native UI or the caller's actual runtime tools.
// Public bridge calls are read-only verification, never a mutation fallback.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { read, probeOriginal } = require('./creative-assistant-ux-native-hosts.cjs')
const hash = value => createHash('sha256').update(value).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  back: /^(返回动画列表|Back to animations)$/u,
  title: /^(动画名称|Animation title)$/u,
  save: /^(保存|Save)$/u,
  source: /^(源码|Source)$/u,
  text: /^(文字|Text)$/u,
}

async function run(t, { onlyChat = false } = {}) {
  assert(t?.s?.page && t?.s?.app && t?.legacy?.configure && t?.check && t?.report?.identity)
  assert(t.report.animation?.animationId && t.report.chat?.workspaceItemId && t.report.chat?.textMessageId, 'Complete the actual Animation and Chat native-host scenarios first.')
  const p = t.s.page, identity = { ...t.report.identity }, animationId = t.report.animation.animationId
  const token = randomUUID().slice(0, 8), editor = () => p.getByTestId('animation-editor')
  const document = id => p.evaluate(id => window.videoTool.animation.get(id), id)
  const impact = id => p.evaluate(id => window.videoTool.animation.deletionImpact(id), id)
  const versions = id => p.evaluate(id => window.videoTool.animation.versions(id), id)
  const catalog = query => p.evaluate(query => window.videoTool.animation.listCatalog(query), query)
  const stageReady = () => p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const click = (locator, label) => t.s.click(locator, 'native continuation: ' + label)
  const facts = onlyChat ? t.report.continuation : t.report.continuation = {
    status: 'Unrun', token, identity, startedAt: new Date().toISOString(),
    boundary: 'Caller packaged Windows App, production Main/preload/SQLite, actual human UI and official runtime. Model choices are scripted locally; no paid provider or OAuth calls. Animation and Chat only; other host continuation requires separate evidence.',
    businessPublicApiWrites: 0,
  }
  assert(facts, 'The Chat-only rerun requires the existing continuation report; preserve the completed Animation evidence.')
  if (onlyChat) {
    facts.reruns ??= []
    facts.reruns.push({ scope: 'Chat only', startedAt: new Date().toISOString(), previousStatus: facts.status, ...(facts.error ? { previousError: facts.error } : {}) })
    facts.status = 'Unrun'; delete facts.error
    await p.keyboard.press('Escape')
  }
  t.save()
  const showTree = async () => {
    const row = p.locator(`.creative-tree [data-project-id="${identity.projectId}"]`)
    if (!await row.isVisible()) await click(p.locator('.creative-tree-toggle'), 'show project tree')
    await row.waitFor({ state: 'visible' })
    return row
  }
  const assistant = async () => {
    await click(button(p.locator('.app-navigation-rail'), labels.assistant), 'return to Creative Assistant')
    await stageReady()
    await click(await showTree(), 'select original project identity')
    await showTree()
    await click(p.locator(`.creative-tree [data-session-id="${identity.sessionId}"]`), 'select original session identity')
    await p.getByTestId('creative-composer').waitFor({ state: 'visible' })
    const state = await t.s.snapshot(), session = state.sessions.find(item => item.id === identity.sessionId)
    assert.equal(session?.projectId, identity.projectId)
  }
  const openLinkedObject = async id => {
    await assistant(); await showTree()
    const entry = p.locator(`.creative-tree button[data-object-id="${id}"]`)
    assert.equal(await entry.count(), 1, 'Open the exact real left-side object identity, never a title or ordinal.')
    await click(entry, 'open actual linked native object ' + id); await stageReady()
  }
  const releaseEditor = async id => {
    await click(button(editor(), labels.back), 'save barrier and Back to animations')
    await p.getByTestId('animation-workspace').waitFor({ state: 'visible' })
    const released = await waitFor(async () => {
      const current = await impact(id)
      return !current.blockers.some(item => item.code === 'animation_manual_lease_active') && current
    }, 'actual Main manual editor lease released', 15000)
    return { revision: released.revision, remainingBlockers: released.blockers, releasePath: 'actual Back -> controller.close() -> save barrier -> Main lease release' }
  }
  const sourceField = () => editor().getByRole('textbox', { name: /TypeScript \/ JavaScript/u })
  const exposeSource = async () => { if (!await sourceField().count()) await click(button(editor(), labels.source), 'open source editor') }
  const contexts = () => t.legacy.snapshot()
  const completedTrace = (prior, prefix) => {
    const snapshot = contexts(), added = snapshot.contexts.filter(item => !prior.has(item.key) && item.key.startsWith(prefix + ':'))
    assert.equal(added.length, 1); assert.equal(added[0].done, true); assert(!added[0].failure, added[0].failure)
    const trace = snapshot.trace.filter(item => item.context === added[0].key)
    assert(!trace.some(item => item.status === 'Failed')); return { context: added[0], trace }
  }
  const catalogCard = id => p.locator(`.animation-project[data-animation-id="${id}"]`)
  const menu = async (id, choice) => {
    const card = catalogCard(id); await card.waitFor({ state: 'visible' })
    await click(card.getByRole('button', { name: /^(动画操作 |Animation actions )/u }), 'open exact animation card menu ' + id)
    await click(p.getByRole('menuitem', { name: choice, exact: true }), 'choose native catalog action')
  }
  const confirmDialog = async (name, input) => {
    const dialog = p.locator('.animation-catalog-dialog'); await dialog.waitFor({ state: 'visible' })
    if (input !== undefined) await dialog.getByRole('textbox').fill(input)
    await click(button(dialog, name), 'confirm actual catalog dialog')
    await dialog.waitFor({ state: 'hidden' })
  }
  const filterCatalog = async (search, trash = false) => {
    const scope = p.getByTestId('animation-workspace')
    await scope.waitFor({ state: 'visible' })
    await scope.getByRole('textbox', { name: /^(搜索动画|Search animations)$/u, exact: true }).fill(search)
    await click(button(scope.locator('.animation-catalog-tabs'), trash ? /^(回收站|Trash)$/u : /^(全部|All)$/u), 'select read-only catalog filter')
    await waitFor(async () => !/正在读取|Loading/u.test(await scope.locator('.animation-catalog-status').innerText()), 'catalog query completed')
  }
  let original, human, continued
  try {
    if (!onlyChat) {
    await t.check('E09-animation-native-entry-human-save-and-main-lease-release', async () => {
      original = await document(animationId)
      const textIndex = original.content.layers.findIndex(item => item.kind === 'text' && item.visible)
      assert(textIndex >= 0); assert(original.content.audio.length > 0)
      await openLinkedObject(animationId)
      await editor().waitFor({ state: 'visible' })
      assert.equal(await editor().getByRole('textbox', { name: labels.title, exact: true }).inputValue(), original.content.title)
      const leased = await waitFor(async () => { const value = await impact(animationId); return value.blockers.some(item => item.code === 'animation_manual_lease_active') && value }, 'real editor holds Main deletion blocker', 15000)
      const humanTitle = 'UX 人工续改 ' + token, humanSource = original.content.source + '\n// UX actual human saved ' + token
      const humanText = original.content.layers[textIndex].text + ' · 人工确认 ' + token
      await editor().getByRole('textbox', { name: labels.title, exact: true }).fill(humanTitle)
      await exposeSource(); await sourceField().fill(humanSource)
      const layersTab = button(editor().locator('.animation-mobile-tabs'), /^(图层|Layers)$/u)
      if (await layersTab.isVisible()) await click(layersTab, 'show actual layers panel')
      await click(editor().locator('.animation-layer-row').nth(textIndex).getByRole('button').first(), 'select exact existing visible text layer')
      const parametersTab = button(editor().locator('.animation-mobile-tabs'), /^(参数|Parameters)$/u)
      if (await parametersTab.isVisible()) await click(parametersTab, 'show actual text inspector')
      await editor().getByRole('textbox', { name: labels.text, exact: true }).fill(humanText)
      await click(button(editor(), labels.save), 'commit actual human title/source/text edits')
      human = await waitFor(async () => {
        const value = await document(animationId)
        return value.revision > original.revision && value.content.title === humanTitle && value.content.source === humanSource && value.content.layers[textIndex].text === humanText && value
      }, 'human version persisted by production Main')
      assert(human.revision > original.revision, 'The real editor may autosave between separate human controls; use the actual final committed revision.')
      assert.deepEqual(human.content.assets, original.content.assets); assert.deepEqual(human.content.audio, original.content.audio)
      await waitFor(async () => !/未保存|Unsaved/u.test(await editor().locator('.animation-header').innerText()), 'saved header matches human version')
      await t.capture('10-native-animation-human-version')
      const release = await releaseEditor(animationId)
      facts.animation = { animationId, originalRevision: original.revision, humanRevision: human.revision, humanTitle, textLayerId: original.content.layers[textIndex].id, humanSourceSha256: hash(humanSource), leasedBlockers: leased.blockers, release }
      return { ...facts.animation, route: 'actual project sidebar exact object -> native editor', businessMutationPath: 'actual title/source/text controls -> Save -> Back' }
    })
    await t.check('E10-animation-real-runtime-reread-and-human-preserving-followup', async () => {
      const prior = new Set(contexts().contexts.map(item => item.key))
      t.legacy.configure({ animationId }); await assistant()
      const result = await sendAssistantUxScenario(t, 'CREATIVE_CASE3_AFTER ' + token + ' 基于刚保存的人工版本继续修改动画，保留源码和音轨。', { timeout: 180000 })
      const observed = completedTrace(prior, 'animation')
      assert.deepEqual(observed.trace.map(item => item.tool.replace(/^hoodmagic_/u, '')), ['project_context', 'animation_get', 'animation_save', 'animation_get', 'animation_versions'])
      continued = await document(animationId)
      assert.equal(continued.revision, human.revision + 1); assert.equal(continued.content.title, human.content.title); assert.equal(continued.content.source, human.content.source)
      assert.deepEqual(continued.content.assets, human.content.assets); assert.deepEqual(continued.content.audio, human.content.audio)
      assert.deepEqual(continued.content.layers.map(item => item.id), human.content.layers.map(item => item.id))
      const index = human.content.layers.findIndex(item => item.kind === 'text' && item.visible), layer = continued.content.layers[index]
      assert.equal(layer.text, human.content.layers[index].text + ` · 场景展示（助手修订 ${human.revision + 1}）`)
      assert.notDeepEqual(layer.keyframes, human.content.layers[index].keyframes)
      const savedVersions = await versions(animationId)
      for (const value of [original, human, continued]) assert(savedVersions.some(item => item.revision === value.revision && JSON.stringify(item.content) === JSON.stringify(value.content)), 'Original, human and Agent versions remain independently readable.')
      await openLinkedObject(animationId); await editor().waitFor({ state: 'visible' }); await exposeSource()
      assert.equal(await sourceField().inputValue(), human.content.source)
      assert.match(await editor().locator('.animation-header').innerText(), new RegExp('r' + continued.revision + '(?:\\D|$)', 'u'))
      await t.capture('11-native-animation-agent-followup')
      const release = await releaseEditor(animationId)
      Object.assign(facts.animation, { continuedRevision: continued.revision, answerId: result.answer.id, nativeToolTrace: observed, preservedVersions: [original.revision, human.revision, continued.revision], secondRelease: release })
      return { ...facts.animation, proof: 'Loaded local model generator only writes expectedRevision returned by actual animation_get; exact revision/content and persisted immutable versions verified through production Main.' }
    })
    await t.check('C09-animation-catalog-ui-copy-version-restore-trash-restore-purge', async () => {
      const sourceBefore = await document(animationId), sourceRenders = await p.evaluate(id => window.videoTool.animation.renders(id), animationId)
      const render = sourceRenders.find(item => item.id === t.report.animation.renderId && item.state === 'succeeded'); assert(render?.entryId)
      const library = await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100 }), placement = library.items.find(item => item.entry.id === render.entryId); assert(placement)
      const preview = await read(t, 'previewWorkbenchLibrary', placement.entry.id, placement.placement.id), readableBefore = await probeOriginal(t, preview.mediaUrl)
      const duplicateTitle = 'UX 生命周期副本 ' + token, renamedTitle = 'UX 生命周期已重命名 ' + token
      await filterCatalog(sourceBefore.content.title)
      await menu(animationId, /^(复制|Duplicate)$/u); await confirmDialog(/^(复制动画|Duplicate animation)$/u, duplicateTitle)
      const copy = await waitFor(async () => { const value = await catalog({ search: duplicateTitle, trash: false, limit: 100 }); assert(value.items.length <= 1); return value.items[0] }, 'new real duplicate identity')
      assert.notEqual(copy.id, animationId); assert.deepEqual(copy.projectIds, [])
      facts.animationLifecycle = { originalId: animationId, fixtureCopyId: copy.id, duplicateRevision: copy.revision }; t.save()
      await filterCatalog(duplicateTitle); await catalogCard(copy.id).waitFor({ state: 'visible' })
      await menu(copy.id, /^(重命名|Rename)$/u); await confirmDialog(/^(重命名动画|Rename animation)$/u, renamedTitle)
      const renamed = await document(copy.id); assert.equal(renamed.content.title, renamedTitle); assert.equal(renamed.revision, copy.revision + 1)
      await filterCatalog(renamedTitle); await click(catalogCard(copy.id).locator('.animation-project-open'), 'open exact lifecycle copy')
      await editor().waitFor({ state: 'visible' }); await click(button(editor(), /^(版本|Versions)$/u), 'open immutable source version history')
      const versionRow = editor().locator('.animation-version-panel > div').filter({ hasText: new RegExp('^r' + copy.revision + ' ·', 'u') })
      await click(button(versionRow, /^(恢复为新版本|Restore as new revision)$/u), 'restore old source as new revision')
      const versionRestored = await waitFor(async () => { const value = await document(copy.id); return value.revision === renamed.revision + 1 && value.content.title === duplicateTitle && value }, 'version restoration creates new current revision')
      assert((await versions(copy.id)).some(item => item.revision === renamed.revision && item.content.title === renamedTitle))
      await releaseEditor(copy.id); await filterCatalog(duplicateTitle)
      await menu(copy.id, /^(移入回收站|Move to trash)$/u); await confirmDialog(/^(移入回收站|Move to trash)$/u)
      const trashed = await waitFor(async () => (await catalog({ search: duplicateTitle, trash: true, limit: 100 })).items.find(item => item.id === copy.id), 'copy exists in actual trash')
      assert.equal(trashed.revision, versionRestored.revision + 1)
      await filterCatalog(duplicateTitle, true); await catalogCard(copy.id).waitFor({ state: 'visible' }); await t.capture('12-animation-trash-copy')
      await menu(copy.id, /^(从回收站恢复|Restore from trash)$/u)
      const restored = await waitFor(async () => (await catalog({ search: duplicateTitle, trash: false, limit: 100 })).items.find(item => item.id === copy.id), 'trash restoration returns exact identity')
      assert.equal(restored.revision, trashed.revision + 1)
      assert.deepEqual((await document(copy.id)).content, versionRestored.content, 'Trash restoration preserves current source instead of restoring a historical version.')
      await filterCatalog(duplicateTitle); await catalogCard(copy.id).waitFor({ state: 'visible' })
      await menu(copy.id, /^(移入回收站|Move to trash)$/u); await confirmDialog(/^(移入回收站|Move to trash)$/u)
      await filterCatalog(duplicateTitle, true); await catalogCard(copy.id).waitFor({ state: 'visible' })
      const purgeImpact = await impact(copy.id); assert.equal(purgeImpact.canPurge, true); assert.equal(purgeImpact.projectLinks.length, 0)
      assert(sourceBefore.content.assets.every(asset => purgeImpact.retainedContentIds.includes(asset.contentId)))
      await menu(copy.id, /^(永久删除|Permanently delete)$/u); await t.capture('13-animation-source-only-purge-impact')
      await confirmDialog(/^(永久删除动画|Permanently delete animation)$/u)
      assert(!(await catalog({ search: duplicateTitle, trash: true, limit: 100 })).items.some(item => item.id === copy.id))
      assert(!(await catalog({ search: duplicateTitle, trash: false, limit: 100 })).items.some(item => item.id === copy.id))
      assert.deepEqual(await document(animationId), sourceBefore)
      assert.deepEqual(await p.evaluate(id => window.videoTool.animation.renders(id), animationId), sourceRenders)
      const readableAfter = await probeOriginal(t, preview.mediaUrl); assert.equal(readableAfter.sha256, readableBefore.sha256); assert.equal(readableAfter.sizeBytes, readableBefore.sizeBytes)
      const audioOriginals = []
      for (const track of sourceBefore.content.audio) {
        const audio = await p.evaluate(async ({ animationId, expectedRevision, assetId }) => {
          const original = await window.videoTool.animation.readAudio({ animationId, expectedRevision, assetId })
          return { animationId: original.animationId, revision: original.revision, assetId: original.assetId, contentId: original.contentId, mimeType: original.mimeType, bytes: Array.from(original.bytes) }
        }, { animationId, expectedRevision: sourceBefore.revision, assetId: track.assetId })
        assert(audio.bytes.length > 0); const { bytes, ...metadata } = audio
        audioOriginals.push({ ...metadata, sizeBytes: bytes.length, sha256: hash(Buffer.from(bytes)) })
      }
      await filterCatalog('', false)
      Object.assign(facts.animationLifecycle, { renamedRevision: renamed.revision, versionRestoredRevision: versionRestored.revision, trashedRevision: trashed.revision, trashRestoredRevision: restored.revision, permanentlyDeletedFixtureCopy: true, retainedContentIds: purgeImpact.retainedContentIds, originalSourceUnchanged: true, originalRenderReadable: readableAfter, sharedAudioOriginals: audioOriginals })
      return { ...facts.animationLifecycle, businessMutationPath: 'actual exact-ID card menus and confirmation dialogs; permanent deletion only of this script-created isolated-profile duplicate' }
    })
    }
    await t.check('E11-native-chat-human-save-and-real-runtime-reread-followup', async () => {
      const { workspaceItemId, textMessageId: messageId } = t.report.chat
      const state = await t.s.snapshot(), matching = state.tasks.filter(item => item.value.title === '四媒体原生对话创作')
      assert.equal(matching.length, 1, 'Legacy followup must have one exact titled native Chat task.')
      assert.equal(matching[0].value.workspaceItemId, workspaceItemId)
      const originalMessage = await read(t, 'getChatTextMessage', { workspaceItemId, messageId }); assert(originalMessage)
      const messages = await read(t, 'listChatTextMessages', { workspaceItemId, limit: 100 })
      assert.equal(messages.items.find(item => item.text?.includes('人工') || item.text?.includes('human'))?.id, messageId, 'The loaded legacy scenario must select the exact intended message.')
      await assistant(); await showTree()
      await click(p.locator(`.creative-tree button[data-workspace-id="${workspaceItemId}"]`), 'open exact real native Chat task'); await stageReady()
      await click(button(p, /^(聊天媒体|Chat media)$/u), 'open native Chat media selector')
      await click(p.getByRole('option', { name: /^(文本|Text)$/u, exact: true }), 'choose native editable text host')
      const scope = p.locator('.chat-text-workspace'), field = scope.locator(`[data-message-id="${messageId}"] textarea`)
      await field.waitFor({ state: 'visible' })
      await p.keyboard.press('Escape')
      await p.getByRole('listbox').waitFor({ state: 'hidden' })
      const visibleText = await field.inputValue(), retainedDraft = visibleText !== originalMessage.text
      if (retainedDraft) assert(onlyChat && visibleText.startsWith(originalMessage.text + '\n\n人工修改 ') && visibleText.endsWith('：保留已确认的产品表达与原始媒体。'), 'Only retain this helper\'s exact unsaved human test draft; never replace an unrelated draft.')
      const humanText = retainedDraft ? visibleText : originalMessage.text + '\n\n人工修改 ' + token + '：保留已确认的产品表达与原始媒体。'
      await field.fill(humanText); await click(button(scope.locator('.chat-text-toolbar'), /^(保存修改|Save changes)$/u), 'save actual human Chat message')
      const humanMessage = await waitFor(async () => { const value = await read(t, 'getChatTextMessage', { workspaceItemId, messageId }); return value?.revision === originalMessage.revision + 1 && value.text === humanText && value }, 'human native Chat revision persisted')
      await t.capture('14-native-chat-human-version')
      const prior = new Set(contexts().contexts.map(item => item.key))
      t.legacy.configure({ workspaceItemId, textMessageId: messageId }); await assistant()
      const result = await sendAssistantUxScenario(t, 'CREATIVE_CASE2_AFTER_HUMAN ' + token + ' 基于人工保存版本继续完善原生Chat文案。', { timeout: 180000 })
      const observed = completedTrace(prior, 'human')
      assert.deepEqual(observed.trace.map(item => item.tool.replace(/^hoodmagic_/u, '')), ['project_context', 'chat_text_list', 'chat_text_write'])
      const current = await read(t, 'getChatTextMessage', { workspaceItemId, messageId })
      assert.equal(current.revision, humanMessage.revision + 1)
      assert.equal(current.text, humanText + '\n\nAgent 基于这次实际读取的人工版本补充：保留已确认的产品表达，后续镜头和旁白沿用当前文案。')
      const savedVersions = await read(t, 'listChatTextVersions', { workspaceItemId, messageId })
      for (const value of [originalMessage, humanMessage, current]) assert(savedVersions.some(item => item.revision === value.revision && item.text === value.text))
      await showTree(); await click(p.locator(`.creative-tree button[data-workspace-id="${workspaceItemId}"]`), 'reopen continued native Chat identity'); await stageReady()
      await scope.waitFor({ state: 'visible' })
      await waitFor(async () => await field.inputValue() === current.text, 'reopened native Chat renders the exact continued revision')
      assert.equal(await field.inputValue(), current.text)
      await t.capture('15-native-chat-agent-followup')
      facts.chat = { workspaceItemId, messageId, originalRevision: originalMessage.revision, humanRevision: humanMessage.revision, continuedRevision: current.revision, answerId: result.answer.id, humanTextSha256: hash(humanText), retainedPreviousUnsavedHumanDraft: retainedDraft, nativeToolTrace: observed, preservedVersions: [originalMessage.revision, humanMessage.revision, current.revision] }
      return { ...facts.chat, route: 'actual project sidebar -> native Chat task -> text media -> exact message textarea', businessMutationPath: 'actual Save changes and official runtime native tools' }
    })
    await assistant(); facts.status = 'Passed'
  } catch (error) {
    facts.status = 'Failed'; facts.error = String(error.stack ?? error)
    await t.capture('native-continuation-failure').catch(() => {})
    throw error
  } finally { facts.finishedAt = new Date().toISOString(); t.save() }
  return facts
}

module.exports = { run }
