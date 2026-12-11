'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const check = require('node:assert/strict')
const { createRequire } = require('node:module')

const FIXTURE_SOURCE = 'apps/video-tool/src/main/media/testFixtures/seedanceRevisionTwo.ts'
const TARGET_MODELS = ['doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-5-260628']
const samePath = (left, right) => path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex')
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const writeJson = (file, value, options) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', options)
const within = (base, target) => {
  const relative = path.relative(path.resolve(base), path.resolve(target))
  check(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep), 'Seedance audit path escaped its isolated parent')
  return path.resolve(target)
}

/** Every read/write below is confined to the runner's explicit synthetic profile. */
function profilePaths(config) {
  for (const name of ['root', 'applicationRoot', 'profile', 'temporary', 'output'])
    check(typeof config[name] === 'string' && path.isAbsolute(config[name]), 'Seedance audit needs absolute ' + name)
  const allowed = path.join(config.root, 'tmp', 'sb-app')
  const profile = within(allowed, config.profile)
  check(samePath(path.dirname(profile), config.temporary) && path.basename(profile) === 'profile', 'Seedance audit profile does not match the runner temporary directory')
  check(samePath(config.applicationRoot, path.join(config.root, 'apps', 'video-tool')), 'Seedance audit application root differs from its repository')
  check(fs.existsSync(profile), 'The runner must create the explicit isolated profile first')
  within(fs.realpathSync(allowed), fs.realpathSync(profile))
  const dataDirectory = path.join(profile, 'video-tool'), auditDirectory = path.join(profile, 'seedance-audit')
  for (const directory of [dataDirectory, auditDirectory]) if (fs.existsSync(directory))
    within(fs.realpathSync(profile), fs.realpathSync(directory))
  return { profile, dataDirectory, dataFile: path.join(dataDirectory, 'data.json'), auditDirectory,
    expectationFile: path.join(auditDirectory, 'expectation.json') }
}

function readData(paths) {
  check(fs.existsSync(paths.dataFile), 'The earlier actual App must have written its own data.json')
  within(fs.realpathSync(paths.profile), fs.realpathSync(paths.dataFile))
  const bytes = fs.readFileSync(paths.dataFile), raw = JSON.parse(bytes.toString('utf8'))
  check(raw?.providerConfigurationV5?.version === 5, 'Actual App did not persist a V5 model catalog')
  return { raw, bytes, hash: sha256(bytes) }
}

/**
 * Extract only the actual exported literal with TypeScript's parser. Importing
 * the whole integration fixture would load Vitest and its deliberately fake
 * vault cipher. This generated helper has no dependency on prior tmp/output,
 * no copied capability table, no credential store and no service activation.
 */
function historicalFixtures(config, paths) {
  const sourceFile = path.join(config.root, FIXTURE_SOURCE)
  const source = fs.readFileSync(sourceFile, 'utf8'), requireApp = createRequire(path.join(config.applicationRoot, 'package.json'))
  const ts = requireApp('typescript')
  const parsed = ts.createSourceFile(sourceFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  check.equal(parsed.parseDiagnostics.length, 0, 'The formal historical fixture does not parse')
  const declarations = parsed.statements.filter(ts.isVariableStatement)
    .filter(statement => statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword))
    .flatMap(statement => [...statement.declarationList.declarations])
    .filter(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === 'seedanceRevisionTwoFixtures')
  check.equal(declarations.length, 1, 'Expected exactly one formal historical fixture export')
  const initializer = declarations[0].initializer
  const literal = node => {
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)) return
    if (ts.isArrayLiteralExpression(node)) { node.elements.forEach(literal); return }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) {
        check(ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)), 'Historical fixture must use explicit literal properties')
        literal(property.initializer)
      }
      return
    }
    throw Error('Historical fixture initializer contains executable or nonliteral syntax')
  }
  check(initializer, 'Historical fixture has no initializer'); literal(initializer)
  const compilation = ts.transpileModule('export const seedanceRevisionTwoFixtures = ' + initializer.getText(parsed) + ';', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: FIXTURE_SOURCE, reportDiagnostics: true,
  })
  check(!compilation.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error), 'The formal literal helper failed to compile')
  const compiled = compilation.outputText
  fs.mkdirSync(paths.auditDirectory, { recursive: true })
  const helperFile = path.join(paths.auditDirectory, 'historical-fixtures.cjs')
  fs.writeFileSync(helperFile, compiled)
  delete require.cache[require.resolve(helperFile)]
  const fixtures = require(helperFile).seedanceRevisionTwoFixtures
  check.deepEqual(fixtures.map(item => item.upstreamModel), TARGET_MODELS)
  for (const fixture of fixtures) {
    check.equal(fixture.capabilityValues.videoCapabilityRevision, 2)
    check.equal(Object.keys(fixture.capabilityValues).length, 15)
  }
  return { fixtures, source: FIXTURE_SOURCE, sourceSha256: sha256(source), helperSha256: sha256(compiled) }
}

const expectedCapabilities = historical => ({ ...historical.capabilityValues,
  supportsEdit: historical.supportsEdit, supportsExtend: historical.supportsExtend, videoCapabilityRevision: 3 })

function catalogIdentity(catalog, modelIds) {
  return modelIds.map(id => {
    const model = catalog.mediaModelConfigs.find(item => item.id === id)
    check(model, 'Seeded model identity is missing: ' + id)
    const connection = catalog.providerConnections.find(item => item.id === model.providerConnectionId)
    const profile = catalog.providerProfiles.find(item => item.id === connection?.providerProfileId)
    check(connection && profile, 'Seeded model connection/profile ownership is incomplete')
    return { modelId: model.id, upstreamModel: model.upstreamModel, label: model.label, enabled: model.enabled,
      providerProfileId: profile.id, providerConnectionId: connection.id, connectionKind: profile.connectionKind,
      catalogSource: model.catalogSource, ...(model.templateId === undefined ? {} : { templateId: model.templateId }),
      ...(model.templateVersion === undefined ? {} : { templateVersion: model.templateVersion }),
      profileEnabled: profile.enabled, connectionEnabled: connection.enabled,
      adapterId: model.adapterId, contractVersion: model.contractVersion, capabilitySchemaId: model.capabilitySchemaId,
      credentialBindingIdentitySha256: sha256(connection.credentialBindingId) }
  })
}

/**
 * Runner hook: call only after phase=seedance_seed has exited normally, before
 * launching phase=seedance with that report's profile. Only capability values
 * on the exact four public-API seeded rows are downgraded. The synthetic vault,
 * IDs, defaults, disabled state, provenance and unrelated history stay intact.
 */
async function prepareSeedanceProfile(config, prior) {
  const paths = profilePaths(config)
  check(prior?.phase === 'seedance_seed' && prior.status === 'Passed' && prior.seedance?.stage === 'seeded', 'Seedance preparation requires a successful actual-App seeding report')
  check(samePath(prior.profile, paths.profile) && samePath(prior.runtime?.profile, paths.profile), 'Prior report belongs to another profile')
  check.equal(prior.childExitCode, 0, 'The seed process must have exited before historical data is written')
  check.equal(prior.termination, 'Graceful quit of this runner child', 'Historical preparation requires normal shutdown of the owned App')
  const historical = historicalFixtures(config, paths)
  const priorSourceHash = prior.source?.files?.[FIXTURE_SOURCE]
  check.equal(priorSourceHash, historical.sourceSha256, 'Formal historical fixture changed between the seed and cold App runs')
  // A lost preparation acknowledgement may be retried only while the data is
  // still the exact staged legacy snapshot. After App migration changes it,
  // never downgrade that profile for a second time.
  if (fs.existsSync(paths.expectationFile)) {
    const existing = readExpectation(paths), current = readData(paths)
    check.equal(existing.historical.sourceSha256, historical.sourceSha256)
    check.deepEqual(existing.identities, prior.seedance.identities)
    check.equal(current.hash, existing.legacyDataSha256, 'Historical preparation already ran, or its data changed; refusing another downgrade')
    return preparedReceipt(paths, existing, true)
  }
  const pending = path.join(paths.auditDirectory, 'expectation-pending.json')
  if (fs.existsSync(pending)) {
    const previous = readJson(pending), current = readData(paths)
    check.equal(previous.schemaVersion, 1)
    check(samePath(previous.profile, paths.profile))
    check.equal(previous.historical.sourceSha256, historical.sourceSha256)
    check.deepEqual(previous.identities, prior.seedance.identities)
    if (current.hash === previous.legacyDataSha256) {
      // Data publication succeeded, but the preparation receipt was lost.
      // Complete that same receipt without another data-file write.
      fs.renameSync(pending, paths.expectationFile)
      return preparedReceipt(paths, previous, true)
    }
    check.equal(current.hash, previous.beforeDataSha256, 'Pending preparation source changed; refusing to replace it')
  }
  const { raw, bytes, hash } = readData(paths), catalog = raw.providerConfigurationV5
  const modelIds = prior.seedance.models.map(model => model.modelId)
  check.equal(modelIds.length, 4); check.equal(new Set(modelIds).size, 4)
  check.deepEqual(catalogIdentity(catalog, modelIds), prior.seedance.identities, 'Seeded model ownership changed before historical preparation')
  check.deepEqual(catalog.defaults, prior.seedance.defaults, 'Seeded global defaults changed before historical preparation')
  const expectedCatalog = structuredClone(catalog), expectedSettingsDefault = raw.settings?.defaultVideoModelId
  for (const id of modelIds) {
    const model = catalog.mediaModelConfigs.find(model => model.id === id)
    const fixture = historical.fixtures.find(item => item.upstreamModel === model.upstreamModel)
    check(fixture, 'Only the exact two historical Seedance models may be downgraded')
    check.deepEqual(model.capabilityValues, expectedCapabilities(fixture), 'Seeded current capability values differ from the complete reviewed contract')
    model.capabilityValues = structuredClone(fixture.capabilityValues)
  }
  const expected = { schemaVersion: 1, preparedAt: new Date().toISOString(), profile: paths.profile,
    modelIds, identities: prior.seedance.identities, models: prior.seedance.models,
    setup: prior.seedance.setup, witnesses: prior.seedance.witnesses, seedAppProcessId: prior.seedance.appProcessId,
    defaultModelId: prior.seedance.defaultModelId, defaults: prior.seedance.defaults,
    ...(expectedSettingsDefault === undefined ? {} : { settingsDefaultVideoModelId: expectedSettingsDefault }),
    expectedCatalog, historical: { source: historical.source, sourceSha256: historical.sourceSha256, helperSha256: historical.helperSha256 },
    beforeDataSha256: hash, expectedCatalogSha256: sha256(JSON.stringify(expectedCatalog)) }
  const legacyBytes = Buffer.from(JSON.stringify(raw, null, 2) + '\n')
  expected.legacyDataSha256 = sha256(legacyBytes)
  const unchanged = structuredClone(raw); unchanged.providerConfigurationV5 = expectedCatalog
  check.deepEqual(unchanged, JSON.parse(bytes.toString('utf8')), 'Historical preparation altered data outside exact capability snapshots')
  // Store this run's immutable recovery/evidence copy before publishing the
  // legacy file. No old test artifacts or real credential files are opened.
  const backup = path.join(paths.auditDirectory, 'seeded-data.json')
  if (fs.existsSync(backup)) check.equal(sha256(fs.readFileSync(backup)), hash, 'A prior preparation backup differs from the untouched seed')
  else fs.writeFileSync(backup, bytes, { flag: 'wx' })
  if (fs.existsSync(pending)) {
    const previous = readJson(pending)
    check.deepEqual({ ...previous, preparedAt: expected.preparedAt }, expected, 'Pending historical preparation belongs to another source snapshot')
    // Keep the initial preparation identity if publishing the data failed.
    Object.assign(expected, previous)
  } else writeJson(pending, expected, { flag: 'wx' })
  const staging = path.join(paths.dataDirectory, 'seedance-historical-data.json')
  if (fs.existsSync(staging)) check.equal(sha256(fs.readFileSync(staging)), expected.legacyDataSha256, 'Unknown historical staging file exists')
  else fs.writeFileSync(staging, legacyBytes, { flag: 'wx' })
  check.equal(sha256(fs.readFileSync(paths.dataFile)), hash, 'The seeded data changed during historical preparation')
  fs.renameSync(staging, paths.dataFile)
  fs.renameSync(pending, paths.expectationFile)
  return preparedReceipt(paths, expected, false)
}

function preparedReceipt(paths, expected, replayed) {
  return { status: 'Prepared', replayed, beforeDataSha256: expected.beforeDataSha256, legacyDataSha256: expected.legacyDataSha256,
    modelIds: expected.modelIds, identities: expected.identities, defaultModelId: expected.defaultModelId,
    fixture: expected.historical, expectations: paths.expectationFile,
    writes: 'Only this synthetic profile: four complete capability snapshots and run-local audit files',
    credentialVaultRead: false, credentialVaultWritten: false, realProviderCalls: 0 }
}

function auditContext({ driver, config, report, wait, assert }) {
  const paths = profilePaths(config), inspect = driver.evaluate, until = wait || driver.wait, verify = assert || check
  verify(report.runtime && samePath(report.runtime.profile, paths.profile), 'Refusing to drive a non-isolated App')
  driver.useWindow(report.runtime.windowId)
  report.observations ||= []; report.readbacks ||= []
  const state = { stage: 'pending', cases: [], realProviders: 'Unrun', paidCalls: 0 }
  const record = (id, ux, status, detail) => {
    const row = { id, ux, status, reason: typeof detail === 'string' ? detail : detail.reason,
      ...(typeof detail === 'object' ? { detail } : {}),
      evidenceClass: 'Current isolated Electron App + production Main/SQLite; no generation or supplier request' }
    state.cases.push(row); report.observations.push(row); return row
  }
  const run = async (id, ux, action, dependency = true) => {
    if (!dependency) { record(id, ux, 'Blocked', 'The explicitly required earlier Seedance fixture/host case failed.'); return false }
    try { record(id, ux, 'Passed', await action()); return true }
    catch (error) {
      const detail = { reason: String(error?.stack || error) }
      try { detail.capture = await driver.capture(id + '-failed') } catch { /* Preserve the original failure. */ }
      try {
        const file = path.join(config.output, id + '-dom.json')
        writeJson(file, await inspect(() => ({ text: document.body.innerText, html: document.body.outerHTML })))
        detail.dom = file
      } catch { /* The App may already have closed. */ }
      record(id, ux, 'Failed', detail)
      if (config.failFast) throw error
      try { await driver.key('Escape'); await driver.key('Escape') } catch { /* Later independent cases still run. */ }
      return false
    }
  }
  const visible = selector => inspect(selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length), selector)
  const clickName = async (selector, names) => {
    const target = await until(() => inspect((selector, names) => {
      const elements = [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && !element.disabled)
      const index = elements.findIndex(element => [element.getAttribute('aria-label'), element.getAttribute('title'), element.textContent]
        .filter(Boolean).some(value => names.includes(value.trim())))
      return index < 0 ? null : { index }
    }, selector, names), 'Visible Seedance action ' + names.join(' / '))
    await driver.click(selector, undefined, target.index)
  }
  const readback = (id, value) => { report.readbacks.push({ id, at: new Date().toISOString(), value }); return value }
  return { driver, config, report, paths, inspect, until, verify, state, record, run, visible, clickName, readback }
}

async function seedThroughActualApp(context) {
  const { driver, config, paths, inspect, until, verify, state, run, visible, readback } = context
  const suffix = crypto.randomUUID().slice(0, 8)
  const seeded = await run('seedance-public-api-synthetic-model-seed', [], async () => {
    await until(() => inspect(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'Seedance seed: actual App ready')
    const value = await inspect(async (targets, suffix) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const models = [], installations = []
      for (const enabled of [true, false]) {
        const group = enabled ? 'enabled' : 'disabled'
        const installation = await api.upsertProviderInstallation({ registryFingerprint,
          providerDefinitionId: 'volcengine', connectionKind: 'official',
          connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com/api/v3',
          apiKey: 'test-provider-chain-synthetic-seedance-' + suffix + '-' + group,
          displayName: 'Historical Seedance ' + group + ' ' + suffix })
        if (installations.some(item => item.id === installation.id)) throw Error('Independent synthetic accounts collapsed into one installation')
        installations.push({ id: installation.id, enabled: installation.enabled, displayName: installation.displayName })
        for (const upstreamModel of targets) {
          const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id,
            upstreamModel, displayName: upstreamModel + ' ' + group + ' ' + suffix })
          if (models.some(item => item.modelId === model.id)) throw Error('The disabled counterexample reused an enabled model identity')
          if (model.runtimeReadiness !== 'ready') throw Error('Public official synthetic model was not ready before historical capture: ' + model.reasonCode)
          if (!enabled) await api.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: model.id, enabled: false })
          models.push({ modelId: model.id, upstreamModel, enabled, label: model.displayName,
            providerInstallationId: installation.id })
        }
      }
      const defaultModelId = models.find(model => model.enabled && model.upstreamModel === targets[0]).modelId
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: defaultModelId })
      const managed = await api.listManagedProviderModels(), runtime = await api.listProviderRuntimeCatalog()
      return { models, installations, defaultModelId, managed: managed.filter(model => models.some(item => item.modelId === model.id)), runtime }
    }, TARGET_MODELS, suffix)
    const history = historicalFixtures(config, paths), { raw } = readData(paths)
    const catalog = raw.providerConfigurationV5, identities = catalogIdentity(catalog, value.models.map(model => model.modelId))
    for (const model of value.models) {
      const rawModel = catalog.mediaModelConfigs.find(item => item.id === model.modelId)
      const historical = history.fixtures.find(item => item.upstreamModel === model.upstreamModel)
      verify.deepEqual(rawModel.capabilityValues, expectedCapabilities(historical))
      verify.equal(rawModel.enabled, model.enabled)
      const managed = value.managed.find(item => item.id === model.modelId)
      verify.equal(managed.runtimeReadiness, model.enabled ? 'ready' : 'unavailable')
      if (!model.enabled) verify.equal(managed.reasonCode, 'model_disabled')
    }
    verify.equal(catalog.defaults.defaultVideoModelId, value.defaultModelId)
    Object.assign(state, { models: value.models, installations: value.installations, defaultModelId: value.defaultModelId,
      identities, defaults: structuredClone(catalog.defaults), source: history.source, sourceSha256: history.sourceSha256 })
    readback('seedance-public-seed-admission', { managed: value.managed, runtime: value.runtime })
    return { reason: 'Actual public Main management created two distinct synthetic official accounts, two enabled exact models and two disabled counterparts, with one retained default. No model sync, generation or supplier call.', identities, defaultModelId: value.defaultModelId }
  })
  const witnesses = await run('seedance-public-draft-witness-seed', [], async () => {
    const value = await inspect(async (suffix, defaultModelId) => {
      const api = window.videoTool, chatTitle = 'Seedance old-config Chat ' + suffix, canvasTitle = 'Seedance old-config Canvas ' + suffix
      await api.createWorkspaceItem({ kind: 'chat', title: chatTitle })
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      let session = await api.getSessionState()
      const chat = session.workspaceItems.find(item => item.kind === 'chat' && item.title === chatTitle)
      const canvas = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === canvasTitle)
      if (!chat || !canvas) throw Error('Seedance workspace fixtures did not persist')
      await api.setChatGenerationMode(chat.id, 'video')
      await api.setChatVideoDraft(chat.id, { videoGenerationMode: 'text_only', modelConfigId: defaultModelId,
        resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false,
        returnLastFrame: false, watermark: false, seed: '', outputFormat: 'mp4', composer: {
          videoPrompt: 'Historical Seedance Chat instruction ' + suffix, videoReferences: [],
          imagePrompt: 'Separate image draft witness ' + suffix, image: { modelConfigId: '', providerProfileId: '',
            size: 'auto', aspectRatio: 'smart', resolutionTier: '2k', explicitPixels: false,
            quality: 'auto', outputFormat: 'png', count: 1, references: [] },
        } })
      const graph = await api.getWorkflowForCanvasItem(canvas.id), nodeId = 'seedance-selection-video-' + suffix
      const receipt = await api.applyCanvasCommand({ commandId: 'seedance-selection-canvas-' + suffix,
        workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{
          id: nodeId, type: 'video_generation', position: { x: 360, y: 200 }, data: {
            label: 'Seedance selection ' + suffix, labelMode: 'custom', modelConfigId: '', generationMode: 'text_only',
            prompt: 'Historical Seedance Canvas instruction ' + suffix, duration: 5, resolution: '720p', ratio: '16:9',
            generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, outputFormat: 'mp4',
          },
        }] }] })
      if (!receipt.ok) throw Error('Seedance Canvas fixture was rejected: ' + JSON.stringify(receipt))
      const savedGraph = await api.getWorkflowForCanvasItem(canvas.id)
      const savedNode = savedGraph.nodes.find(node => node.type === 'video_generation' && node.data.label === 'Seedance selection ' + suffix)
      if (!savedNode) throw Error('Seedance Canvas fixture has no acknowledged node identity')
      const created = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Seedance old-config storyboard ' + suffix })
      const bookId = created.book.bookId
      const apply = async operation => {
        const document = await api.getStoryboardBook(bookId)
        const cells = 'cellId' in operation ? document.cells.filter(cell => cell.cellId === operation.cellId) : []
        return api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'seedance-actual-app-fixture', bookId,
          guard: { bookRevision: document.book.revision, structureRevision: document.book.structureRevision, defaultsRevision: document.book.defaultsRevision,
            cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision })) }, operation })
      }
      await apply({ kind: 'insertColumn', column: { title: 'Seedance exact model video', kind: 'video', binding: { kind: 'record_only' }, options: [] } })
      let book = await api.getStoryboardBook(bookId)
      const column = book.columns.find(column => column.title === 'Seedance exact model video')
      const cell = book.cells.find(cell => cell.columnId === column.columnId)
      await apply({ kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'Historical Seedance cell instruction ' + suffix,
        mode: 'text_only', parameters: { resolution: '720p', aspectRatio: '16:9', durationSeconds: 5,
          generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false }, contextSelections: [], mediaSelections: [] } })
      book = await api.getStoryboardBook(bookId)
      await api.setActiveWorkspaceItem(chat.id)
      session = await api.getSessionState()
      return { setup: { chat: { id: chat.id, title: chat.title }, canvas: { id: canvas.id, title: canvas.title }, nodeId: savedNode.id,
        bookId, bookTitle: book.book.title, target: { bookId, rowId: cell.rowId, columnId: column.columnId, cellId: cell.cellId } },
        witnesses: { canvas: savedGraph, book, chat: session.workspaceItems.find(item => item.id === chat.id) },
        videoTasks: await api.listVideoTasks() }
    }, suffix, state.defaultModelId)
    verify.equal(value.witnesses.canvas.nodes.filter(node => node.id === value.setup.nodeId).length, 1)
    verify.equal(value.videoTasks.length, 0, 'Seeding must not create a generation task')
    // Public setup APIs do not impersonate the renderer's workspace state.
    // Reload only this owned window, then use the actual sidebar and leave
    // barrier to let the real composer acknowledge its canonical draft.
    await driver.main(id => { globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(); return true }, driver.getWindowId())
    await until(() => visible('.workspace-item-select'), 'Seed App reloaded its public workspace fixtures')
    await driver.click('.workspace-item-select', [value.setup.chat.title])
    await until(() => inspect(prompt => [...document.querySelectorAll('.dream-composer-dock textarea')]
      .some(element => element.getClientRects().length && element.value === prompt), 'Historical Seedance Chat instruction ' + suffix), 'Actual seed composer restored its saved prompt')
    await driver.click('.workspace-item-select', [value.setup.canvas.title])
    await until(() => visible('.react-flow__pane'), 'Seed Chat leave barrier completed')
    await driver.click('.workspace-item-select', [value.setup.chat.title])
    await until(() => inspect(prompt => [...document.querySelectorAll('.dream-composer-dock textarea')]
      .some(element => element.getClientRects().length && element.value === prompt), 'Historical Seedance Chat instruction ' + suffix), 'Seed Chat remount retained its acknowledged prompt')
    const canonical = await inspect(async setup => {
      const api = window.videoTool, session = await api.getSessionState()
      return { canvas: await api.getWorkflowForCanvasItem(setup.canvas.id), book: await api.getStoryboardBook(setup.bookId),
        chat: session.workspaceItems.find(item => item.id === setup.chat.id) }
    }, value.setup)
    verify.equal(canonical.chat?.videoDraft?.modelConfigId, state.defaultModelId)
    verify.equal(canonical.chat?.videoDraft?.composer?.videoPrompt, 'Historical Seedance Chat instruction ' + suffix)
    verify.equal(canonical.chat?.videoDraft?.composer?.imagePrompt, 'Separate image draft witness ' + suffix)
    value.witnesses = canonical
    Object.assign(state, value)
    state.appProcessId = await driver.main(() => process.pid)
    state.stage = 'seeded'
    readback('seedance-public-seed-draft-witnesses', value)
    return { reason: 'Actual public Main seeded a stable Chat, Canvas video node and saved video-cell draft before normal process exit; no generated history is fabricated.', setup: value.setup, appProcessId: state.appProcessId }
  }, seeded)
  if (!seeded || !witnesses) state.stage = 'seed_failed'
  return state
}

function readExpectation(paths) {
  check(fs.existsSync(paths.expectationFile), 'The historical profile was not prepared before this actual App launch')
  within(fs.realpathSync(paths.profile), fs.realpathSync(paths.expectationFile))
  const expected = readJson(paths.expectationFile)
  check.equal(expected.schemaVersion, 1)
  check(samePath(expected.profile, paths.profile), 'Historical expectations belong to another profile')
  check.equal(expected.modelIds.length, 4)
  return expected
}

async function verifyColdAdmission(context, expected) {
  const { driver, paths, inspect, until, verify, state, run, readback } = context
  return run('seedance-cold-main-exact-migration', ['UX-36', 'UX-37', 'UX-38', 'UX-40'], async () => {
    await until(() => inspect(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'Cold actual App readiness')
    const publicModels = await inspect(async () => ({ managed: await window.videoTool.listManagedProviderModels(), runtime: await window.videoTool.listProviderRuntimeCatalog() }))
    const current = readData(paths), catalog = current.raw.providerConfigurationV5
    verify.deepEqual(catalog, expected.expectedCatalog, 'Cold App migration changed IDs/defaults/user-disabled state/provenance or failed to restore the exact current capability snapshot')
    verify.deepEqual(catalogIdentity(catalog, expected.modelIds), expected.identities)
    verify.equal(current.raw.settings?.defaultVideoModelId, expected.settingsDefaultVideoModelId)
    verify.equal(publicModels.runtime.defaults.video, expected.defaultModelId)
    for (const item of expected.models) {
      const managed = publicModels.managed.find(model => model.id === item.modelId)
      verify(managed, 'Cold App lost a managed model identity')
      verify.equal(managed.enabled, item.enabled); verify.equal(managed.upstreamModel, item.upstreamModel)
      verify.equal(managed.isDefault, item.modelId === expected.defaultModelId)
      const runtime = publicModels.runtime.models.find(model => model.modelConfigId === item.modelId)
      if (item.enabled) {
        verify.equal(managed.runtimeReadiness, 'ready'); verify.equal(managed.availability, 'available')
        verify(runtime && runtime.mediaKind === 'video', 'Cold App omitted a ready historical video model')
        verify.equal(runtime.readiness, 'ready'); verify.equal(runtime.surfaces.chat, 'ready'); verify.equal(runtime.surfaces.canvas, 'ready')
        verify.equal(runtime.capabilities.operations.text_only, 'ready')
        verify.equal(runtime.capabilities.operations.first_frame, 'ready')
        verify.equal(runtime.capabilities.operations.first_last_frame, 'ready')
        verify.equal(runtime.capabilities.operations.last_frame, 'unsupported', 'Output tail support was confused with unsupported tail-only input')
      } else {
        verify.equal(managed.runtimeReadiness, 'unavailable'); verify.equal(managed.reasonCode, 'model_disabled')
        // Surface implementation metadata is independent of model enablement.
        // Admission must remain unavailable; each actual picker below also
        // proves the disabled configuration cannot be chosen.
        if (runtime) verify.equal(runtime.readiness, 'unavailable')
      }
    }
    const appProcessId = await driver.main(() => process.pid)
    verify.notEqual(appProcessId, expected.seedAppProcessId, 'The historical data was not admitted by a new App process')
    state.coldAdmission = { appProcessId, seedAppProcessId: expected.seedAppProcessId,
      actualCatalogSha256: sha256(JSON.stringify(catalog)), expectedCatalogSha256: expected.expectedCatalogSha256,
      currentDataSha256: current.hash, identities: expected.identities, defaultModelId: expected.defaultModelId }
    readback('seedance-cold-main-admission', { ...state.coldAdmission, publicModels })
    return { reason: 'A normally seeded App exited; a new actual App migrated all four exact revision-two rows. Complete catalog identity, default and disabled counterparts are preserved; Main publicly admits both enabled models for Chat and Canvas with strict operation availability.', ...state.coldAdmission }
  })
}

async function chooseExactModel(context, trigger, modelId, disabledIds) {
  const { driver, inspect, until, verify } = context
  await driver.click(trigger)
  await until(() => inspect(() => [...document.querySelectorAll('.media-composer__menu--model [role="listbox"]')].some(element => element.getClientRects().length)), 'Actual model chooser')
  const availability = await inspect(ids => ids.map(id => {
    const options = [...document.querySelectorAll('.media-composer__menu--model .select-menu-option')]
      .filter(element => element.dataset.value === id && element.getClientRects().length)
    return { modelId: id, options: options.map(element => ({ disabled: element.disabled, ariaDisabled: element.getAttribute('aria-disabled') })) }
  }), [modelId, ...disabledIds])
  verify.equal(availability[0].options.length, 1, 'Exact enabled model is absent or duplicated in the native chooser')
  verify.equal(availability[0].options[0].disabled, false)
  for (const item of availability.slice(1)) verify(item.options.every(option => option.disabled || option.ariaDisabled === 'true'), 'A user-disabled model became an enabled picker action')
  await driver.click('.media-composer__menu--model .select-menu-option[data-value=' + JSON.stringify(modelId) + ']')
  await until(() => inspect((selector, id) => document.querySelector(selector)?.getAttribute('data-value') === id, trigger, modelId), 'Picker retained the original modelConfigId')
  return availability
}

/** Chat may encode its visual selection value; permanent identity is verified
 * only from Main's saved videoDraft after a native click on this unique label. */
async function chooseChatModel(context, expected, item) {
  const { driver, inspect, until, verify } = context
  const trigger = '.dream-composer-dock .media-composer__model .select-menu-button'
  const runtime = await inspect(() => window.videoTool.listProviderRuntimeCatalog())
  const label = runtime.models.find(model => model.modelConfigId === item.modelId)?.display.modelLabel
  verify(typeof label === 'string' && label.includes(item.label), 'The synthetic Chat model needs its unique public label')
  await driver.click(trigger)
  const observed = await until(() => inspect((label, disabled) => {
    const all = [...document.querySelectorAll('.media-composer__menu--model .select-menu-option')]
      .filter(element => element.getClientRects().length)
    const matches = all.filter(element => element.textContent.includes(label))
    if (!all.length || !matches.length) return null
    const enabled = all.filter(element => !element.disabled), selected = matches[0]
    return { matches: matches.length, index: enabled.indexOf(selected), value: selected.getAttribute('data-value'),
      disabled: selected.disabled, text: selected.textContent.trim(), disabledCounterparts: disabled.map(item => ({
        modelId: item.modelId, matches: all.filter(element => element.getAttribute('data-value') === item.modelId || element.textContent.includes(item.label))
          .map(element => ({ disabled: element.disabled, ariaDisabled: element.getAttribute('aria-disabled') })),
      })) }
  }, label, expected.models.filter(model => !model.enabled)), 'Unique historical model label in the actual Chat listbox')
  verify.equal(observed.matches, 1); verify.equal(observed.disabled, false); verify(observed.index >= 0)
  for (const counterpart of observed.disabledCounterparts)
    verify(counterpart.matches.every(option => option.disabled || option.ariaDisabled === 'true'), 'A disabled historical model became a Chat action')
  await driver.click('.media-composer__menu--model .select-menu-option', undefined, observed.index)
  await until(() => inspect((selector, value) => document.querySelector(selector)?.getAttribute('data-value') === value, trigger, observed.value), 'Chat retained the natively selected option value')
  return observed
}

async function selectChatModels(context, expected, admitted) {
  const { driver, inspect, until, verify, state, run, visible, clickName, readback } = context
  const setup = expected.setup, trigger = '.dream-composer-dock .media-composer__model .select-menu-button'
  const getChat = () => inspect(async id => (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id), setup.chat.id)
  const openChat = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.chat.title]))
      await clickName('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
    await driver.click('.workspace-item-select', [setup.chat.title])
    await until(async () => await visible(trigger) && (await getChat())?.generationMode === 'video', 'Actual saved Chat video composer')
  }
  const opened = await run('seedance-chat-open-saved-draft', ['UX-37'], async () => {
    await openChat()
    const chat = await getChat()
    verify.equal(chat.id, setup.chat.id); verify.equal(chat.kind, 'chat')
    verify.equal(chat.videoDraft.videoGenerationMode, 'text_only')
    return { reason: 'Native workspace navigation opened the same persisted Chat video draft after historical migration.', workspaceItemId: chat.id }
  }, admitted)
  for (const item of expected.models.filter(model => model.enabled).slice().reverse()) {
    await run('seedance-chat-select-' + (item.upstreamModel === TARGET_MODELS[0] ? '15' : '25'), ['UX-37'], async () => {
      await openChat()
      const before = await getChat(), options = await chooseChatModel(context, expected, item)
      const prompt = 'Cold App Chat exact model: ' + item.upstreamModel
      await driver.click('.dream-composer-dock textarea')
      await driver.key('A', ['control']); await driver.paste(prompt)
      const control = await until(() => inspect(() => {
        const button = document.querySelector('.dream-composer-dock .media-composer__send[data-action="run"]')
        return button?.getClientRects().length ? { disabled: button.disabled, title: button.getAttribute('title') } : null
      }), 'Actual Chat submit affordance')
      verify.equal(control.disabled, false, 'The migrated model still cannot prepare the complete Chat text-only draft')
      await driver.key('S', ['control'])
      // A native workspace change invokes useChatDraftPersistence's pending
      // save barrier. It also proves a local dropdown label is not mistaken
      // for an acknowledged Main model selection.
      await driver.click('.workspace-item-select', [setup.canvas.title])
      await until(() => visible('.react-flow__pane'), 'Chat save barrier before leaving the host')
      const saved = await until(async () => {
        const chat = await getChat()
        return chat?.videoDraft?.modelConfigId === item.modelId && chat.videoDraft.composer?.videoPrompt === prompt &&
          chat.videoDraftRevision > (before.videoDraftRevision || 0) ? chat : null
      }, 'Main acknowledged Chat exact identity, prompt and draft revision')
      verify.equal(saved.videoDraft.videoGenerationMode, 'text_only')
      verify.deepEqual(saved.taskIds, before.taskIds, 'Selecting a model changed Chat generation history')
      verify.deepEqual(saved.videoDraft.composer.image, before.videoDraft.composer.image, 'Video choice changed the separate image draft')
      verify.equal(saved.videoDraft.composer.imagePrompt, before.videoDraft.composer.imagePrompt)
      verify.deepEqual(saved.videoDraft.composer.videoReferences, before.videoDraft.composer.videoReferences)
      const runtime = await inspect(id => window.videoTool.listProviderRuntimeCatalog().then(catalog => catalog.models.find(model => model.modelConfigId === id)), item.modelId)
      verify.equal(runtime?.readiness, 'ready'); verify.equal(runtime?.surfaces.chat, 'ready')
      verify.equal(runtime?.capabilities.operations.text_only, 'ready')
      state.chatSelection = { workspaceItemId: setup.chat.id, modelConfigId: item.modelId, prompt }
      readback('seedance-chat-native-' + item.modelId, { chat: saved, runtime, options, control })
      await openChat()
      await until(() => inspect(prompt => [...document.querySelectorAll('.dream-composer-dock textarea')]
        .some(element => element.getClientRects().length && element.value === prompt), prompt), 'Native Chat remount restored the acknowledged prompt')
      return { reason: 'A native unique-label model choice and typed prompt crossed the real workspace save barrier. Main retained the exact original modelConfigId, separate image draft and history, and publicly admits the selected model for Chat. No generation was requested.', modelConfigId: item.modelId, draftRevision: saved.videoDraftRevision, options, control,
        capture: await driver.capture('seedance-chat-' + item.upstreamModel) }
    }, opened)
  }
  return opened
}

async function selectCanvasModels(context, expected, admitted) {
  const { driver, inspect, until, verify, state, run, visible, clickName, readback } = context
  const setup = expected.setup, composer = '.canvas-node-composer[data-node-id=' + JSON.stringify(setup.nodeId) + ']'
  const readCanvas = () => inspect(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const opened = await run('seedance-canvas-open-saved-video-node', ['UX-37'], async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.canvas.title]))
      await clickName('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
    await driver.click('.workspace-item-select', [setup.canvas.title])
    await until(() => visible('.react-flow__pane'), 'Seedance Canvas mounted')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await driver.click('.react-flow__node[data-id=' + JSON.stringify(setup.nodeId) + ']')
    await until(() => visible(composer), 'Saved video node opened its actual composer')
    const before = await readCanvas()
    verify.equal(before.nodes.find(node => node.id === setup.nodeId)?.type, 'video_generation')
    return { reason: 'Native sidebar and saved-node clicks opened the existing Canvas video composer after historical migration.', nodeId: setup.nodeId }
  }, admitted)
  const disabledIds = expected.models.filter(model => !model.enabled).map(model => model.modelId)
  for (const item of expected.models.filter(model => model.enabled).slice().reverse()) {
    await run('seedance-canvas-select-' + (item.upstreamModel === TARGET_MODELS[0] ? '15' : '25'), ['UX-37'], async () => {
      if (!await visible(composer)) {
        await driver.click('.react-flow__node[data-id=' + JSON.stringify(setup.nodeId) + ']')
        await until(() => visible(composer), 'Reopened exact Canvas node composer')
      }
      const before = await readCanvas(), prior = before.nodes.find(node => node.id === setup.nodeId)
      const options = await chooseExactModel(context, composer + ' .media-composer__model .select-menu-button', item.modelId, disabledIds)
      const runControl = await until(() => inspect(selector => {
        const control = document.querySelector(selector + ' .media-composer__send[data-action="run"]')
        return control && control.getClientRects().length ? { disabled: control.disabled, reason: control.getAttribute('title') } : null
      }, composer), 'Canvas generation affordance for the selected model')
      verify.equal(runControl.disabled, false, 'The actual Canvas still refuses a complete supported text-only draft')
      // Escape leaves the composer; Ctrl+S uses the actual workspace save path.
      // No native Generate action or supplier request is used in this package.
      await driver.key('Escape'); await driver.key('S', ['control'])
      const saved = await until(async () => {
        const graph = await readCanvas(), node = graph.nodes.find(node => node.id === setup.nodeId)
        return node?.data.modelConfigId === item.modelId ? { graph, node } : null
      }, 'Main acknowledged the exact Canvas modelConfigId')
      verify.equal(saved.node.type, 'video_generation'); verify.equal(saved.node.data.prompt, prior.data.prompt)
      verify.equal(saved.node.data.generationMode, 'text_only')
      verify.deepEqual(saved.graph.edges, before.edges, 'A model selection changed unrelated graph bindings')
      const runtime = await inspect(id => window.videoTool.listProviderRuntimeCatalog().then(catalog => catalog.models.find(model => model.modelConfigId === id)), item.modelId)
      verify.equal(runtime?.readiness, 'ready'); verify.equal(runtime?.surfaces.canvas, 'ready')
      state.canvasSelection = { nodeId: setup.nodeId, modelConfigId: item.modelId }
      readback('seedance-canvas-native-' + item.modelId, { node: saved.node, runtime, options, runControl })
      return { reason: 'Native model choice retained the original configuration ID in Main, left graph/media ownership intact and enabled the supported draft. Disabled counterparts were absent or disabled.', modelConfigId: item.modelId, options, runControl, capture: await driver.capture('seedance-canvas-' + item.upstreamModel) }
    }, opened)
  }
  return opened
}

async function selectStoryboardModels(context, expected, admitted) {
  const { driver, inspect, until, verify, state, run, visible, clickName, readback } = context
  const setup = expected.setup, target = setup.target
  const getBook = () => inspect(id => window.videoTool.getStoryboardBook(id), target.bookId)
  const opened = await run('seedance-storyboard-open-saved-video-cell', ['UX-37'], async () => {
    await driver.key('Escape'); await driver.key('Escape')
    await clickName('.nav-list button', ['分镜本', 'Storyboards'])
    if (await visible('.storyboard-table-main')) await clickName('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
    const book = await until(() => inspect(title => {
      const elements = [...document.querySelectorAll('.storyboard-book-open')].filter(element => element.getClientRects().length && !element.disabled)
      const index = elements.findIndex(element => element.querySelector('h2')?.textContent.trim() === title)
      return index < 0 ? null : { index }
    }, setup.bookTitle), 'Saved Seedance storyboard in the actual catalogue')
    await driver.click('.storyboard-book-open', undefined, book.index)
    await until(() => visible('.storyboard-table-main [role="grid"]'), 'Saved storyboard grid mounted')
    await driver.click('.storyboard-table-main [data-grid-address=' + JSON.stringify(target.cellId) + '] .storyboard-media-cell')
    await until(() => visible('.storyboard-cell-composer .media-composer__model .select-menu-button'), 'Saved video cell composer opened')
    return { reason: 'Actual navigation and cell clicks opened the same saved book/row/column/cell after the process restart.', target }
  }, admitted)
  const disabledIds = expected.models.filter(model => !model.enabled).map(model => model.modelId)
  for (const item of expected.models.filter(model => model.enabled).slice().reverse()) {
    await run('seedance-storyboard-select-preflight-' + (item.upstreamModel === TARGET_MODELS[0] ? '15' : '25'), ['UX-37', 'UX-39'], async () => {
      if (!await visible('.storyboard-cell-composer .media-composer__model .select-menu-button')) {
        await driver.click('.storyboard-table-main [data-grid-address=' + JSON.stringify(target.cellId) + '] .storyboard-media-cell')
        await until(() => visible('.storyboard-cell-composer .media-composer__model .select-menu-button'), 'Reopened exact Storyboard video-cell composer')
      }
      const before = await getBook(), original = before.cells.find(cell => cell.cellId === target.cellId)
      const options = await chooseExactModel(context, '.storyboard-cell-composer .media-composer__model .select-menu-button', item.modelId, disabledIds)
      const prompt = 'Cold App exact-model preflight: ' + item.upstreamModel
      const textarea = '.storyboard-cell-composer textarea[aria-label="单元格生成提示词"],.storyboard-cell-composer textarea[aria-label="Cell generation prompt"]'
      await driver.click(textarea); await driver.key('A', ['control']); await driver.paste(prompt); await driver.key('S', ['control'])
      const saved = await until(async () => {
        const book = await getBook(), cell = book.cells.find(cell => cell.cellId === target.cellId)
        return cell?.draft.modelConfigId === item.modelId && cell.draft.prompt === prompt && cell.draftRevision > original.draftRevision ? cell : null
      }, 'Main acknowledged native cell model/prompt before strict preview')
      verify.deepEqual(saved.value, original.value, 'Choosing a model or editing the generation prompt replaced the cell result/body')
      verify.deepEqual(saved.draft.parameters, original.draft.parameters)
      const preview = await inspect(target => window.videoTool.previewStoryboardCellGeneration(target), target)
      verify(typeof preview.contextToken === 'string' && preview.contextToken.length > 0, 'Main did not produce a validated immutable preview token')
      verify(!preview.diagnostics.some(diagnostic => diagnostic.severity === 'error'), 'Main rejected the migrated exact model/draft')
      const generations = await inspect(target => window.videoTool.listStoryboardCellGenerations(target), target)
      verify.equal(generations.length, 0, 'A preflight created an unexpected generation')
      state.storyboardSelection = { target, modelConfigId: item.modelId, prompt, contextToken: preview.contextToken }
      readback('seedance-storyboard-native-' + item.modelId, { cell: saved, preview, options })
      return { reason: 'Native exact-ID choice and prompt typing were saved through Main before the strict real Storyboard video factory returned a preview token. No run, upload or supplier request was created.', modelConfigId: item.modelId, draftRevision: saved.draftRevision, preview, options, capture: await driver.capture('seedance-storyboard-' + item.upstreamModel) }
    }, opened)
  }
  return opened
}

async function currentWitnesses(context, setup) {
  return context.inspect(async setup => {
    const api = window.videoTool, session = await api.getSessionState()
    return { canvas: await api.getWorkflowForCanvasItem(setup.canvas.id), book: await api.getStoryboardBook(setup.bookId),
      chat: session.workspaceItems.find(item => item.id === setup.chat.id) }
  }, setup)
}

async function verifyColdWitnesses(context, expected, admitted) {
  const { verify, run, readback } = context
  return run('seedance-cold-original-draft-ownership', ['UX-37', 'UX-38'], async () => {
    const current = await currentWitnesses(context, expected.setup)
    verify.deepEqual(current, expected.witnesses, 'Cold migration changed the previously acknowledged Chat draft, Canvas node or Storyboard book/row/cell')
    readback('seedance-cold-original-witnesses', current)
    return { reason: 'Before any model selection, the new App returned the seed process’s complete saved Chat, Canvas and Storyboard documents with the same identities, prompts and separate drafts. These synthetic hosts contain no fabricated generation history.', setup: expected.setup }
  }, admitted)
}

async function verifyNoSubmission(context, setup) {
  const { driver, config, paths, inspect, verify, run, readback } = context
  return run('seedance-no-generation-or-provider-request', [], async () => {
    const tasks = await inspect(() => window.videoTool.listVideoTasks())
    verify.equal(tasks.length, 0, 'Selection/preflight unexpectedly submitted a video task')
    if (setup) {
      const generations = await inspect(target => window.videoTool.listStoryboardCellGenerations(target), setup.target)
      verify.equal(generations.length, 0, 'Preview unexpectedly created a Storyboard generation')
      const runs = await inspect(async setup => {
        const graph = await window.videoTool.getWorkflowForCanvasItem(setup.canvas.id)
        return window.videoTool.listWorkflowRuns(graph.id, setup.nodeId)
      }, setup)
      verify.equal(runs.length, 0, 'Canvas selection unexpectedly submitted a run')
    }
    const requestLog = within(config.output, config.requestLog)
    const lines = fs.existsSync(requestLog) ? fs.readFileSync(requestLog, 'utf8').split(/\r?\n/).filter(Boolean) : []
    verify.equal(lines.length, 0, 'This no-generation package unexpectedly called even the synthetic provider transport')
    const network = await driver.main(() => globalThis.__mediaInAppAudit.network)
    verify.deepEqual(network, [], 'Unexpected App HTTP was observed')
    const detail = { reason: 'Current App public task/run history, this phase’s synthetic request log and the driver’s network monitor confirm that model selection and Storyboard preview created no generation, upload or provider request.',
      profile: paths.profile, taskCount: tasks.length, syntheticProviderRequestCount: lines.length, network,
      realProviders: 'Unrun', nativeWindowsIme: 'Unrun', nativeWindowsDpi: 'Unrun', credentialVaultReadByHelper: false }
    readback('seedance-no-request', detail)
    return detail
  })
}

/**
 * The root runner owns both launches and shutdown. Hooks:
 *   phase=seedance_seed -> runSeedanceCases, quit normally, persist report.
 *   phase=seedance -> prepareSeedanceProfile(config, prior) BEFORE spawn,
 *                     then runSeedanceCases in the new actual App process.
 * An optional third normal launch calls verifySeedanceColdReopen with the
 * completed selection report, without invoking preparation again.
 */
async function runSeedanceCases(options) {
  const context = auditContext(options), { config, paths, state, run, verify, readback } = context
  if (config.phase === 'seedance_seed') {
    await seedThroughActualApp(context)
    await verifyNoSubmission(context, state.setup)
    if (state.cases.some(row => row.status !== 'Passed')) state.stage = 'seed_failed'
    return state
  }
  verify.equal(config.phase, 'seedance', 'Seedance cases require an explicit isolated seed or cold-migration phase')
  const expected = readExpectation(paths)
  state.models = expected.models; state.setup = expected.setup
  const admitted = await verifyColdAdmission(context, expected)
  await verifyColdWitnesses(context, expected, admitted)
  // A failure in one host remains a failed case; the other hosts continue.
  await selectChatModels(context, expected, admitted)
  await selectCanvasModels(context, expected, admitted)
  await selectStoryboardModels(context, expected, admitted)
  await run('seedance-final-owned-draft-snapshot', ['UX-38', 'UX-40'], async () => {
    await context.driver.key('Escape'); await context.driver.key('S', ['control'])
    const current = readData(paths)
    verify.deepEqual(current.raw.providerConfigurationV5, expected.expectedCatalog, 'Selecting models changed catalog identity, global default or disabled intent')
    state.coldExpected = { schemaVersion: 1, profile: paths.profile,
      appProcessId: await context.driver.main(() => process.pid), setup: expected.setup,
      catalog: structuredClone(current.raw.providerConfigurationV5), witnesses: await currentWitnesses(context, expected.setup),
      ...(current.raw.settings?.defaultVideoModelId === undefined ? {} : { settingsDefaultVideoModelId: current.raw.settings.defaultVideoModelId }) }
    readback('seedance-final-cold-expectation', state.coldExpected)
    return { reason: 'Main’s final acknowledged catalog and host documents were captured for an independent normal process restart; this snapshot capture itself does not claim that restart passed.',
      modelIds: expected.modelIds, defaultModelId: expected.defaultModelId, secondColdReopen: 'Unrun' }
  }, admitted)
  await verifyNoSubmission(context, expected.setup)
  state.stage = state.cases.every(row => row.status === 'Passed') ? 'verified' : 'verification_failed'
  return state
}

/** Optional root-owned cold phase; never rewrites or downgrades a catalog. */
async function verifySeedanceColdReopen(options) {
  const context = auditContext(options), { driver, paths, verify, state, run, readback } = context
  const prior = options.prior, expected = prior?.seedance?.coldExpected
  verify(prior?.status === 'Passed' && prior?.seedance?.stage === 'verified' && expected, 'Second Seedance cold check requires a fully passed selection report')
  verify.equal(prior.childExitCode, 0)
  verify.equal(prior.termination, 'Graceful quit of this runner child')
  verify(samePath(prior.profile, paths.profile) && samePath(expected.profile, paths.profile))
  state.models = prior.seedance.models; state.setup = expected.setup
  await run('seedance-second-cold-app-idempotency', ['UX-37', 'UX-38', 'UX-40'], async () => {
    const processId = await driver.main(() => process.pid)
    verify.notEqual(processId, expected.appProcessId, 'Second cold verification reused the earlier App process')
    const current = readData(paths), witnesses = await currentWitnesses(context, expected.setup)
    verify.deepEqual(current.raw.providerConfigurationV5, expected.catalog)
    verify.equal(current.raw.settings?.defaultVideoModelId, expected.settingsDefaultVideoModelId)
    verify.deepEqual(witnesses, expected.witnesses, 'The second actual process changed the acknowledged native model selections or drafts')
    const historical = readExpectation(paths)
    verify.deepEqual(current.raw.providerConfigurationV5, historical.expectedCatalog)
    const managed = await context.inspect(() => window.videoTool.listManagedProviderModels())
    for (const item of historical.models) {
      const row = managed.find(model => model.id === item.modelId)
      verify(row); verify.equal(row.enabled, item.enabled)
      verify.equal(row.runtimeReadiness, item.enabled ? 'ready' : 'unavailable')
      if (!item.enabled) verify.equal(row.reasonCode, 'model_disabled')
      verify.equal(row.isDefault, item.modelId === historical.defaultModelId)
    }
    state.coldExpected = { ...expected, appProcessId: processId, witnesses }
    readback('seedance-second-cold-main', { processId, priorProcessId: expected.appProcessId,
      catalogSha256: sha256(JSON.stringify(current.raw.providerConfigurationV5)), managed, witnesses })
    return { reason: 'A second normally launched actual App returned the complete identical catalog and all three saved native selections/drafts. Enabled, default and disabled model identities remain unchanged; no historical data preparation ran on this launch.', processId, priorProcessId: expected.appProcessId }
  })
  await verifyNoSubmission(context, expected.setup)
  state.stage = state.cases.every(row => row.status === 'Passed') ? 'cold_verified' : 'verification_failed'
  return state
}

module.exports = { prepareSeedanceProfile, runSeedanceCases, verifySeedanceColdReopen }
