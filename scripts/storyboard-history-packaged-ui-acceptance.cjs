'use strict'

// Isolated packaged-App history audit. No provider is configured and no generation
// API is called. Only the OS file chooser return is replaced for a local PNG import.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
async function bounded(operation, label, milliseconds = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), milliseconds) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, milliseconds = 25000) {
  const deadline = Date.now() + milliseconds
  while (Date.now() < deadline) {
    const value = await bounded(Promise.resolve().then(read), label, Math.min(8000, Math.max(1, deadline - Date.now())))
    if (value) return value
    await delay(100)
  }
  throw Error('Timeout: ' + label)
}

async function runStoryboardHistoryPackagedUiAcceptance(electron, options = {}) {
  assert.equal(options.packaged, true, 'Pass --packaged to verify the real Windows package.')
  const root = path.resolve(__dirname, '..'), appRoot = path.join(root, 'apps/video-tool')
  const executable = path.join(appRoot, 'release/win-unpacked/HoodMagic.exe')
  const asar = path.join(appRoot, 'release/win-unpacked/resources/app.asar')
  const packageIdentity = { executable, executableSha256: sha256(executable), asar, asarSha256: sha256(asar) }
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256.toLowerCase(), 'App package changed before launch')
  const relevantFiles = [
    'apps/video-tool/src/renderer/src/features/storyboard/StoryboardCellComposer.tsx',
    'apps/video-tool/src/renderer/src/features/storyboard/storyboardHistoryProjection.ts',
    'apps/video-tool/src/renderer/src/features/storyboard/storyboardVersionAdoption.ts',
    'apps/video-tool/src/renderer/src/features/storyboard/storyboard.css',
    'apps/video-tool/src/renderer/src/features/storyboard/StoryboardSheet.tsx',
    'apps/video-tool/src/renderer/src/components/workflow/GenerationVersionCard.tsx',
    'apps/video-tool/src/renderer/src/components/workflow/generation-version-card.css',
    'apps/video-tool/src/renderer/src/components/generation/VersionAdoptionButton.tsx',
    'apps/video-tool/src/main/workbench/storyboard/SqliteStoryboardDocuments.ts',
    'apps/video-tool/src/main/workbench/storyboard/StoryboardMediaService.ts',
  ]
  const sourceIdentity = () => Object.fromEntries(relevantFiles.map(file => [file, sha256(path.join(root, file))]))
  const temporaryParent = path.join(root, 'tmp/storyboard-history-packaged-ui')
  fs.mkdirSync(temporaryParent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryParent, 'run-')), profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/ui-refinement-2026-10-23/agent-b', 'packaged-history-' + path.basename(temporary))
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'report.json'), transportLog = path.join(output, 'transport.ndjson')
  const fixture = path.join(temporary, 'no-provider-routes.json')
  fs.writeFileSync(fixture, JSON.stringify({ captureNativeRequests: true, logPath: transportLog, routes: [] }))
  const environment = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
  delete environment.ELECTRON_RUN_AS_NODE; delete environment.ELECTRON_RENDERER_URL
  const launchOptions = { executablePath: executable, cwd: root, env: environment,
    args: ['--user-data-dir=' + profile, '--provider-chain-test', '--use-angle=d3d11-warp'] }
  const req = createRequire(path.join(appRoot, 'package.json'))
  const imageFiles = []
  for (const [name, background] of [['teal-original.png', '#187b72'], ['amber-original.png', '#d89436']]) {
    const file = path.join(temporary, name)
    await req('sharp')({ create: { width: 320, height: 180, channels: 3, background } }).png().toFile(file)
    imageFiles.push(file)
  }
  const shortText = '短文结果：蓝色纸船 318。'
  const longText = Array.from({ length: 65 }, (_, index) => '完整正文第 ' + String(index + 1).padStart(2, '0') + ' 行：独立滚动，采用按钮始终可达。').join('\n') + '\n完整正文终点 927。'
  const report = { status: 'Running', startedAt: new Date().toISOString(), packageIdentity, profile, temporary, output,
    evidenceClass: 'Packaged Windows App + native mouse/keyboard + public production Main/preload/SQLite APIs',
    preparationBoundary: 'Formal API creates cell values/history and imports local PNGs; native file chooser return only is replaced. Native mouse opens book/cell/history, previews and adopts.',
    sourceBefore: sourceIdentity(), checks: [], actions: [], captures: [], realSupplierCalls: 0, generationRequests: 0, requests: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const requests = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
  let app, page, pid, identity, beforeCold
  const evaluate = (fn, arg) => bounded(page.evaluate(fn, arg), 'public App API')
  const book = () => evaluate(id => window.videoTool.getStoryboardBook(id), identity.bookId)
  const versions = target => evaluate(address => window.videoTool.listStoryboardCellVersions(address), target)
  const cell = (document, target) => document.cells.find(value => value.cellId === target.cellId)
  const panel = () => page.locator('.storyboard-cell-composer')
  const card = id => panel().locator('[data-version-id=' + JSON.stringify(id) + ']')
  const capture = async label => { const file = path.join(output, label + '.png'); await bounded(page.screenshot({ path: file }), 'screenshot'); report.captures.push(file); save() }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible', timeout: 15000 }); await locator.scrollIntoViewIfNeeded()
    const point = await locator.evaluate(element => { const bounds = element.getBoundingClientRect(), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: Boolean(element.disabled) } })
    assert.equal(point.clear, true, 'Covered native click: ' + label); assert.equal(point.inert, false); assert.equal(point.disabled, false)
    await page.mouse.click(point.x, point.y); report.actions.push({ via: 'native-mouse', label, at: new Date().toISOString() }); save()
  }
  const check = async (id, operation) => {
    const record = { id, status: 'Running' }; report.checks.push(record); report.phase = id; save()
    try { Object.assign(record, await bounded(Promise.resolve().then(operation), id, 90000)); record.status = 'Passed' }
    catch (error) { record.status = 'Failed'; record.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); throw error }
    finally { save() }
  }
  const close = async () => {
    if (!app) return
    const closing = app; app = undefined
    try { await bounded(closing.close(), 'owned App close', 15000) }
    catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } }
  }
  const launch = async () => {
    assert.equal(sha256(asar), packageIdentity.asarSha256, 'Package changed between launches')
    app = await bounded(electron.launch(launchOptions), 'packaged App launch', 60000); pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production renderer', 60000)
    page.setDefaultTimeout(15000)
    await page.locator('.nav-list').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(window => !window.isDestroyed()); window?.setSize(1480, 1000); window?.webContents.setZoomFactor(1)
      return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() }
    })
    assert.equal(runtime.packaged, true); assert.equal(path.resolve(runtime.profile).toLowerCase(), profile.toLowerCase())
    assert.equal(path.resolve(runtime.executable).toLowerCase(), executable.toLowerCase()); assert.equal(path.resolve(runtime.appPath).toLowerCase(), asar.toLowerCase())
    report.runtime = runtime; report.launches = (report.launches || 0) + 1; save()
  }
  const openBook = async () => {
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    if (!await page.locator('.storyboard-table-main:visible,.storyboard-workspace:visible').count())
      await click(page.locator('.nav-list').getByRole('button', { name: /^(分镜本|Storyboards)$/u }), 'open Storyboards navigation')
    if (await page.locator('.storyboard-table-main:visible').count())
      await click(page.getByRole('button', { name: /^(返回分镜列表|Back to storyboards)$/u }), 'return to storyboard catalog')
    await click(page.locator('.storyboard-book-open').filter({ hasText: identity.title }), 'open prepared history book')
    await page.locator('.storyboard-table-main').waitFor()
  }
  const openHistory = async target => {
    if (await panel().count()) await click(panel().getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close previous cell')
    const grid = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
    const image = grid.locator('button[aria-label^="打开生成提示词："],button[aria-label^="Open generation prompt for "]')
    await click(await image.count() ? image.first() : grid, 'open exact cell ' + target.cellId)
    await panel().waitFor(); await click(panel().getByRole('button', { name: /^(历史|History)$/u }), 'open cell content History')
    await panel().locator('.storyboard-version-history').waitFor()
  }
  const readback = async () => ({ book: await book(), text: await versions(identity.text), image: await versions(identity.image), empty: await versions(identity.empty) })
  try {
    save(); await launch()
    await check('formal-history-fixtures-with-zero-generation', async () => {
      identity = await evaluate(async ({ shortText, longText }) => {
        const api = window.videoTool, title = '历史原件与自适应验收 1023'
        let document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
        const bookId = document.book.bookId, rowId = document.rows[0].rowId
        const textColumn = document.columns.find(column => column.kind === 'text' && column.binding.kind === 'prompt' && column.binding.role === 'visual')
        const imageColumn = document.columns.find(column => column.kind === 'image')
        const emptyColumn = document.columns.find(column => column.kind === 'text' && column.columnId !== textColumn.columnId)
        if (!textColumn || !imageColumn || !emptyColumn) throw Error('Expected independent text/image/empty columns')
        const address = column => { const cell = document.cells.find(cell => cell.rowId === rowId && cell.columnId === column.columnId); return { bookId, rowId, columnId: column.columnId, cellId: cell.cellId } }
        const text = address(textColumn), image = address(imageColumn), empty = address(emptyColumn)
        const set = async (target, value) => {
          const latest = document.cells.find(cell => cell.cellId === target.cellId)
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'history-packaged-fixture', bookId,
            guard: { cells: [{ cellId: target.cellId, expectedValueRevision: latest.valueRevision }] }, operation: { kind: 'setCellValue', cellId: target.cellId, value } })
          document = await api.getStoryboardBook(bookId)
        }
        await set(text, { kind: 'text', text: shortText }); await set(text, { kind: 'text', text: longText })
        await set(empty, { kind: 'text', text: ' \n\t ' }); await set(empty, { kind: 'empty' })
        const textVersions = await api.listStoryboardCellVersions(text)
        const visible = [textColumn, imageColumn, emptyColumn]
        await api.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main', preferences: {
          columns: [...visible.map(column => ({ columnId: column.columnId, width: column.kind === 'image' ? 270 : 350, hidden: false })),
            ...document.columns.filter(column => !visible.some(item => item.columnId === column.columnId)).map(column => ({ columnId: column.columnId, width: 180, hidden: true }))],
          rowHeight: 'media', rowHeights: {}, search: '', sort: 'manual' } })
        return { bookId, title, text, image, empty, shortVersionId: textVersions.find(version => version.value?.text === shortText).versionId,
          longVersionId: textVersions.find(version => version.value?.text === longText).versionId }
      }, { shortText, longText })
      for (const [index, file] of imageFiles.entries()) {
        await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, file)
        await evaluate(async ({ target, replacing }) => {
          const document = await window.videoTool.getStoryboardBook(target.bookId), cell = document.cells.find(cell => cell.cellId === target.cellId)
          await window.videoTool.importStoryboardCellMedia({ commandId: crypto.randomUUID(), target, expectedValueRevision: cell.valueRevision, role: 'reference_image',
            ...(replacing ? { slotId: cell.value.slots[0].slotId } : {}) })
        }, { target: identity.image, replacing: index > 0 })
      }
      const originals = (await versions(identity.image)).filter(version => version.mediaSource)
      identity.tealVersionId = originals.find(version => version.mediaSource.name === 'teal-original.png').versionId
      identity.amberVersionId = originals.find(version => version.mediaSource.name === 'amber-original.png').versionId
      report.identity = identity; report.prepared = await readback()
      assert.equal(report.prepared.image.filter(version => version.value).length, 2)
      assert.equal(report.prepared.image.filter(version => version.mediaSource).length, 2)
      assert.equal(requests().length, 0)
      return { identity, rawHistoryCounts: { text: report.prepared.text.length, image: report.prepared.image.length, empty: report.prepared.empty.length }, generationRequests: 0 }
    })
    await check('native-text-cards-adaptive-and-scrollable', async () => {
      await openBook(); await openHistory(identity.text)
      await card(identity.shortVersionId).waitFor(); await card(identity.longVersionId).waitFor()
      const geometry = await panel().evaluate((element, ids) => {
        const short = element.querySelector('[data-version-id="' + ids.shortVersionId + '"]'), long = element.querySelector('[data-version-id="' + ids.longVersionId + '"]')
        const small = short.querySelector('.storyboard-version-text'), large = long.querySelector('.storyboard-version-text')
        return { cards: element.querySelectorAll('[data-version-id]').length, shortCardHeight: short.getBoundingClientRect().height,
          shortTextHeight: small.clientHeight, longCardHeight: long.getBoundingClientRect().height, longTextHeight: large.clientHeight,
          longScrollHeight: large.scrollHeight, longText: large.textContent, longFooterTop: long.querySelector('footer').getBoundingClientRect().top }
      }, identity)
      assert.equal(geometry.cards, 2); assert(geometry.shortCardHeight < 100 && geometry.shortTextHeight < 45)
      assert(geometry.longCardHeight < 180 && geometry.longTextHeight <= 121 && geometry.longScrollHeight > geometry.longTextHeight)
      assert.equal(geometry.longText, longText)
      const longRegion = card(identity.longVersionId).locator('.storyboard-version-text')
      await click(longRegion, 'focus complete long text scroll region'); await page.keyboard.press('End')
      const scroll = await waitFor(async () => longRegion.evaluate(element => element.scrollTop >= element.scrollHeight - element.clientHeight - 1 ? {
        top: element.scrollTop, height: element.clientHeight, total: element.scrollHeight,
        footerTop: element.closest('[data-version-id]').querySelector('footer').getBoundingClientRect().top,
      } : undefined), 'native keyboard reaches full text ending')
      assert(Math.abs(scroll.footerTop - geometry.longFooterTop) < 1)
      report.textGeometry = { ...geometry, longText: undefined, longSha256: crypto.createHash('sha256').update(longText).digest('hex'), scroll }
      await capture('01-text-short-long-adaptive-native-scroll')
      await click(card(identity.shortVersionId).getByRole('button', { name: /^(采用|Adopt)$/u }), 'adopt exact short text version')
      await waitFor(async () => cell(await book(), identity.text).value.text === shortText, 'adopted body persisted in original text cell')
      await capture('02-text-version-native-adoption')
      return { geometry: report.textGeometry, adoptedVersionId: identity.shortVersionId, actualBody: cell(await book(), identity.text).value.text }
    })
    await check('native-image-history-hides-reference-records', async () => {
      await openHistory(identity.image); await card(identity.tealVersionId).waitFor(); await card(identity.amberVersionId).waitFor()
      const visible = await panel().locator('[data-version-id]').evaluateAll(elements => elements.map(element => element.dataset.versionId))
      assert.deepEqual([...visible].sort(), [identity.tealVersionId, identity.amberVersionId].sort())
      assert.equal(await panel().locator('.storyboard-version-summary').count(), 0)
      for (const aggregate of (await versions(identity.image)).filter(version => version.value)) assert.equal(await card(aggregate.versionId).count(), 0)
      await click(card(identity.tealVersionId).getByRole('button', { name: /^(预览 |Preview )/u }), 'preview actual original image')
      await page.locator('.storyboard-history-preview img').waitFor()
      assert.equal(await page.locator('.storyboard-history-preview img').evaluate(image => image.complete && image.naturalWidth === 320 && image.naturalHeight === 180), true)
      await capture('03-image-original-preview'); await click(page.getByRole('button', { name: /^(关闭预览|Close preview)$/u }), 'close actual image preview')
      await click(card(identity.tealVersionId).getByRole('button', { name: /^(采用|Adopt)$/u }), 'adopt exact older image original')
      await waitFor(async () => cell(await book(), identity.image).value.slots[0].selectedVersionId === identity.tealVersionId, 'image slot adopted original version')
      await waitFor(async () => await card(identity.tealVersionId).getByRole('button', { name: /^(已采用|Adopted)$/u }).count(), 'adopted image feedback')
      assert.equal(await panel().locator('[data-version-id]').count(), 2)
      await capture('04-image-history-two-originals-no-reference-card')
      return { visibleOriginalVersionIds: visible, selectedVersionId: cell(await book(), identity.image).value.slots[0].selectedVersionId,
        rawHistoryCountAfterAdoption: (await versions(identity.image)).length }
    })
    await check('native-empty-history-is-one-line', async () => {
      await openHistory(identity.empty); await panel().locator('.storyboard-version-empty').waitFor()
      assert.equal(await panel().locator('.storyboard-version,.storyboard-version-grid').count(), 0)
      const geometry = await panel().evaluate(element => ({ height: element.getBoundingClientRect().height,
        text: element.querySelector('.storyboard-version-empty').textContent, emptyHeight: element.querySelector('.storyboard-version-empty').getBoundingClientRect().height }))
      assert(geometry.height < 120 && geometry.emptyHeight <= 40)
      assert((await versions(identity.empty)).length >= 2, 'Hidden empty records remain in real history')
      await capture('05-empty-history-compact-no-card')
      return { geometry, immutableEmptyHistoryCount: (await versions(identity.empty)).length }
    })
    await check('actual-close-restart-preserves-body-history-and-originals', async () => {
      beforeCold = await readback(); report.beforeCold = beforeCold
      await close(); await launch(); await openBook()
      const after = await readback(); assert.deepEqual(after, beforeCold)
      await openHistory(identity.image); await card(identity.tealVersionId).waitFor()
      assert.equal(await panel().locator('[data-version-id]').count(), 2)
      assert.equal(await card(identity.tealVersionId).getByRole('button', { name: /^(已采用|Adopted)$/u }).count(), 1)
      await capture('06-cold-reopen-image-history-and-adoption')
      await openHistory(identity.text); await card(identity.shortVersionId).waitFor(); await card(identity.longVersionId).waitFor()
      assert.equal(cell(after.book, identity.text).value.text, shortText)
      assert.equal(await card(identity.longVersionId).locator('.storyboard-version-text').textContent(), longText)
      await capture('07-cold-reopen-text-history-complete')
      assert.equal(requests().length, 0)
      return { fullBookAndHistoryEqual: true, selectedText: shortText, selectedImageVersionId: identity.tealVersionId,
        launches: report.launches, generationRequestsAfterRestart: 0 }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); const text = await bounded(page.locator('body').innerText(), 'failure DOM', 5000).catch(() => 'Unavailable'); fs.writeFileSync(path.join(output, 'failure-dom.txt'), text) }
  } finally {
    await close(); report.sourceAfter = sourceIdentity(); report.packageAfterSha256 = sha256(asar)
    report.relevantSourceUnchanged = JSON.stringify(report.sourceBefore) === JSON.stringify(report.sourceAfter)
    report.packageUnchanged = packageIdentity.asarSha256 === report.packageAfterSha256
    report.requests = requests(); report.generationRequests = report.requests.filter(row => row.method === 'POST').length
    if (!report.relevantSourceUnchanged || !report.packageUnchanged || report.requests.length) {
      report.status = 'Failed'; report.integrityError = 'Relevant source/package changed or unexpected provider traffic was attempted.'
    }
    report.finishedAt = new Date().toISOString(); save()
  }
  return { status: report.status, report: reportFile, output, packageIdentity, checks: report.checks.map(({ id, status }) => ({ id, status })),
    realSupplierCalls: 0, generationRequests: report.generationRequests, relevantSourceUnchanged: report.relevantSourceUnchanged,
    packageUnchanged: report.packageUnchanged, error: report.error || report.integrityError }
}

module.exports = { runStoryboardHistoryPackagedUiAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runStoryboardHistoryPackagedUiAcceptance(require(playwrightPath)._electron, { packaged: process.argv.includes('--packaged'),
    expectedAsarSha256: process.argv.find(value => value.startsWith('--expected-asar='))?.slice('--expected-asar='.length),
  }).then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 },
    error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
