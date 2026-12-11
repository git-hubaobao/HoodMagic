'use strict'
// Explicitly invoked live acceptance. No automatic retries or alternative models.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..'), appRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(appRoot, 'package.json'))
const { configure, snapshot } = require('./text-generation-second-repair-live.cjs')
const { safeError, redactRequestIdentifiers } = require('./text-generation-live-acceptance.cjs')
const MODEL = 'gpt-6.1-sol', outputRoot = path.join(root, 'output/gpt61-multimodal-2026-10-21')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, label, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { const value = await read(); if (value) return value; await delay(120) }
  throw Error('Acceptance timeout: ' + label)
}
function save(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2)) }
async function createFixtures(directory) {
  fs.mkdirSync(directory, { recursive: true })
  const sharp = appRequire('sharp'), { PDFDocument } = appRequire('pdf-lib'), Excel = appRequire('exceljs'), yazl = appRequire('yazl')
  const image = async (name, code, shape) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="white"/>' + shape + '<text x="35" y="360" fill="black" font-family="Arial" font-size="46">' + code + '</text></svg>'
    const bytes = await sharp(Buffer.from(svg)).png().toBuffer(), file = path.join(directory, name)
    fs.writeFileSync(file, bytes); return { file, mimeType: 'image/png', sha256: digest(bytes), bytes: bytes.length, code }
  }
  const first = await image('first.png', 'IMG-K7Q9', '<polygon points="100,270 300,40 500,270" fill="#ed7c12"/>')
  const second = await image('second.png', 'IMG-V4R8', '<circle cx="310" cy="170" r="115" fill="#165bd7"/>')
  const scan = await image('scan.png', 'PDF-M9T2', '<rect x="180" y="55" width="240" height="220" fill="#179e46"/>')
  const md = path.join(directory, 'reference.md'); fs.writeFileSync(md, '# Acceptance record\nDocument code: MD-CEDAR-731.\nQuantity: 29.\n'.replace(/\\n/gu, '\n'))
  const zip = new yazl.ZipFile(), chunks = [], docx = path.join(directory, 'reference.docx')
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'), '[Content_Types].xml')
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'), '_rels/.rels')
  zip.addBuffer(Buffer.from('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Document code: DOCX-MAPLE-482. Quantity: 37.</w:t></w:r></w:p></w:body></w:document>'), 'word/document.xml')
  const encoded = new Promise((resolve, reject) => { zip.outputStream.on('data', value => chunks.push(value)); zip.outputStream.on('end', resolve); zip.outputStream.on('error', reject) })
  zip.end(); await encoded; fs.writeFileSync(docx, Buffer.concat(chunks))
  const pdf = await PDFDocument.create(), page = pdf.addPage([640, 420]), embedded = await pdf.embedPng(fs.readFileSync(scan.file))
  page.drawImage(embedded, { x: 0, y: 0, width: 640, height: 420 })
  const pdfFile = path.join(directory, 'scanned-reference.pdf'); fs.writeFileSync(pdfFile, await pdf.save())
  const workbook = new Excel.Workbook(), sheet = workbook.addWorksheet('Inventory')
  sheet.addRows([['Document code', 'Quantity'], ['XLSX-WILLOW-596', 43]])
  const xlsx = path.join(directory, 'reference.xlsx'); await workbook.xlsx.writeFile(xlsx)
  const describe = (file, mimeType) => ({ file, mimeType, sha256: digest(fs.readFileSync(file)), bytes: fs.statSync(file).size })
  return { first, second, md: describe(md, 'text/markdown'), docx: describe(docx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), pdf: describe(pdfFile, 'application/pdf'), xlsx: describe(xlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') }
}
function matrix(f) {
  return [
    { input: 'text', files: [], prompt: '请只输出：TEXT-BIRCH-265。', expected: ['TEXT-BIRCH-265'] },
    { input: 'single-image', files: [f.first], prompt: '请读取图片底部的完整英文代码，并说明上方图形的颜色和形状。只用一句话。', expected: ['IMG-K7Q9'], patterns: ['橙|orange', '三角|triangle'] },
    { input: 'multi-image', files: [f.first, f.second], prompt: '按照输入图片顺序，依次列出每张图底部的完整英文代码和图形颜色、形状。', expected: ['IMG-K7Q9', 'IMG-V4R8'], ordered: true },
    { input: 'markdown', files: [f.md], prompt: '读取文档，返回完整的 Document code 和 Quantity 数值。', expected: ['MD-CEDAR-731', '29'] },
    { input: 'word', files: [f.docx], prompt: '读取文档，返回完整的 Document code 和 Quantity 数值。', expected: ['DOCX-MAPLE-482', '37'] },
    { input: 'pdf', files: [f.pdf], prompt: '请读取PDF页面图片底部的完整英文代码，并说明上方图形的颜色和形状。', expected: ['PDF-M9T2'], patterns: ['绿|green', '方|矩形|square|rectangle'] },
    { input: 'excel', files: [f.xlsx], prompt: '读取工作簿，返回 Inventory 工作表中完整的 Document code 和对应 Quantity 数值。', expected: ['XLSX-WILLOW-596', '43'] },
    { input: 'image-document', files: [f.second, f.md], prompt: '分别读取图片底部的完整英文代码和文档中的 Document code，再给出文档 Quantity 数值。', expected: ['IMG-V4R8', 'MD-CEDAR-731', '29'] },
  ]
}
async function attachDiagnostics(app) {
  await app.evaluate(() => {
    const channel = process.getBuiltinModule('diagnostics_channel').channel
    globalThis.__gpt61Acceptance = { contracts: [], requests: [] }
    channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__gpt61Acceptance.contracts.push(value))
    channel('undici:request:create').subscribe(({ request }) => { if (request.method === 'POST') globalThis.__gpt61Acceptance.requests.push({ method: 'POST', path: request.path.split('?')[0], at: Date.now() }) })
    channel('undici:request:headers').subscribe(({ request, response }) => {
      const last = globalThis.__gpt61Acceptance.requests.findLast(value => value.path === request.path.split('?')[0] && !value.httpStatus)
      if (last) last.httpStatus = response.statusCode
    })
  })
}
async function launch(electronLauncher, options = {}) {
  fs.mkdirSync(outputRoot, { recursive: true })
  const parent = path.join(root, 'tmp/gpt61-multimodal-2026-10-21'); fs.mkdirSync(parent, { recursive: true })
  const previous = options.verifyReport ? JSON.parse(fs.readFileSync(options.verifyReport, 'utf8')) : undefined
  const temporary = previous ? path.dirname(previous.runtime.profile) : fs.mkdtempSync(path.join(parent, 'run-')), profile = path.join(temporary, 'profile')
  assert(profile.startsWith(parent + path.sep), 'Only isolated acceptance profiles can be reopened')
  if (!previous) fs.mkdirSync(profile)
  const output = previous?.output || path.join(outputRoot, path.basename(temporary)); if (!previous) fs.mkdirSync(output)
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL; delete env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
  const executablePath = options.packaged ? path.join(appRoot, 'release/win-unpacked/HoodMagic.exe') : appRequire('electron')
  const launchOptions = { executablePath, cwd: root, env, timeout: 60000, args: [...(options.packaged ? [] : [appRoot]), '--user-data-dir=' + profile, '--use-angle=d3d11-warp'] }
  const app = await electronLauncher.launch(launchOptions), page = await app.firstWindow()
  await page.waitForSelector('.app-settings-button', { timeout: 60000 })
  const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), appPath: app.getAppPath(), executable: process.execPath }))
  assert.equal(path.resolve(runtime.profile).toLowerCase(), profile.toLowerCase()); await attachDiagnostics(app)
  const report = previous || { status: 'Unrun', model: MODEL, output, runtime, startedAt: new Date().toISOString(), cases: [], build: { executableSha256: digest(fs.readFileSync(executablePath)), mainSha256: digest(fs.readFileSync(path.join(appRoot, 'out/main/index.js'))) }, authorization: 'User request 2026-10-21; exact gpt-6.1-sol; old cap superseded', gpt55NewRequests: 0 }
  const session = { app, page, temporary, profile, output, report, launch: launchOptions, routes: new Map(), credentialsFile: options.credentialsFile || path.resolve(root, '../API配置.txt'), save() { save(path.join(output, 'report.json'), redactRequestIdentifiers(report)) } }
  session.save(); return session
}
async function stage(session, route, spec, surface, index) {
  const id = surface + '-' + spec.input, title = 'GPT61 acceptance ' + id + ' ' + Date.now()
  let setup
  if (surface === 'canvas') {
    setup = await session.page.evaluate(async ({ modelId, title }) => {
      const api = window.videoTool; await api.createWorkspaceItem({ kind: 'canvas', title })
      const item = (await api.getSessionState()).workspaceItems.find(value => value.title === title), graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'acceptance-text', type: 'text_generation', position: { x: 140, y: 140 }, data: { label: title, prompt: 'Old draft must be replaced', generationPrompt: 'Old draft must be replaced', modelConfigId: modelId, model: 'gpt-6.1-sol', temperature: 0.3, maxTokens: 2048, documentText: '' } }] }] })
      if (!receipt.ok) throw Error('Canvas setup rejected'); await api.setActiveWorkspaceItem(item.id)
      const saved = await api.getWorkflowForCanvasItem(item.id)
      return { surface: 'canvas', itemId: item.id, workflowId: graph.id, nodeId: saved.nodes.find(value => value.type === 'text_generation').id }
    }, { modelId: route.modelId, title })
    await session.page.reload(); await session.page.locator('.react-flow__node[data-id="' + setup.nodeId + '"]').waitFor()
    await session.page.locator('.react-flow__node[data-id="' + setup.nodeId + '"] .workflow-generator-preview').click()
    const panel = session.page.locator('.canvas-node-composer[data-node-type=text_generation]')
    if (spec.files.length) {
      await panel.locator('input[aria-label="上传参考文件"],input[aria-label="Upload reference files"]').setInputFiles(spec.files.map(value => value.file))
      await until(async () => { const graph = await session.page.evaluate(item => window.videoTool.getWorkflowForCanvasItem(item), setup.itemId); return graph.nodes.find(value => value.id === setup.nodeId)?.data.attachments?.length === spec.files.length }, 'Canvas references saved')
    }
    await panel.locator('textarea').first().fill(spec.prompt)
  } else {
    setup = await session.page.evaluate(async ({ modelId, title, index }) => {
      const api = window.videoTool, doc = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
      const columns = doc.columns.filter(value => value.kind === 'text' && ['visual', 'camera', 'sound'].includes(value.binding.role))
      const column = columns[index % columns.length], cell = doc.cells.find(value => value.columnId === column.columnId && value.rowId === doc.rows[0].rowId)
      if (!cell) throw Error('Generatable text cell missing')
      const target = { bookId: doc.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const receipt = await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'gpt61-acceptance', bookId: target.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'Old draft must be replaced', modelConfigId: modelId, parameters: { maxTokens: 2048 }, contextSelections: [], mediaSelections: [] } } })
      if (receipt.ok === false) throw Error('Draft setup rejected')
      await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: { columns: doc.columns.map(value => ({ columnId: value.columnId, width: 300, hidden: value.columnId !== column.columnId })), rowHeight: 'media', search: '', sort: 'manual' } })
      return { surface: 'storyboard', title, target, role: column.binding.role }
    }, { modelId: route.modelId, title, index })
    await session.page.reload(); await session.page.locator('.nav-list button').filter({ hasText: /^(分镜本|Storyboards)$/u }).click()
    await session.page.locator('.storyboard-book-open').filter({ has: session.page.getByRole('heading', { name: title, exact: true }) }).click()
    await session.page.locator('[data-grid-address="' + setup.target.cellId + '"]').click()
    const panel = session.page.locator('.storyboard-cell-composer'); await panel.waitFor()
    if (spec.files.length) {
      for (const [referenceIndex, reference] of spec.files.entries()) {
      await session.app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, reference.file)
      await panel.getByRole('button', { name: /^(添加参考|Add reference)$/u }).click()
      await session.page.getByRole('menuitem', { name: /^(上传本地文件|Upload local file)$/u }).click()
      await until(async () => { const doc = await session.page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), setup.target.bookId); return (doc.cells.find(value => value.cellId === setup.target.cellId)?.draft.references?.length ?? 0) === referenceIndex + 1 }, 'Storyboard references saved')
      }
    }
    await panel.locator('textarea').first().fill(spec.prompt)
  }
  const result = { id, surface, model: MODEL, input: spec.input, setup, status: 'Unrun', materials: spec.files.map(value => ({ name: path.basename(value.file), mimeType: value.mimeType, sha256: value.sha256, bytes: value.bytes })), expected: spec.expected }
  session.report.cases.push(result); session.save(); return result
}
function dependsOnMaterials(text, spec) {
  return spec.expected.every(value => text.includes(value)) && (spec.patterns || []).every(value => new RegExp(value, 'iu').test(text)) && (!spec.ordered || text.indexOf(spec.expected[0]) < text.indexOf(spec.expected[1]))
}
async function runCase(session, result, spec) {
  const before = await session.app.evaluate(() => ({ requests: globalThis.__gpt61Acceptance.requests.length, contracts: globalThis.__gpt61Acceptance.contracts.length }))
  const ledgerFile = path.join(outputRoot, 'real-call-ledger.json'), ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile)) : { authorization: session.report.authorization, hardCap: null, calls: [] }
  const entry = { index: ledger.calls.length + 1, caseId: result.id, session: path.basename(session.temporary), reservedAt: new Date().toISOString(), surface: result.surface, model: MODEL, target: result.setup, materials: result.materials, status: 'Running' }
  ledger.calls.push(entry); save(ledgerFile, ledger); result.status = 'Running'; session.save(); const started = Date.now()
  try {
    await session.page.locator(result.surface === 'canvas' ? '.canvas-node-composer button.media-composer__send' : '.storyboard-cell-composer button.media-composer__send').click()
    const current = await until(async () => { const state = await snapshot(session, result); return state && ['succeeded', 'failed', 'cancelled', 'interrupted', 'submission_unknown', 'expired'].includes(state.state) ? state : undefined }, result.id + ' terminal', 360000)
    const adopted = await until(async () => { const state = await snapshot(session, result); return state?.text && state.text === state.body ? state : undefined }, 'original adoption', current.state === 'succeeded' ? 15000 : 250).catch(() => current)
    result.state = current.state; result.runId = current.run?.id || current.generation?.runId; result.resultInOriginalTarget = Boolean(adopted.text && adopted.text === adopted.body)
    result.answerDependsOnMaterials = dependsOnMaterials(adopted.text || '', spec)
    result.output = adopted.text ? { characters: adopted.text.length, sha256: digest(adopted.text), text: adopted.text.slice(0, 2000) } : undefined
    result.artifacts = adopted.artifacts; result.historyCount = adopted.historyCount; result.usage = current.run?.usage || current.generation?.usage
    if (result.runId) {
      const metadata = await session.app.evaluate(({ app }, runId) => {
        const { DatabaseSync } = process.getBuiltinModule('node:sqlite'), path = process.getBuiltinModule('node:path')
        const database = new DatabaseSync(path.join(app.getPath('userData'), 'video-tool/generation-storage/generation-runtime.sqlite'), { readOnly: true })
        try { const row = database.prepare('SELECT metadata_json FROM artifacts WHERE run_id=? ORDER BY output_index LIMIT 1').get(runId); if (!row) return undefined
          const value = JSON.parse(row.metadata_json); return { model: value.model, usage: value.usage, effectiveConfiguration: value.effectiveConfiguration }
        } finally { database.close() }
      }, result.runId)
      result.returnedModel = metadata?.model; result.usage = metadata?.usage; result.effectiveConfiguration = metadata?.effectiveConfiguration
    }
    result.error = current.run?.error || current.generation?.errorCode
    result.status = result.state === 'succeeded' && result.resultInOriginalTarget && result.answerDependsOnMaterials && result.artifacts > 0 ? 'Passed' : 'Failed'
    if (result.returnedModel !== MODEL) result.status = 'Failed'
    await session.page.screenshot({ path: path.join(session.output, result.id + '.png') })
  } catch (error) { result.status = 'Failed'; result.harnessError = safeError(error) }
  const traffic = await session.app.evaluate(() => globalThis.__gpt61Acceptance)
  result.contracts = traffic.contracts.slice(before.contracts); result.requests = traffic.requests.slice(before.requests)
  result.exactFinalModel = result.contracts.length === 1 && result.contracts[0].model === MODEL
  if (!result.exactFinalModel || result.requests.filter(value => /\/(responses|chat\/completions)$/u.test(value.path)).length !== 1) result.status = 'Failed'
  const wire = result.contracts[0]?.orderedInputParts?.filter(value => value.type === 'input_image') || []
  result.originalImageIdentityMatches = spec.files.filter(value => value.mimeType.startsWith('image/')).every((value, index) => wire[index]?.sha256 === value.sha256 && wire[index]?.mimeType === value.mimeType)
  if (!result.originalImageIdentityMatches) result.status = 'Failed'
  result.elapsedMs = Date.now() - started; session.save(); Object.assign(entry, redactRequestIdentifiers(result), { finishedAt: new Date().toISOString() }); save(ledgerFile, ledger); return result
}
async function verifyPersistence(session, electronLauncher) {
  const inspect = async phase => {
    const checks = []
    for (const result of session.report.cases.filter(value => value.state === 'succeeded')) {
      const state = await snapshot(session, result), matches = Boolean(state?.text && state.text === state.body && digest(state.text) === result.output?.sha256 && state.historyCount >= result.historyCount)
      checks.push({ caseId: result.id, status: matches ? 'Passed' : 'Failed', bodyMatchesArtifact: matches, historyCount: state?.historyCount })
    }
    const generationPosts = await session.app.evaluate(() => globalThis.__gpt61Acceptance.requests.filter(value => /\/(responses|chat\/completions)$/u.test(value.path)).length)
    await session.page.screenshot({ path: path.join(session.output, phase + '.png') })
    return { phase, checks, generationPosts, status: checks.every(value => value.status === 'Passed') ? 'Passed' : 'Failed' }
  }
  await session.page.reload(); await session.page.waitForSelector('.app-settings-button'); const refresh = await inspect('refresh')
  await session.app.close(); session.app = await electronLauncher.launch(session.launch); session.page = await session.app.firstWindow()
  await session.page.waitForSelector('.app-settings-button', { timeout: 60000 }); await attachDiagnostics(session.app); const coldStart = await inspect('cold-start')
  session.report.persistence = { refresh, coldStart, status: refresh.status === 'Passed' && coldStart.status === 'Passed' ? 'Passed' : 'Failed' }; session.save(); return session.report.persistence
}
async function run(electronLauncher, options = {}) {
  const session = await launch(electronLauncher, options)
  try {
    if (!options.verifyReport) {
    const fixtures = await createFixtures(path.join(session.temporary, 'fixtures')), route = await configure(session, 'gpt', MODEL); session.report.configuration = route; session.save()
    for (const surface of ['canvas', 'storyboard']) for (const [index, spec] of matrix(fixtures).entries()) {
      if (options.caseIds && !options.caseIds.includes(surface + '-' + spec.input)) continue
      try { const result = await stage(session, route, spec, surface, index); await runCase(session, result, spec) }
      catch (error) { session.report.cases.push({ id: surface + '-' + spec.input, surface, status: 'Unrun', harnessError: safeError(error) }); session.save(); throw error }
      console.log(JSON.stringify({ caseId: surface + '-' + spec.input, status: session.report.cases.at(-1).status }))
    }
    }
    await verifyPersistence(session, electronLauncher); session.report.status = session.report.cases.every(value => value.status === 'Passed') && session.report.persistence.status === 'Passed' ? 'Passed' : 'Failed'
  } catch (error) { session.report.status = 'Failed'; session.report.error = safeError(error) }
  finally {
    await session.app.close().catch(() => {})
    const credential = path.join(session.profile, 'video-tool/image-credentials.json')
    assert(credential.startsWith(path.join(root, 'tmp/gpt61-multimodal-2026-10-21') + path.sep)); if (fs.existsSync(credential)) fs.unlinkSync(credential)
    session.report.finishedAt = new Date().toISOString(); session.save()
  }
  return session.report
}
module.exports = { createFixtures, matrix, dependsOnMaterials, launch, stage, runCase, verifyPersistence, run, MODEL, outputRoot, digest }
if (require.main === module) {
  const modulePath = process.argv.find(value => value.startsWith('--playwright-module='))?.slice('--playwright-module='.length), playwright = modulePath ? require(modulePath) : require('playwright')
  const caseIds = process.argv.filter(value => value.startsWith('--case=')).map(value => value.slice(7))
  const verifyReport = process.argv.find(value => value.startsWith('--verify-report='))?.slice('--verify-report='.length)
  run(playwright._electron, { packaged: process.argv.includes('--packaged'), ...(verifyReport ? { verifyReport } : {}), ...(caseIds.length ? { caseIds } : {}) }).then(report => { console.log(JSON.stringify({ status: report.status, output: report.output, cases: report.cases.map(value => ({ id: value.id, status: value.status, error: value.harnessError || value.error })), error: report.error })); process.exitCode = report.status === 'Passed' ? 0 : 1 }).catch(error => { console.error(safeError(error)); process.exitCode = 1 })
}
