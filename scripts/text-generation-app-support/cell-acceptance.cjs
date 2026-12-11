'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { prepareSession, stageCanvas } = require('./session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(read, label, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) { const value = await read(); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}

/** All currently generatable default cell categories; fixtures are freshly encoded for each run. */
async function runCellAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('cells', { media: true, audioModes: true })
  const report = { status: 'Unrun', evidenceClass: 'Actual Electron App + production Main/preload/SQLite; synthetic suppliers',
    output: session.output, profile: session.profile, build: session.build, syntheticMedia: session.syntheticMedia,
    startedAt: new Date().toISOString(), realSuppliers: 'Unrun', cases: [], captures: [], limitations: [
      'The current motion column offers text generation only. Motion video is not an available cell-generation UI mode and is not introduced by this acceptance.',
      'Audio acceptance verifies its direct cell tile and available managed source; playback controls are outside this reliability acceptance.',
      'The current App exposes visual, camera-motion and sound text categories. Other historical prompt-role columns are compatibility read-only and are not added as new features by this acceptance.'
    ] }
  let app, page
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const readRequests = () => {
    const file = path.join(session.output, 'transport.ndjson')
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
  }
  try {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(p => p.url().includes('/renderer/index.html')), 'production App window')
    if (options.onSession) options.onSession({ app, page, session, report })
    await page.getByRole('button', { name: '工作台', exact: true }).waitFor()
    const canvas = await stageCanvas(page)
    const story = await page.evaluate(async ({ textModelId, videoBase64 }) => {
      const api = window.videoTool
      const { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const imageInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible',
        connectionKind: 'official', url: 'https://api.openai.com/v1', apiKey: 'test-provider-chain-synthetic-text-repair', displayName: 'Isolated result image fixture' })
      const image = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: imageInstallation.id, upstreamModel: 'gpt-image-2' })
      const audioInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official',
        connectionScope: 'minimax.speech', url: 'https://api.minimax.cn/v1', apiKey: 'test-provider-chain-synthetic-text-repair', displayName: 'Isolated result audio fixture' })
      const audio = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: audioInstallation.id, upstreamModel: 'speech-2.8-hd' })
      const musicInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official',
        connectionScope: 'minimax.music', url: 'https://api.minimax.cn', apiKey: 'test-provider-chain-synthetic-text-repair', displayName: 'Isolated result music fixture' })
      const music = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: musicInstallation.id, upstreamModel: 'music-3.0' })
      const soundInstallation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'kling', connectionKind: 'official',
        url: 'https://api-beijing.klingai.com', apiKey: 'test-provider-chain-synthetic-text-repair', displayName: 'Isolated result sound fixture' })
      const textSound = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: soundInstallation.id, upstreamModel: 'kling-text-to-audio' })
      const videoSound = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: soundInstallation.id, upstreamModel: 'kling-video-to-audio' })
      // The local transport replaces storage I/O only. Main still reads and
      // validates the isolated profile's explicit public-upload configuration.
      const settings = await api.getSettings()
      await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
        accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret',
        region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true,
        autoCreateSeedanceAsset: false, autoPollAssetActive: false })
      const storage = (await api.getSettings()).objectStorage
      if (!storage.enabled || new URL(storage.publicDomain).hostname !== 'storage.provider-chain.invalid') throw Error('Synthetic upload configuration is unavailable')
      const bytes = Uint8Array.from(atob(videoBase64), character => character.charCodeAt(0))
      let imported = await api.importWorkbenchFiles({ operationId: crypto.randomUUID(), target: { scope: { kind: 'local' }, folderId: null } },
        [new File([bytes], 'Non-sensitive blue color.mp4', { type: 'video/mp4' })])
      if (!imported) throw Error('No synthetic video import receipt')
      for (let attempt = 0; attempt < 100 && imported.state === 'running'; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50))
        imported = (await api.listWorkbenchImports()).find(batch => batch.id === imported.id)
        if (!imported) throw Error('Synthetic video import receipt disappeared')
      }
      const importItem = imported.items.find(item => item.state === 'succeeded')
      if (!importItem?.entryId || !importItem.placementId) throw Error('Synthetic video original was not imported')
      const library = await api.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'video' })
      const original = library.items.find(item => item.entry.id === importItem.entryId && item.placement.id === importItem.placementId)
      if (!original || original.entry.contentKind !== 'video') throw Error('Exact synthetic video library original is missing')
      let document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'All direct cell result kinds' })
      const bookId = document.book.bookId
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'text-repair-cells', bookId,
        guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertRows', count: 3 } })
      document = await api.getStoryboardBook(bookId)
      const cases = []
      for (const column of document.columns.filter(column => ['text', 'motion', 'image', 'audio'].includes(column.kind))) {
        const cell = document.cells.find(cell => cell.columnId === column.columnId && cell.rowId === document.rows[0].rowId)
        const kind = column.kind === 'motion' ? 'text' : column.kind
        const draft = { prompt: 'CASE:success', modelConfigId: kind === 'text' ? textModelId : kind === 'image' ? image.id : audio.id,
          parameters: kind === 'text' ? { maxTokens: 32 } : kind === 'image' ? { aspectRatio: '1:1', resolution: '2k', quality: 'high', outputFormat: 'png', count: 1 } : { speed: 1.2, pitch: 0 },
          contextSelections: [], mediaSelections: [], ...(kind === 'audio' ? { mode: 'speech' } : {}) }
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'text-repair-cells', bookId,
          guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft } })
        cases.push({ title: column.title, kind: column.kind, ...(kind === 'audio' ? { mode: 'speech' } : {}), role: column.binding.role, target: { bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId } })
      }
      const audioColumn = document.columns.find(column => column.kind === 'audio')
      for (const [index, mode] of ['music', 'text_to_sound', 'video_to_sound'].entries()) {
        const cell = document.cells.find(cell => cell.columnId === audioColumn.columnId && cell.rowId === document.rows[index + 1].rowId)
        const model = mode === 'music' ? music : mode === 'text_to_sound' ? textSound : videoSound
        const target = { bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'text-repair-cells', bookId,
          guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId,
            draft: { prompt: 'Synthetic ' + mode + ' sound for a blue color video.', mode, modelConfigId: model.id,
              parameters: mode === 'music' ? { format: 'mp3', instrumental: true, musicInputMode: 'description' } : mode === 'text_to_sound' ? { duration: 5 } : { asmrMode: false },
              contextSelections: [], mediaSelections: [], ...(mode === 'music' ? { audioContent: { lyrics: '', instrumental: true, musicInputMode: 'description' } } : {}) } } })
        if (mode === 'video_to_sound') {
          const current = (await api.getStoryboardBook(bookId)).cells.find(item => item.cellId === cell.cellId)
          await api.attachStoryboardDraftLibrarySelection({ commandId: crypto.randomUUID(), target, expectedDraftRevision: current.draftRevision,
            entryId: original.entry.id, placementId: original.placement.id, expectedEntryRevision: original.entry.revision, expectedPlacementRevision: original.placement.revision })
        }
        cases.push({ title: audioColumn.title + ' ' + mode, kind: 'audio', mode, model: model.upstreamModel, role: audioColumn.binding.role, target })
      }
      return { bookId, title: document.book.title, cases, columns: document.columns.map(column => ({ columnId: column.columnId })),
        sourceVideo: { entryId: original.entry.id, placementId: original.placement.id, fileName: original.entry.title } }
    }, { textModelId: canvas.modelId, videoBase64: session.syntheticInputs.videoBase64 })
    report.bookId = story.bookId
    report.sourceVideo = { ...story.sourceVideo, sha256: session.syntheticMedia.videoSha256 }
    await page.reload()
    await page.getByRole('button', { name: '分镜本', exact: true }).click()
    for (const [index, item] of story.cases.entries()) {
      const started = Date.now(), before = readRequests().filter(request => request.method === 'POST').length
      await page.evaluate(async ({ bookId, columns, columnId }) => window.videoTool.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main',
        preferences: { columns: columns.map(column => ({ columnId: column.columnId, width: 480, hidden: column.columnId !== columnId })), rowHeight: 'media', search: '', sort: 'manual' } }),
      { bookId: story.bookId, columns: story.columns, columnId: item.target.columnId })
      // Preferences are fixture setup over IPC. Reload the Renderer so its
      // existing host-local preferences cache reads this staged configuration.
      await page.reload()
      await page.getByRole('button', { name: '分镜本', exact: true }).click()
      await page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: story.title, exact: true }) }).click()
      const cell = page.locator('[data-grid-address=' + JSON.stringify(item.target.cellId) + ']')
      await cell.click()
      const composer = page.locator('.storyboard-cell-composer')
      if (item.mode) assert.equal(await composer.locator('.audio-mode-control .select-menu-button').getAttribute('data-value'), item.mode, 'The actual shared audio control exposes this exact mode')
      await composer.locator('button.media-composer__send').click()
      const result = await waitFor(async () => {
        const generations = await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), item.target)
        const generation = generations[0]
        if (generation && ['failed', 'cancelled', 'submission_unknown'].includes(generation.state)) throw Error(JSON.stringify({ kind: item.kind, state: generation.state, code: generation.errorCode }))
        if (generation?.state !== 'succeeded') return null
        const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.bookId)
        return { generation, cell: document.cells.find(cell => cell.cellId === item.target.cellId),
          versions: await page.evaluate(target => window.videoTool.listStoryboardCellVersions(target), item.target) }
      }, item.title + ' generated and saved')
      assert.equal(readRequests().filter(request => request.method === 'POST').length, before + 1, 'Exactly one user requested supplier submission')
      if (item.mode && item.mode !== 'speech') {
        const request = readRequests().filter(request => request.method === 'POST').at(-1)
        assert.equal(request.path, item.mode === 'music' ? '/v1/music_generation' : item.mode === 'text_to_sound' ? '/v1/audio/text-to-audio' : '/v1/audio/video-to-audio')
        if (item.mode === 'music') { assert.equal(request.nativeBody.model, 'music-3.0'); assert.equal(request.nativeBody.is_instrumental, true) }
        if (item.mode === 'text_to_sound') assert.equal(request.nativeBody.duration, 5)
        if (item.mode === 'video_to_sound') {
          assert.equal(new URL(request.nativeBody.video_url).hostname, 'storage.provider-chain.invalid')
          assert.ok(new URL(request.nativeBody.video_url).pathname.includes('/' + session.syntheticMedia.videoSha256 + '/'), 'Main upload URL retains the exact verified source hash')
          assert.equal(request.nativeBody.asmr_mode, false)
          assert.equal(result.cell.draft.references.length, 1, 'The exact draft-only original remains selected')
          assert.equal(result.cell.draft.references[0].source.entryId, story.sourceVideo.entryId)
          const uploads = readRequests().filter(request => request.method === 'PUT' && request.mimeType === 'video/mp4')
          assert.equal(uploads.length, 1, 'Exactly one local synthetic upload materializes the one video reference')
          assert.equal(uploads[0].host, 'storage.provider-chain.invalid'); assert.ok(uploads[0].size > 0)
        }
      }
      assert.equal(result.generation.execution?.localActive, false)
      assert.equal(await composer.locator('.storyboard-generation-status,.storyboard-version-history').count(), 0)
      if (item.kind === 'text' || item.kind === 'motion') {
        assert.equal(result.cell.value.text, 'Fixture result success')
        assert.equal(result.cell.value.kind, item.kind)
        await waitFor(() => cell.locator('textarea').inputValue().then(text => text.includes('Fixture result success')), 'direct text visible in ' + item.title)
      } else {
        assert.equal(result.cell.value.kind, 'media')
        assert.equal(result.cell.value.slots.length, 1)
        const selected = result.versions.find(version => version.versionId === result.cell.value.slots[0].selectedVersionId)
        assert.equal(selected?.mediaSource?.mediaKind, item.kind)
        assert.equal(selected?.mediaSource?.availability, 'available')
        if (item.kind === 'image') await waitFor(() => cell.locator('img').evaluateAll(images => images.some(image => image.complete && image.naturalWidth > 0)), 'direct image decoded')
        else await cell.locator('.composer-material__preview').waitFor()
      }
      await capture('cell-' + index + '-' + item.kind + '-' + (item.mode || item.role || 'reference'))
      await composer.getByRole('button', { name: '历史', exact: true }).click()
      await composer.locator('.storyboard-version-history').waitFor()
      assert.equal(await composer.getByRole('button', { name: '查询任务状态', exact: true }).count(), 0)
      const generatedVersion = result.versions.find(version => result.generation.versionIds.includes(version.versionId))
      assert.ok(generatedVersion, 'Generated version belongs to this exact cell')
      assert.equal(generatedVersion.cellId, item.target.cellId)
      await capture('history-' + index + '-' + item.kind + '-' + (item.mode || item.role || 'reference'))
      report.cases.push({ ...item, status: 'Passed', requestCount: 1, runId: result.generation.runId, versionCount: result.versions.length,
        slotCount: result.cell.value.slots?.length ?? 0, elapsedMs: Date.now() - started })
      save()
      await page.getByRole('button', { name: '返回分镜列表', exact: true }).click()
    }
    report.requests = readRequests()
    assert.ok(report.requests.every(request => request.matched === true))
    assert.equal(report.cases.length, 9)
    const beforeRestart = report.requests.length
    await app.close(); app = undefined
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(p => p.url().includes('/renderer/index.html')), 'restarted production App window')
    await page.getByRole('button', { name: '分镜本', exact: true }).waitFor()
    const persisted = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.bookId)
    for (const item of story.cases) {
      const cell = persisted.cells.find(cell => cell.cellId === item.target.cellId)
      if (item.kind === 'text' || item.kind === 'motion') assert.equal(cell.value.text, 'Fixture result success')
      else assert.equal(cell.value.slots.length, 1)
      const generations = await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), item.target)
      assert.equal(generations.length, 1)
      assert.equal(generations[0].state, 'succeeded')
    }
    assert.equal(readRequests().length, beforeRestart, 'Restart and history reads do not submit or poll the provider')
    report.restart = { status: 'Passed', persistentCells: story.cases.length, providerRequests: 0 }
    await capture('restart-preserved-results')
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error?.stack || error)
    if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
  } finally {
    if (app) await app.close().catch(error => { report.closeError = String(error) })
    await session.close(); report.finishedAt = new Date().toISOString(); save()
  }
  return report
}

module.exports = { runCellAcceptance }
