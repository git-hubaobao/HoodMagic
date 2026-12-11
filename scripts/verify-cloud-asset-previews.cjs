'use strict'

// Production Main/Preload/Renderer. All fixture creation uses public APIs in
// a run-local profile. Native clicks open the real Canvas preview component.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const { fixtures } = require('./media-in-app-editing/fixtures.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const packaged = process.argv.includes('--packaged'), baseline = process.argv.includes('--baseline')
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const fileHash = file => digest(fs.readFileSync(file))
const records = file => fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/cloud-asset-preview'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/cloud-asset-preview/run-'))
  const output = path.join(root, 'output/asset-preview-regression-2026-10-13',
    `${baseline ? 'baseline' : packaged ? 'packaged' : 'development'}-${path.basename(temporary).slice(4)}`)
  fs.mkdirSync(output, { recursive: true })
  const config = { applicationRoot, temporary, output, packaged, profile: path.join(temporary, 'profile'),
    fixtureFile: path.join(temporary, 'transport.json'), requestLog: path.join(output, 'requests.ndjson') }
  fs.mkdirSync(config.profile)
  const report = { status: 'Blocked', baseline, packaged, startedAt: new Date().toISOString(),
    inputs: [], actions: [], captures: [], measurements: [], checks: [],
    nativeWindowsIme: 'Unrun', nativeWindowsDpi: 'Unrun', realProviders: 'Unrun',
    syntheticTransport: 'Run-local provider and object storage; warm downloads return errors, cold download returns original bytes',
    themeEvidence: 'Production html themes; Settings theme workflow not covered' }
  const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = packaged ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe') : requireApp('electron')
  const entry = packaged ? path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
    : path.join(applicationRoot, 'out/main/index.js')
  report.buildIdentity = { executable, entry, sha256: fileHash(entry), executableSha256: fileHash(executable) }
  let driver, child, timer, processLog = ''
  const check = (name, condition, detail) => {
    report.checks.push({ name, status: condition ? 'Passed' : 'Failed', detail })
    if (!baseline && !condition) throw Error(name)
  }
  try {
    const media = await fixtures(config)
    const sharp = requireApp('sharp')
    const outputImage = await sharp(Buffer.from(media.image, 'base64')).resize(1024, 1024).png().toBuffer()
    const jpeg = await sharp(Buffer.from(media.image, 'base64')).resize(896, 1200).jpeg().toBuffer()
    const cold = await sharp(Buffer.from(media.image, 'base64')).modulate({ hue: 170 }).webp().toBuffer()
    const transport = JSON.parse(fs.readFileSync(config.fixtureFile))
    transport.routes.find(route => route.path === '/v1/images/generations').json = { data: [{ b64_json: outputImage.toString('base64') }] }
    // A known host with no successful warm routes distinguishes the warm path
    // from a real/synthetic download. Cold bytes still use safeRemoteImageDownload.
    transport.routes.push(
      { host: 'storage.provider-chain.invalid', method: 'GET', path: `/fixture/${digest(jpeg)}/warm.jpg`, status: 503, json: { error: 'offline' } },
      { host: 'storage.provider-chain.invalid', method: 'GET', path: `/fixture/${digest(cold)}/cold.webp`, base64: cold.toString('base64'), contentType: 'image/webp' },
    )
    fs.writeFileSync(config.fixtureFile, JSON.stringify(transport))
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    child = cp.spawn(executable, [...(packaged ? [] : [applicationRoot]), `--user-data-dir=${config.profile}`,
      '--provider-chain-test', `--inspect=127.0.0.1:${config.port}`, '--use-angle=d3d11-warp'],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', data => { processLog += data })
    child.stderr.on('data', data => { processLog += data })
    timer = setTimeout(() => child.kill(), 300000)
    driver = await connect(config, child, report)
    const setup = await driver.evaluate(async input => {
      const api = window.videoTool
      const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
      const installation = await api.upsertProviderInstallation({ registryFingerprint,
        providerDefinitionId: 'openai-compatible', url: 'https://media-in-app-fixture.invalid/v1',
        apiKey: 'test-provider-chain-synthetic-cloud-preview', displayName: 'Cloud preview isolated fixture' })
      const model = await api.addManagedProviderModel({ registryFingerprint,
        providerInstallationId: installation.id, upstreamModel: 'gpt-image-2' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
      const settings = await api.getSettings()
      await api.saveSettings({ ...settings, appearanceTheme: 'dark' })
      await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss',
        authMode: 'long_term_key', accessKeyId: 'provider-chain-synthetic-access',
        accessKeySecret: 'provider-chain-synthetic-secret', region: 'cn-beijing', bucket: 'synthetic',
        endpoint: 'https://oss-cn-beijing.aliyuncs.com', keyPrefix: '',
        publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true,
        autoCreateSeedanceAsset: false, autoPollAssetActive: false })
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Cloud preview regression audit' })
      const canvas = (await api.getSessionState()).workspaceItems.find(x => x.title === 'Cloud preview regression audit')
      let graph = await api.getWorkflowForCanvasItem(canvas.id)
      const generator = await api.applyCanvasCommand({ commandId: 'preview-generator', workflowId: graph.id,
        expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{
          id: 'preview-generator', type: 'image_generation', position: { x: 1060, y: 80 },
          data: { label: 'Preview regression generator', prompt: 'Synthetic preview fixture',
            providerProfileId: '', modelConfigId: model.id, size: '1024x1024',
            quality: 'auto', outputFormat: 'png', count: 1 },
        }] }] })
      if (!generator.ok) throw Error('Generator fixture failed')
      graph = await api.getWorkflowForCanvasItem(canvas.id)
      const node = graph.nodes.find(n => n.data.label === 'Preview regression generator')
      const run = await api.startCanvasNodeGeneration({ commandId: 'preview-generate', workflowId: graph.id,
        nodeId: node.id, expectedWorkflowRevision: graph.revision })
      const rows = []
      const upload = async (name, mimeType, fileName, bytes, library, warm) => {
        const buffer = Uint8Array.from(atob(bytes), c => c.charCodeAt(0)).buffer
        const result = await api.uploadLocalAssetFile({ targetLibrary: library, assetType: 'Image',
          name, fileName, mimeType, bytes: buffer })
        if (!result.asset) throw Error('Upload failed: ' + name)
        if (warm) await api.persistImageGenerationInput({ kind: 'bytes', bytes: buffer, expectedMimeType: mimeType })
        rows.push({ asset: result.asset, name, expectedBase64: bytes, expectedMimeType: mimeType, warm })
      }
      await upload('Warm uploaded cloud JPEG', 'image/jpeg', 'warm.jpg', input.jpeg, 'public_url', true)
      await upload('Cold cloud WebP', 'image/webp', 'cold.webp', input.cold, 'public_url', false)
      await upload('Ordinary local PNG', 'image/png', 'local.png', input.image, 'local', false)
      return { canvas, workflowId: graph.id, generatorNodeId: node.id, runId: run.id, rows }
    }, { ...media, jpeg: jpeg.toString('base64'), cold: cold.toString('base64') })
    const artifact = await driver.wait(async () => {
      const view = await driver.evaluate(request => window.videoTool.getImageGenerationNodeView(request),
        { workflowId: setup.workflowId, nodeId: setup.generatorNodeId })
      const run = view.runs.find(row => row.id === setup.runId)
      if (run?.status === 'failed') throw Error('Synthetic image fixture failed: ' + JSON.stringify(run.error))
      return run?.status === 'succeeded' && view.artifacts.find(row => row.runId === setup.runId && row.availability === 'available')
    }, 'synthetic original materialized', 60000)
    const promotedRows = await driver.evaluate(async artifact => {
      const rows = []
      for (const targetLibrary of ['public_url', 'local']) {
        const promoted = await window.videoTool.promoteGenerationArtifact({ workflowId: artifact.workflowId,
          runId: artifact.runId, nodeId: artifact.nodeId, artifactId: artifact.id, mediaKind: 'image',
          contentIdentity: artifact.contentIdentity, targetLibrary,
          name: targetLibrary === 'local' ? 'Promoted local PNG' : 'Warm promoted cloud PNG' })
        if (promoted.status !== 'ready') throw Error('Promotion failed')
        rows.push({ asset: promoted.asset, name: promoted.asset.name, warm: targetLibrary === 'public_url' })
      }
      return rows
    }, artifact)
    const rows = [promotedRows[0], setup.rows[0], promotedRows[1], setup.rows[2], setup.rows[1]]
    for (const row of promotedRows) { row.expectedBase64 = outputImage.toString('base64'); row.expectedMimeType = 'image/png' }
    // Thumbnails can be locally retained independently of a cloud source.
    // Keep them renderable offline; Main still resolves the bound asset ID,
    // not this presentation URL. The cold thumbnail uses a separate local PNG.
    for (const row of rows) row.previewUrl = row.warm || /^artifact-/.test(row.asset.id)
      ? `hoodmagic-image://generation-content/${digest(Buffer.from(row.expectedBase64, 'base64'))}`
      : row.asset.libraryKind === 'local' ? row.asset.assetUrl : setup.rows[2].asset.assetUrl
    check('local-promotion-retained-identity', /^artifact-[a-f0-9]{32}$/.test(promotedRows[1].asset.id), promotedRows[1].asset.id)
    check('cloud-promotion-retained-identity', /^public-[a-f0-9]{32}$/.test(promotedRows[0].asset.id), promotedRows[0].asset.id)
    const nodes = await driver.evaluate(async input => {
      const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(input.canvasId)
      const receipt = await api.applyCanvasCommand({ commandId: 'preview-assets', workflowId: graph.id,
        expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: input.rows.map((row, i) => ({
          id: 'preview-asset-' + i, type: 'image_asset', position: { x: 60 + (i % 3) * 320, y: 80 + Math.floor(i / 3) * 380 },
          data: { assetId: row.asset.id, assetUrl: row.asset.assetUrl, previewUrl: row.previewUrl, name: row.name,
            status: row.asset.status, namespace: 'hoodmagic', width: row.asset.width, height: row.asset.height },
        })) }] })
      if (!receipt.ok) throw Error('Material nodes failed')
      const actual = await api.getWorkflowForCanvasItem(input.canvasId)
      return input.rows.map(row => actual.nodes.find(n => n.data.assetId === row.asset.id).id)
    }, { canvasId: setup.canvas.id, rows: rows.map(({ asset, name, previewUrl }) => ({ asset, name, previewUrl })) })
    report.fixtures = rows.map((row, i) => ({ name: row.name, nodeId: nodes[i], assetId: row.asset.id,
      library: row.asset.libraryKind, width: row.asset.width, height: row.asset.height, sizeBytes: row.asset.sizeBytes,
      expectedHash: digest(Buffer.from(row.expectedBase64, 'base64')), warm: row.warm }))
    await driver.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), setup.canvas.id)
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
    await driver.wait(() => driver.evaluate(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'fixture App reloaded')
    await driver.click('.workspace-item-select', [setup.canvas.title])
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('.canvas-workbench')), 'Canvas mounted')
    await driver.surface(1440, 940)
    await driver.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    await driver.wait(() => driver.evaluate(() => [...document.querySelectorAll('[data-media-viewer-trigger="image"]')].length >= 5), 'material triggers')
    const countDownloads = asset => records(config.requestLog).filter(row => row.method === 'GET' &&
      row.host === new URL(asset.assetUrl).hostname && row.path === new URL(asset.assetUrl).pathname).length
    for (const [index, row] of rows.entries()) {
      const before = records(config.requestLog).length, downloadsBefore = row.asset.libraryKind === 'public_url' ? countDownloads(row.asset) : 0
      const initialErrors = await driver.main(() => globalThis.__mediaInAppAudit.mediaOpenErrors.length)
      for (let repeat = 0; repeat < 2; repeat++) {
        const started = Date.now()
        await driver.click(`.react-flow__node[data-id="${nodes[index]}"] [data-media-viewer-trigger="image"]`)
        const outcome = await driver.wait(async () => {
          const loaded = await driver.evaluate(() => {
            const image = document.querySelector('.media-preview__image')
            return image?.complete && image.naturalWidth > 0
              ? { src: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight,
                actions: [...document.querySelectorAll('.media-preview__actions button')].map(b => b.getAttribute('aria-label') || b.textContent.trim()) } : null
          })
          if (loaded) return { loaded }
          const errors = await driver.main(() => globalThis.__mediaInAppAudit.mediaOpenErrors)
          return errors.length > initialErrors ? { error: errors.at(-1).error } : null
        }, row.name + ' native preview outcome', 30000)
        report.measurements.push({ name: row.name, repeat, elapsedMs: Date.now() - started, ...outcome })
        console.log(JSON.stringify({ name: row.name, repeat, opened: !!outcome.loaded, elapsedMs: Date.now() - started }))
        check(row.name + '-native-open-' + repeat, !!outcome.loaded, outcome)
        if (!outcome.loaded) { await driver.capture('failed-asset-' + index); break }
        const detail = outcome.loaded
        check(row.name + '-original-dimensions-' + repeat, detail.width === row.asset.width && detail.height === row.asset.height, detail)
        check(row.name + '-edit-hidden-' + repeat, !detail.actions.some(label => /编辑|Edit (image|video)/.test(label)), detail.actions)
        check(row.name + '-controls-' + repeat, ['下载图片', '关闭预览', '复位图片'].every(label => detail.actions.includes(label)) ||
          ['Download image', 'Close preview', 'Reset image'].every(label => detail.actions.includes(label)), detail.actions)
        if (!repeat && !baseline) {
          const beforeZoom = await driver.evaluate(() => document.querySelector('.media-preview__image').style.transform)
          await driver.click('.media-preview__actions button', ['放大', 'Zoom in'])
          check(row.name + '-native-zoom', await driver.evaluate(before =>
            document.querySelector('.media-preview__image').style.transform !== before, beforeZoom))
          await driver.click('.media-preview__actions button', ['复位图片', 'Reset image'])
          const extension = row.expectedMimeType === 'image/jpeg' ? 'jpg' : row.expectedMimeType === 'image/webp' ? 'webp' : 'png'
          const destination = path.join(temporary, `original-${index}.${extension}`)
          await driver.main(destination => {
            globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination })
          }, destination)
          await driver.click('.media-preview__actions button', ['下载图片', 'Download image'])
          const bytes = Buffer.from(row.expectedBase64, 'base64')
          await driver.wait(() => fs.existsSync(destination) && fs.statSync(destination).size === bytes.length &&
            fileHash(destination) === digest(bytes), 'Main saves exact original', 30000)
          check(row.name + '-download-original-hash', fileHash(destination) === digest(bytes))
          await driver.capture('asset-' + index + '-dark')
          await driver.evaluate(() => { document.documentElement.dataset.theme = 'light' })
          await driver.capture('asset-' + index + '-light')
          await driver.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
          await driver.surface(1266, 813, 1.25)
          check(row.name + '-scaled-actions-reachable', await driver.evaluate(() => {
            const buttons = [...document.querySelectorAll('.media-preview__actions button')].filter(b => b.getClientRects().length)
            return buttons.length >= 5 && buttons.every(button => {
              const r = button.getBoundingClientRect()
              return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
                button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
            })
          }))
          await driver.capture('asset-' + index + '-dark-125zoom')
          await driver.surface(1440, 940, 1)
        }
        await driver.click('.media-preview__actions button', ['关闭预览', 'Close preview'])
        await driver.wait(() => driver.evaluate(() => !document.querySelector('.media-workspace-dialog')), 'preview closed')
      }
      if (row.asset.libraryKind === 'public_url') {
        const delta = countDownloads(row.asset) - downloadsBefore
        check(row.name + '-download-count', delta === (row.warm ? 0 : 1), { actual: delta, expected: row.warm ? 0 : 1 })
      }
      check(row.name + '-no-generation-or-upload', !records(config.requestLog).slice(before).some(r => r.method === 'POST' || r.method === 'PUT'))
    }
    report.status = report.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Passed'
    report.baselineExpectedFailureReproduced = baseline && report.checks.some(row => /cloud.*native-open-0/i.test(row.name) && row.status === 'Failed')
  } catch (error) {
    report.status = report.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Blocked'
    report.error = String(error.stack || error)
    if (driver) await driver.capture('failure').catch(() => {})
  } finally {
    clearTimeout(timer)
    if (driver) await driver.finish().catch(error => {
      report.cleanupError = String(error)
      report.status = 'Blocked'
    })
    if (child && child.exitCode === null) child.kill()
    if (report.network?.some(row => row.kind === 'unexpected-main-network')) {
      report.status = 'Blocked'; report.error = 'Unexpected Main network request during isolated audit'
    }
    if (fileHash(entry) !== report.buildIdentity.sha256) { report.status = 'Blocked'; report.error = 'Build changed during audit' }
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron.log'), processLog)
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log(report.status, path.join(output, 'report.json'))
    if (report.status !== 'Passed' && !baseline) process.exitCode = 1
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
