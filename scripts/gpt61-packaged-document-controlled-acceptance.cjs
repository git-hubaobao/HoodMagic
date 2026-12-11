'use strict'

// Explicit packaged dependency boundary check. Production APIs and Main workers;
// provider HTTP remains the existing .invalid synthetic fixture, with no clicks.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url'), { spawnSync } = require('node:child_process')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const { createFixtures } = require('./gpt61-multimodal-app-acceptance.cjs')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, label, timeout = 30000) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { const result = await read(); if (result) return result; await delay(100) } throw Error('Timeout: ' + label) }

async function expectedPdf(appRequire, file) {
  const pdfModule = appRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs')
  const root = path.dirname(appRequire.resolve('pdfjs-dist/package.json'))
  const pdfjs = await import(pathToFileURL(pdfModule).href), canvasModule = createRequire(pdfModule)('@napi-rs/canvas')
  const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: false, disableFontFace: true, useWorkerFetch: false, stopAtErrors: true,
    standardFontDataUrl: path.join(root, 'standard_fonts').replaceAll('\\', '/') + '/', cMapUrl: path.join(root, 'cmaps').replaceAll('\\', '/') + '/', cMapPacked: true, wasmUrl: path.join(root, 'wasm').replaceAll('\\', '/') + '/' })
  const pages = [], text = []
  try {
    const pdf = await task.promise
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number), content = await page.getTextContent()
      const extracted = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim()
      if (extracted) text.push('[Page ' + number + ']\n' + extracted)
      const natural = page.getViewport({ scale: 1 }), scale = Math.min(2, 1600 / Math.max(natural.width, natural.height)), viewport = page.getViewport({ scale })
      const canvas = canvasModule.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas, background: 'rgb(255,255,255)' }).promise
      const bytes = canvas.toBuffer('image/jpeg', 85), stats = await appRequire('sharp')(bytes).stats()
      pages.push({ pageNumber: number, mimeType: 'image/jpeg', bytes: bytes.length, sha256: digest(bytes), channelMeans: stats.channels.map(v => v.mean) }); page.cleanup()
    }
    return { text: text.join('\n\n').replaceAll('\u0000', '').trim(), pages }
  } finally { await task.destroy() }
}

async function createCases(session, appRequire) {
  const fixtures = await createFixtures(path.join(session.temporary, 'documents'))
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, concatTransformationMatrix, drawObject, popGraphicsState } = appRequire('pdf-lib')
  const fonted = await PDFDocument.create(), font = await fonted.embedFont(StandardFonts.Helvetica), fontPage = fonted.addPage([240, 120])
  fontPage.drawText('FONT-CODE: elm-912', { x: 12, y: 70, size: 18, font, color: rgb(0, 0, 0) })
  const fontFile = path.join(session.temporary, 'standard-font.pdf'); fs.writeFileSync(fontFile, await fonted.save())
  const jpxFile = path.join(session.temporary, 'green-wasm.jp2'), encoded = spawnSync(appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=lime:s=96x64:d=1', '-frames:v', '1', '-c:v', 'jpeg2000', '-format', 'jp2', '-pix_fmt', 'rgb24', '-n', jpxFile], { windowsHide: true, timeout: 30000 })
  if (encoded.status !== 0) throw Error('Owned JPEG2000 fixture encoding failed: ' + String(encoded.stderr).slice(0, 500))
  const jpx = await PDFDocument.create(), jpxPage = jpx.addPage([96, 64])
  const stream = jpx.context.stream(fs.readFileSync(jpxFile), { Type: 'XObject', Subtype: 'Image', Width: 96, Height: 64, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'JPXDecode' })
  const reference = jpx.context.register(stream), imageName = jpxPage.node.newXObject('JpxFixture', reference)
  jpxPage.pushOperators(pushGraphicsState(), concatTransformationMatrix(96, 0, 0, 64, 0, 0), drawObject(imageName), popGraphicsState())
  const jpxPdf = path.join(session.temporary, 'jpx-wasm.pdf'); fs.writeFileSync(jpxPdf, await jpx.save())
  const cases = [
    { id: 'markdown', file: fixtures.md.file, text: '# Acceptance record\nDocument code: MD-CEDAR-731.\nQuantity: 29.' },
    { id: 'docx', file: fixtures.docx.file, text: 'Document code: DOCX-MAPLE-482. Quantity: 37.' },
    { id: 'xlsx', file: fixtures.xlsx.file, text: '## Inventory\nDocument code\tQuantity\nXLSX-WILLOW-596\t43' },
    { id: 'scanned-pdf', file: fixtures.pdf.file },
    { id: 'standard-font-pdf', file: fontFile },
    { id: 'jpx-wasm-pdf', file: jpxPdf },
  ]
  for (const item of cases) {
    item.name = path.basename(item.file); item.bytes = fs.statSync(item.file).size; item.sha256 = digest(fs.readFileSync(item.file))
    if (item.file.endsWith('.pdf')) Object.assign(item, await expectedPdf(appRequire, item.file))
    else item.pages = []
  }
  assert.equal(cases.find(v => v.id === 'scanned-pdf').text, '', 'Scanned fixture must have no extractable PDF text')
  const wasmPage = cases.find(v => v.id === 'jpx-wasm-pdf').pages[0]
  assert(wasmPage.channelMeans[1] > 200 && wasmPage.channelMeans[0] < 50 && wasmPage.channelMeans[2] < 50, 'The JPX baseline must decode green pixels, not a blank page')
  assert(cases.find(v => v.id === 'standard-font-pdf').text.includes('FONT-CODE: elm-912'))
  return cases
}

async function runPackagedDocumentControlledAcceptance(electronLauncher) {
  const session = await prepareSession('packaged-document-gpt61', { modelId: 'gpt-6.1-sol', responseText: 'Packaged document worker result.' })
  const appRequire = createRequire(path.join(session.appRoot, 'package.json')), executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  const report = { status: 'Running', evidenceClass: 'Final packaged App; formal import/save/start Main APIs; controlled local HTTP only', realSupplierCalls: 0, paidCalls: 0, exactModel: session.modelId,
    profile: session.profile, output: session.output, startedAt: new Date().toISOString(), packageIdentity: { executable, executableSha256: digest(fs.readFileSync(executable)), asar, asarSha256: digest(fs.readFileSync(asar)) }, cases: [], requests: session.requests }
  const save = () => fs.writeFileSync(path.join(session.output, 'packaged-documents-report.json'), JSON.stringify(report, null, 2))
  let app, page, setup
  try {
    report.phase = 'create-non-sensitive-fixtures'; save(); const cases = await createCases(session, appRequire)
    report.fixtures = cases.map(({ text, ...facts }) => ({ ...facts, extractedTextSha256: digest(text), extractedCharacters: text.length })); save()
    app = await electronLauncher.launch({ ...session.launch, executablePath: executable, args: session.launch.args.filter(value => value !== session.appRoot) })
    page = await until(async () => (await app.windows()).find(value => value.url().includes('/renderer/index.html')), 'packaged renderer', 60000)
    await page.locator('.app-settings-button').waitFor()
    report.runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), appPath: app.getAppPath() }))
    assert.equal(report.runtime.packaged, true); assert.equal(path.resolve(report.runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
    report.packagedDependencies = await app.evaluate(async ({ app }) => {
      const fs = process.getBuiltinModule('node:fs'), path = process.getBuiltinModule('node:path'), createRequire = process.getBuiltinModule('node:module').createRequire
      const req = createRequire(path.join(app.getAppPath(), 'package.json')), pdf = req.resolve('pdfjs-dist/legacy/build/pdf.mjs'), root = path.dirname(req.resolve('pdfjs-dist/package.json'))
      let canvasFacts
      try {
        const canvasModule = createRequire(pdf).resolve('@napi-rs/canvas'), nativePlatformModule = createRequire(canvasModule).resolve('@napi-rs/canvas-win32-x64-msvc')
        const nativePlatformUnpackedPath = path.join(app.getAppPath() + '.unpacked', path.relative(app.getAppPath(), nativePlatformModule))
        const canvas = createRequire(pdf)('@napi-rs/canvas'), probe = canvas.createCanvas(4, 4).toBuffer('image/png')
        canvasFacts = { canvasModule, nativePlatformModule, nativePlatformUnpackedPath, nativePlatformUnpackedBytes: fs.statSync(nativePlatformUnpackedPath).size, nativeCanvasProbeBytes: probe.length }
      }
      catch (error) { canvasFacts = { canvasError: String(error.message).slice(0, 1000), nativeCanvasProbeBytes: 0 } }
      const resources = directory => fs.readdirSync(path.join(root, directory)).filter(name => fs.statSync(path.join(root, directory, name)).isFile()).map(name => ({ name, bytes: fs.statSync(path.join(root, directory, name)).size }))
      const openjpegBytes = fs.readFileSync(path.join(root, 'wasm/openjpeg.wasm')); await WebAssembly.compile(openjpegBytes)
      const channel = process.getBuiltinModule('node:diagnostics_channel').channel; globalThis.__packagedDocuments = { contracts: [] }; channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__packagedDocuments.contracts.push(value))
      return { pdfModule: pdf, ...canvasFacts, mammoth: req.resolve('mammoth'), exceljs: req.resolve('exceljs'), yauzl: req.resolve('yauzl'), wasm: resources('wasm'), openjpegWasmCompile: 'Passed', openjpegWasmBytes: openjpegBytes.length, standardFonts: resources('standard_fonts'), cmapsCount: resources('cmaps').length }
    })
    const archivePrefix = path.resolve(asar).toLowerCase() + path.sep
    for (const key of ['pdfModule', 'canvasModule', 'nativePlatformModule', 'mammoth', 'exceljs', 'yauzl']) {
      const dependencyPath = report.packagedDependencies[key]
      if (dependencyPath) assert(path.resolve(dependencyPath).toLowerCase().startsWith(archivePrefix), key + ' must resolve inside this package app.asar')
    }
    if (report.packagedDependencies.nativePlatformUnpackedPath) {
      assert(path.resolve(report.packagedDependencies.nativePlatformUnpackedPath).toLowerCase().startsWith(path.resolve(asar + '.unpacked').toLowerCase() + path.sep))
      assert(report.packagedDependencies.nativePlatformUnpackedBytes > 1000)
    }
    report.dependencyStatus = report.packagedDependencies.wasm.some(v => v.name.endsWith('.wasm') && v.bytes > 1000) && report.packagedDependencies.standardFonts.length > 5 && report.packagedDependencies.nativeCanvasProbeBytes > 50 ? 'Passed' : 'Failed'
    setup = await page.evaluate(async upstreamModel => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Packaged documents fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel }); await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Packaged document compiler boundary' }); const item = (await api.getSessionState()).workspaceItems.find(v => v.title === 'Packaged document compiler boundary')
      return { itemId: item.id, modelConfigId: model.id }
    }, session.modelId)
    for (const item of cases) {
      const result = { id: item.id, status: 'Running', startedAt: new Date().toISOString() }; report.cases.push(result); report.phase = item.id; save()
      try {
        const imported = await page.evaluate(({ bytes, name }) => window.videoTool.importTextGenerationInput({ kind: 'document', bytes: new Uint8Array(bytes), name }), { bytes: [...fs.readFileSync(item.file)], name: item.name })
        assert.equal(imported.kind, 'document'); assert.equal(imported.contentHash, item.sha256); assert.equal(imported.sizeBytes, item.bytes); assert.equal(imported.characterCount, item.text.length); assert.equal(imported.pageCount ?? 0, item.pages.length)
        const target = await page.evaluate(async ({ setup, imported, id, exactModel }) => {
          const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(setup.itemId), label = 'Packaged document ' + id
          const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id, type: 'text_generation', position: { x: 100, y: 120 }, data: { label, prompt: 'CASE:success Read this packaged original document.', generationPrompt: 'CASE:success Read this packaged original document.', modelConfigId: setup.modelConfigId, model: exactModel, temperature: 0.3, maxTokens: 64, attachments: [imported], documentText: 'Original ' + id } }] }] })
          if (!receipt.ok) throw Error(JSON.stringify(receipt)); const saved = await api.getWorkflowForCanvasItem(setup.itemId), node = saved.nodes.find(v => v.data.label === label)
          const run = await api.startTextGeneration({ commandId: crypto.randomUUID(), workflowId: saved.id, nodeId: node.id, expectedNodeRevision: saved.revision })
          return { workflowId: saved.id, nodeId: node.id, runId: run.id }
        }, { setup, imported, id: item.id, exactModel: session.modelId })
        const completed = await until(async () => { const value = await page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), target), run = value.runs.find(v => v.id === target.runId); if (run?.status === 'failed') throw Error('Packaged preparation failed: ' + JSON.stringify(run.error)); return run?.status === 'succeeded' && run.textAdoption === 'applied' ? value : undefined }, 'packaged worker final result ' + item.id)
        const contracts = await app.evaluate(() => globalThis.__packagedDocuments.contracts), contract = contracts.find(v => v.correlationId === target.runId)
        assert(contract); assert.equal(contract.model, session.modelId); assert.equal(contract.protocol, 'responses')
        const textParts = contract.orderedInputParts.filter(v => v.type === 'input_text'), imageParts = contract.orderedInputParts.filter(v => v.type === 'input_image')
        const documentText = 'Attached document (' + imported.name + '; ' + imported.mimeType + '; original ' + imported.contentIdentity + '):' + (item.pages.length ? ' all ' + item.pages.length + ' pages are provided as ordered page images; extracted text follows where available.' : '') + (item.text ? '\n' + item.text : '')
        assert.equal(textParts[1]?.sha256, digest(documentText)); assert.equal(textParts[1]?.bytes, Buffer.byteLength(documentText))
        assert.deepEqual(imageParts.map(({ mimeType, bytes, sha256 }) => ({ mimeType, bytes, sha256 })), item.pages.map(({ mimeType, bytes, sha256 }) => ({ mimeType, bytes, sha256 })))
        for (const [index, pdfPage] of item.pages.entries()) assert.equal(textParts[index + 2]?.sha256, digest('PDF document ' + imported.name + ', page ' + pdfPage.pageNumber + ' of ' + item.pages.length))
        const savedGraph = await page.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), setup.itemId)
        assert.equal(savedGraph.nodes.find(v => v.id === target.nodeId).data.documentText, 'Packaged document worker result.'); assert.equal(completed.artifacts.filter(v => v.runId === target.runId).length, 1)
        Object.assign(result, { status: 'Passed', target, original: imported, finalContract: contract, renderedPagesMatchBaseline: item.pages.length > 0, extractedTextMatch: true, directOriginalBody: true, artifactCount: 1 })
      } catch (error) { result.status = 'Failed'; result.error = String(error.stack || error) }
      result.finishedAt = new Date().toISOString(); save()
    }
    report.status = report.dependencyStatus === 'Passed' && report.cases.length === 6 && report.cases.every(v => v.status === 'Passed') ? 'Passed' : 'Failed'
    assert(session.requests.every(v => v.model === session.modelId))
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error) }
  finally { if (app) await app.close().catch(() => {}); await session.close(); report.totalLocalFixturePosts = session.requests.length; report.finishedAt = new Date().toISOString(); save() }
  return { status: report.status, report: path.join(session.output, 'packaged-documents-report.json'), output: session.output, realSupplierCalls: 0, localFixturePosts: session.requests.length, cases: report.cases.map(({ id, status, error }) => ({ id, status, error })), error: report.error }
}
module.exports = { runPackagedDocumentControlledAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runPackagedDocumentControlledAcceptance(require(playwrightPath)._electron).then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 }, error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
