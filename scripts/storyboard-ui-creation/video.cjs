'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** Actual UI submits the saved video cell through production IPC, SQL, scheduler,
 * exact provider compiler and managed result materialization. Only HTTP is synthetic. */
async function runVideoCases({ driver, config, report, wait, assert }) {
  const state = { cases: [], supplier: 'Synthetic ProviderChainTestTransport; real provider Unrun' }
  const check = assert
  const run = async (id, ux, action) => {
    try {
      const detail = await action()
      const row = { id, ux, status: 'Passed', reason: detail.reason || id, detail, evidenceClass: 'Actual App + production Main/SQLite + simulated HTTP' }
      state.cases.push(row); report.observations.push(row); return true
    } catch (error) {
      const capture = await driver.capture(id + '-failure').catch(() => undefined)
      const row = { id, ux, status: 'Failed', reason: String(error?.stack || error), capture }
      state.cases.push(row); report.observations.push(row)
      if (config.failFast) throw error
      return false
    }
  }
  const clickText = async (selector, expression) => {
    const index = await wait(() => driver.evaluate((selector, expression) => {
      const items = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled)
      const index = items.findIndex(e => new RegExp(expression, 'iu').test((e.getAttribute('aria-label') || e.textContent).trim()))
      return index < 0 ? null : { index }
    }, selector, expression), selector + ': ' + expression)
    await driver.click(selector, undefined, index.index)
  }
  const getCell = () => driver.evaluate(async target => (await window.videoTool.getStoryboardBook(target.bookId)).cells.find(cell => cell.cellId === target.cellId), state.target)
  const setup = await run('video-cell-main-setup', ['UX-13', 'UX-25', 'UX-39'], async () => {
    const seeded = await driver.evaluate(async () => {
      const api = window.videoTool, registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
        connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-storyboard-video' })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'doubao-seedance-2-5-260628' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
      const initial = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Current App video cell acceptance' })
      const bookId = initial.book.bookId
      const apply = async operation => {
        const doc = await api.getStoryboardBook(bookId)
        const cells = 'cellId' in operation ? doc.cells.filter(cell => cell.cellId === operation.cellId) : []
        return api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'storyboard-app-video-fixture', bookId,
          guard: { bookRevision: doc.book.revision, structureRevision: doc.book.structureRevision, defaultsRevision: doc.book.defaultsRevision,
            cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision })) }, operation })
      }
      await apply({ kind: 'insertColumn', column: { title: 'Video acceptance', kind: 'video', binding: { kind: 'record_only' }, options: [] } })
      let doc = await api.getStoryboardBook(bookId)
      const column = doc.columns.find(c => c.title === 'Video acceptance'), cell = doc.cells.find(c => c.columnId === column.columnId)
      await apply({ kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'Saved before native App editing', modelConfigId: model.id, mode: 'text_only',
        parameters: { resolution: '720p', aspectRatio: '16:9', durationSeconds: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false },
        contextSelections: [], mediaSelections: [] } })
      doc = await api.getStoryboardBook(bookId)
      return { modelConfigId: model.id, target: { bookId, rowId: cell.rowId, columnId: column.columnId, cellId: cell.cellId },
        originalValue: doc.cells.find(c => c.cellId === cell.cellId).value, originalValueRevision: doc.cells.find(c => c.cellId === cell.cellId).valueRevision }
    })
    Object.assign(state, seeded)
    await clickText('.nav-list button', '^(分镜本|Storyboards)$')
    const back = await driver.find('.storyboard-sheet button', ['返回分镜列表', 'Back to storyboards'])
    if (back) await driver.click('.storyboard-sheet button', ['返回分镜列表', 'Back to storyboards'])
    await clickText('.storyboard-book-open', 'Current App video cell acceptance')
    await driver.click('[data-grid-address="' + state.target.cellId + '"] .storyboard-media-cell')
    await wait(() => driver.evaluate(() => !!document.querySelector('.storyboard-cell-composer')), 'video cell composer')
    await driver.capture('video-cell-real-main-before-generation')
    return { reason: 'Created an isolated video cell via public fixture APIs, then opened it using actual App navigation and a native cell click.', target: state.target, modelConfigId: state.modelConfigId }
  })
  if (!setup) return state
  const generation = await run('video-cell-native-submit-candidate', ['UX-03', 'UX-08', 'UX-13', 'UX-25', 'UX-35', 'UX-39'], async () => {
    const prompt = 'Current source video instruction — synthetic only.'
    await driver.click('.storyboard-cell-composer textarea[aria-label="单元格生成提示词"],.storyboard-cell-composer textarea[aria-label="Cell generation prompt"]')
    await driver.key('A', ['control']); await driver.paste(prompt)
    await clickText('.storyboard-cell-composer button.primary-button', '^(生成|Generate)$')
    const terminal = await wait(async () => {
      const runs = await driver.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), state.target)
      const run = runs.at(-1)
      if (!run) return null
      // Main first publishes materialization_pending after the provider result;
      // only a save error (or timeout) means candidate persistence failed.
      if (['failed', 'cancelled', 'submission_unknown'].includes(run.state) ||
          (run.state === 'materialization_pending' && run.errorCode)) throw Error('Video execution did not succeed: ' + JSON.stringify(run))
      return run.state === 'succeeded' && run.versionIds.length ? run : null
    }, 'actual video submission, poll and managed candidate', 90000)
    const versions = await driver.evaluate(target => window.videoTool.listStoryboardCellVersions(target), state.target)
    const version = versions.find(version => terminal.versionIds.includes(version.versionId))
    check(version?.mediaSource?.mediaKind === 'video' && version.mediaSource.availability === 'available', 'Real Main must publish an available managed video candidate')
    check(version.mediaSource.previewUrl?.startsWith('hoodmagic-media:'), 'Candidate must have a controlled preview URL')
    const current = await getCell()
    check.deepEqual(current.value, state.originalValue, 'Even an empty unchanged target must retain its body before explicit adoption')
    check.equal(current.valueRevision, state.originalValueRevision)
    check.equal(current.draft.prompt, prompt, 'Save barrier must acknowledge native prompt before generation')
    state.run = terminal; state.version = version; state.prompt = prompt
    await wait(() => driver.evaluate(id => !!document.querySelector('[data-version-id="' + id + '"] video'), version.versionId), 'candidate visible in actual App')
    const facts = await wait(() => driver.evaluate(id => {
      const video = document.querySelector('[data-version-id="' + id + '"] video')
      if (video?.error) throw Error('Candidate playback decode error ' + video.error.code)
      return video?.readyState >= 1 ? { width: video.videoWidth, height: video.videoHeight, duration: video.duration, currentSrc: video.currentSrc } : null
    }, version.versionId), 'actual managed candidate video metadata', 30000)
    check.equal(facts.width, 540); check.equal(facts.height, 960); check(Math.abs(facts.duration - 5) < 0.2)
    await driver.capture('video-cell-real-managed-candidate')
    const requests = fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
    report.readbacks.push({ id: 'video-native-generation', terminal, version, cell: current, facts, requests })
    return { reason: 'Native prompt edit and Generate click crossed production IPC/save barrier, strict model compiler, simulated submit/poll, managed materialization and real Chromium video decoding; no auto adoption.', target: state.target, runId: terminal.runId, versionId: version.versionId, facts }
  })
  if (!generation) return state
  await run('video-cell-explicit-adoption-cold-ready', ['UX-08', 'UX-13', 'UX-25', 'UX-35'], async () => {
    await clickText('[data-version-id="' + state.version.versionId + '"] button', '^(采用此版本|Adopt version)$')
    const saved = await wait(async () => {
      const cell = await getCell()
      return cell.value.kind === 'media' && cell.value.slots.some(slot => slot.selectedVersionId === state.version.versionId) ? cell : null
    }, 'explicit adoption acknowledged in real SQLite')
    check.equal(saved.cellId, state.target.cellId); check.equal(saved.draft.prompt, state.prompt)
    check.equal(saved.valueRevision, state.originalValueRevision + 1)
    await driver.click('.storyboard-cell-composer button', ['关闭单元格编辑器', 'Close cell editor'])
    await driver.click('[data-grid-address="' + state.target.cellId + '"] .storyboard-media-cell')
    await wait(() => driver.evaluate(() => !!document.querySelector('.storyboard-media-preview video')), 'adopted media persists after panel reopen')
    await driver.capture('video-cell-explicit-adoption-persisted')
    report.readbacks.push({ id: 'video-explicit-adoption', cell: saved })
    state.expectedBook = await driver.evaluate(id => window.videoTool.getStoryboardBook(id), state.target.bookId)
    return { reason: 'Only the explicit adoption click changed the stable target media slot; a subsequent real panel reopen retained the adopted original and separate prompt.', cellId: saved.cellId, valueRevision: saved.valueRevision }
  })
  return state
}
module.exports = { runVideoCases }
