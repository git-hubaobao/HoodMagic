'use strict'

// The parent exclusively owns the actual packaged App, its profile and model.
// This helper uses public controls/APIs only. Main imports/prepares real local
// fixture originals. No DOM/store seeding, replacement DTO/bridge, CSS/src edit,
// HTTP substitute, fulfilled image body, provider setup or media generation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const clone = value => JSON.parse(JSON.stringify(value))
const hash = value => createHash('sha256').update(value).digest('hex')
const button = (p, name) => p.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const box = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const readSession = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)
const readGates = async (t, projectId) => (await t.api({ type: 'effectGates', projectId, includeResolved: true })).result

function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  for (const [base, candidate] of [[evidence, output], [path.join(root, 'tmp/creative-runtime'), profile]]) {
    const relative = path.relative(base, candidate)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only the task-owned output/profile.')
  }
  return { output, profile, checkpoint: path.join(output, 'late-media-original-checkpoint.jsonl') }
}
function append(t, state, stage, values = {}) {
  Object.assign(state, values, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
}
function load(t) {
  const f = locations(t), rows = fs.readFileSync(f.checkpoint, 'utf8').trim().split(/\r?\n/u)
  assert(rows[0], 'A reserved empty attempt cannot submit a replacement input.')
  const state = JSON.parse(rows.at(-1)); assert.equal(state.profile, f.profile)
  return state
}
function fixtureFiles(t) {
  return [...(t.media.references ?? []), ...(t.media.media?.image ? [t.media.media.image] : [])].map(fact => {
    assert(fact.file && fact.sha256 && fact.mimeType === 'image/png', 'Reuse only the existing PNG fixture facts.')
    const file = path.resolve(fact.file), relative = path.relative(path.join(root, 'tmp/creative-runtime'), file)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative))
    const bytes = fs.readFileSync(file)
    assert.equal(hash(bytes), fact.sha256); assert.equal(bytes.length, fact.bytes)
    return { file, name: path.basename(file), sha256: fact.sha256, bytes: fact.bytes }
  })
}
async function originalBytes(t, url) {
  assert(/^hoodmagic-(?:image|workbench):\/\//u.test(url), 'Read only the real Main-controlled original URL.')
  // Chromium's image scheme is intentionally not a fetch() capability. Read
  // the exact production record and owned immutable original without changing
  // the URL/response, then independently decode that original through Main's
  // real image protocol. Do not replace a failed earlier fetch observation.
  const f = locations(t), parsed = new URL(url), dataDirectory = path.join(f.profile, 'video-tool')
  assert(!parsed.username && !parsed.password && !parsed.port && !parsed.search && !parsed.hash && !parsed.pathname.includes('%'))
  const id = parsed.pathname.slice(1), database = path.join(dataDirectory, 'generation-storage/generation-runtime.sqlite')
  const db = new DatabaseSync(database, { readOnly: true })
  let record, file, productionMetadata
  try {
    db.exec('PRAGMA busy_timeout=2000')
    if (parsed.hostname === 'workbench' && parsed.protocol === 'hoodmagic-image:' || parsed.hostname === 'content' && parsed.protocol === 'hoodmagic-workbench:') {
      assert(/^[a-f0-9]{64}\.png$/u.test(id), 'Only the exact existing managed PNG is in scope.')
      record = db.prepare('SELECT id,content_hash,mime_type,content_kind,relative_path,size_bytes,original_name,created_at FROM workbench_managed_content WHERE id=?').get(id)
      assert(record && record.id === id && record.relative_path === 'blobs/' + id && record.content_hash === id.slice(0, 64))
      file = path.join(dataDirectory, 'workbench', record.relative_path)
      productionMetadata = { source: 'workbench_managed_content', database, ...record }
    } else {
      assert(parsed.protocol === 'hoodmagic-image:' && parsed.hostname === 'artifact' && /^artifact-[a-f0-9]{32}$/u.test(id), 'Only this actual native prepared asset is in scope.')
      const dataFile = path.join(dataDirectory, 'data.json'), data = JSON.parse(fs.readFileSync(dataFile, 'utf8'))
      const asset = data.assetCache?.items?.find(row => row.id === id)
      assert(asset && asset.assetType === 'Image' && asset.libraryKind === 'local' && asset.status === 'Active')
      assert.equal(asset.mimeType, 'image/png'); assert(/^[a-f0-9]{64}$/u.test(asset.contentHash))
      assert.equal(path.resolve(asset.localFilePath), path.join(dataDirectory, 'local-assets', id + '.png'))
      record = db.prepare('SELECT id,content_hash,mime_type,content_kind,relative_path,size_bytes,original_name,created_at FROM workbench_managed_content WHERE id=?').get(asset.contentHash + '.png')
      assert(record && record.content_hash === asset.contentHash && record.size_bytes === asset.sizeBytes && record.relative_path === 'blobs/' + record.id)
      file = asset.localFilePath
      productionMetadata = { source: 'actual-native-asset-and-managed-content', dataFile, database, asset: { id: asset.id, assetType: asset.assetType, libraryKind: asset.libraryKind, localFilePath: asset.localFilePath, contentHash: asset.contentHash, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes, librarySelection: asset.librarySelection }, content: record }
    }
  } finally { db.close() }
  assert.equal(record.content_kind, 'image'); assert.equal(record.mime_type, 'image/png')
  assert(Number.isSafeInteger(record.size_bytes) && record.size_bytes > 24 && record.size_bytes <= 2 * 1024 * 1024)
  const canonical = fs.realpathSync(file), canonicalProfile = fs.realpathSync(f.profile), relative = path.relative(canonicalProfile, canonical)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative) && !fs.lstatSync(file).isSymbolicLink(), 'Read only the original inside this isolated owning profile.')
  const info = fs.statSync(canonical); assert(info.isFile()); assert.equal(info.size, record.size_bytes)
  const bytes = fs.readFileSync(canonical)
  assert.equal(bytes.length, record.size_bytes); assert.equal(hash(bytes), record.content_hash)
  assert(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR')
  const png = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  const decoded = await t.s.page.evaluate(url => new Promise((resolve, reject) => {
    const image = new Image(), timer = setTimeout(() => reject(Error('Actual native original image decode timed out.')), 10000)
    image.onload = () => { clearTimeout(timer); resolve({ src: image.currentSrc || image.src, complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight }) }
    image.onerror = () => { clearTimeout(timer); reject(Error('Actual Main-controlled original image decode failed.')) }
    image.src = url
  }), url)
  assert.equal(decoded.src, url); assert(decoded.complete); assert.equal(decoded.naturalWidth, png.width); assert.equal(decoded.naturalHeight, png.height)
  return { sha256: hash(bytes), bytes: bytes.length, file: canonical, productionMetadata, png, decoded, method: 'read-only-owning-production-metadata-and-owned-original-sha256-plus-real-native-image-decode', readerVersion: 2 }
}
async function findReference(t, state) {
  const refs = (await t.api({ type: 'inputReferences', projectId: state.projectId })).result
  const names = new Set(state.fixtures.map(fact => fact.name)), allowed = new Set(state.fixtures.map(fact => fact.sha256))
  for (const ref of refs.filter(ref => ref.kind === 'library_entry' && ref.contentKind === 'image' && names.has(ref.label))) {
    const preview = (await t.api({ type: 'inputReferencePreview', projectId: state.projectId, sessionId: state.sessionId ?? state.anchorSessionId, reference: ref })).result
    if (preview?.state !== 'available' || !preview.mediaUrl) continue
    const original = await originalBytes(t, preview.mediaUrl)
    if (allowed.has(original.sha256)) return { reference: ref, original, preview }
  }
  return null
}
async function inspect(t) {
  const f = locations(t), identity = t.identity ?? t.report.identity, exists = fs.existsSync(f.checkpoint)
  const state = exists ? load(t) : { projectId: identity.projectId, anchorSessionId: identity.sessionId, sessionId: null, profile: f.profile, fixtures: fixtureFiles(t) }
  const source = await findReference(t, state), snapshot = await t.s.snapshot()
  const imageRefs = snapshot.sessions.filter(row => row.projectId === state.projectId).flatMap(row => (row.value.messages ?? []).filter(message => message.role === 'assistant').flatMap(message => (message.refs ?? []).filter(ref => ['asset', 'library_entry', 'generation_run', 'image_task'].includes(ref.kind)).map(ref => ({ sessionId: row.id, messageId: message.id, turnId: message.turnId, ref }))))
  const result = { status: 'Passed', scope: 'read-only-feasibility-inspection', scenarioStatus: state.status ?? 'Unrun', profile: f.profile, projectId: state.projectId,
    existingAttempt: exists, checkpoint: exists ? f.checkpoint : null, state: exists ? state : null, fixtureFacts: state.fixtures, reusableReference: source, actualAssistantCandidates: imageRefs,
    directoryGrants: (await t.api({ type: 'directoryGrants', projectId: state.projectId })).result,
    boundary: 'Public metadata/preview reads and exact existing local PNG hash checks only. No import, New chat, Send, model route, App/process or original outcome changes. Candidate refs alone do not establish an image-bearing card.' }
  const file = path.join(f.output, `late-media-readonly-inspection-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  return { ...result, file }
}
function manifest(body) {
  const text = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.text ?? '').join('\n') : ''
  for (const message of [...(body.messages ?? body.input ?? [])].reverse()) if (message.role === 'user') {
    for (const line of text(message.content).split(/\r?\n/u).reverse()) if (line.startsWith('{"fullManifest":')) return JSON.parse(line).context
  }
  return undefined
}
async function sendOnce(t, state, text) {
  assert(!(state.inputs ?? []).some(row => row.text === text), 'Never send this original input twice.')
  ;(state.inputs ??= []).push({ text, sendAttempted: true }); append(t, state, 'before-one-original-visible-send')
  await box(t).fill(text); await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send this exact independent local-media goal once')
  const message = await waitFor(async () => (await readSession(t, state.sessionId)).value.messages.find(row => row.role === 'user' && row.text === text), 'one original media/history admission', 20000)
  Object.assign(state.inputs.at(-1), { messageId: message.id, turnId: message.turnId }); append(t, state, 'original-input-identity-recorded')
  await waitFor(async () => {
    const ready = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result
    if (['failed', 'failed_before_submit', 'reconciliation_required'].includes(ready.run.state)) throw Error(JSON.stringify(ready.run))
    return ready.run.turnId === message.turnId && ready.run.state === 'completed'
  }, 'the same original input completes', 60000)
  state.inputs.at(-1).completed = true; append(t, state, 'same-original-input-completed')
  return message
}
async function finishPreparation(t, state) {
  assert(!state.assistantGoalAttempted, 'A prior attempted goal may only be inspected; never resend it.')
  const source = await findReference(t, state)
  if (!source) { append(t, state, 'awaiting-actual-native-fixture-import', { status: 'Unrun', reason: 'The actual native picker has not produced an authorized fixture PNG reference.' }); return { status: 'Unrun', stage: state.stage, fixtures: state.fixtures } }
  state.source = source
  const actual = await readSession(t, state.sessionId)
  if (!(actual.value.draftContext ?? []).some(ref => ref.kind === 'library_entry' && ref.id === source.reference.id)) {
    await t.s.click(button(composer(t), /^(添加|Add)$/u), 'open the production attachment menu')
    await t.s.click(t.s.page.getByRole('menuitem', { name: /^(选择素材|Choose assets)$/u, exact: true }), 'browse actual imported originals')
    await t.s.click(t.s.page.locator(`[data-add-reference][data-reference-id="${source.reference.id}"]`), 'attach the exact hash-verified existing local PNG')
  }
  await waitFor(async () => (await readSession(t, state.sessionId)).value.draftContext?.some(ref => ref.kind === 'library_entry' && ref.id === source.reference.id), 'actual native attachment draft persisted')
  const prior = t.ux.selectCalls
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const { createRuntimeDiscoveryFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-runtime-discovery-fixture.mjs')).href)
  const discovery = createRuntimeDiscoveryFixture(), driver = { pending: null, prepared: false, prior }
  const router = async context => {
    const envelope = manifest(context.body), objective = envelope?.admission?.executionObjective?.text
    if (!Array.isArray(context.body.tools) || !context.body.tools.length || !state.inputs?.some(row => row.text === objective)) return prior(context)
    ;(state.wire ??= []).push({ requestIndex: context.requestIndex, sha256: hash(JSON.stringify(context.body)), objective })
    if (objective !== state.goal) return []
    if (driver.pending) {
      const receipt = creativeScenarioReplies(context.body).get(driver.pending.id)
      assert(receipt && !receipt.error && !receipt.isError && !receipt.code, 'The exact original prepare_asset receipt must succeed; no repeat or substitute.')
      assert.equal(receipt.tool, 'library_prepare_asset'); assert.equal(receipt.phase ?? receipt.state, 'completed')
      assert.equal(receipt.result?.contentHash, state.source.original.sha256)
      assert.equal(receipt.result?.assetType, 'Image'); assert(receipt.artifacts?.some(ref => ref.kind === 'asset' && ref.id === receipt.result.id))
      state.nativeReceipt = clone(receipt); driver.prepared = true; append(t, state, 'actual-original-native-asset-receipt-consumed')
      driver.pending = null; return []
    }
    if (driver.prepared) return []
    const selected = discovery(context.body, context.call, 'library_prepare_asset')
    if (selected) return [selected]
    const reference = envelope.admission.references.find(ref => ref.kind === 'library_entry' && ref.id === state.source.reference.id)
    assert(reference && reference.revision === state.source.reference.revision && reference.placementId === state.source.reference.placementId, 'Use the actual Main-admitted input reference.')
    const args = { entryId: reference.id, placementId: reference.placementId, expectedEntryRevision: reference.revision, expectedPlacementRevision: reference.placementRevision }
    const call = context.call('library_prepare_asset', args); call.function.arguments = JSON.stringify({ input: args })
    driver.pending = { id: call.id, args }; state.nativeCall = clone(driver.pending); append(t, state, 'before-only-native-local-asset-preparation')
    return [call]
  }
  t.r2LateMediaDriver = { state, router, prior }; t.ux.selectCalls = router
  try {
    append(t, state, 'before-original-asset-goal', { assistantGoalAttempted: true })
    await sendOnce(t, state, state.goal)
    assert(driver.prepared && state.nativeReceipt)
    // Public metadata synchronization exposes the real asset alias to its card.
    await t.s.page.evaluate(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'image', limit: 100 }))
    const message = await waitFor(async () => (await readSession(t, state.sessionId)).value.messages.find(row => row.role === 'assistant' && row.refs?.some(ref => ref.kind === 'asset' && ref.id === state.nativeReceipt.result.id)), 'actual owning assistant message contains the native asset reference')
    state.messageId = message.id; state.turnId = message.turnId; state.target = message.refs.find(ref => ref.kind === 'asset' && ref.id === state.nativeReceipt.result.id)
    const card = (await t.api({ type: 'artifactPresentation', projectId: state.projectId, refs: [state.target] })).result[0]
    assert.equal(card.state, 'available'); assert.equal(card.mediaKind, 'image'); assert(card.mediaUrl)
    state.card = card; state.mediaUrl = card.mediaUrl; state.managedOriginal = await originalBytes(t, card.mediaUrl)
    assert.equal(state.managedOriginal.sha256, source.original.sha256)
    append(t, state, 'real-assistant-image-card-and-original-established')
    for (let index = 0; index < 4; index++) await sendOnce(t, state, `${state.marker}_READ_${index} Discuss this local reading sample only; do not create, save, generate, upload or delegate.\n${Array.from({ length: 10 }, (_, line) => `Reading sample ${index + 1}.${line + 1}: retain this ordinary real conversation message and the editable native original above.`).join('\n')}`)
    assert.deepEqual(await readGates(t, state.projectId), state.baselineGates, 'Existing unknown effect gates remain unchanged.')
    assert.deepEqual((await t.s.snapshot()).documents, state.baselineDocuments, 'No existing native document may change.')
    append(t, state, 'native-image-and-real-following-history-prepared', { preparationStatus: 'Passed', status: 'Unrun', reason: 'Actual delayed bytes/row growth/ordinary reading anchor still require verify(t).' })
    return { status: 'Passed', scope: 'actual-native-image-and-history-preparation-only', scenarioStatus: 'Unrun', sessionId: state.sessionId, messageId: state.messageId, target: state.target, mediaUrl: state.mediaUrl, sha256: state.managedOriginal.sha256 }
  } catch (error) { append(t, state, 'original-preparation-failed-preserved', { status: 'Failed', error: String(error.stack ?? error) }); throw error }
  finally { if (t.ux.selectCalls === router) t.ux.selectCalls = prior }
}
async function prepare(t) {
  const f = locations(t)
  if (fs.existsSync(f.checkpoint)) return inspect(t)
  assert(t.dualModel?.status === 'Passed' && t.dualModel.configuration?.a?.modelConfigId && typeof t.ux?.selectCalls === 'function', 'Reuse only the existing proven ordinary local model/router.')
  assert.equal((await t.api({ type: 'settings' })).result.settings.reviewPolicy, 'automatic', 'This helper never changes policy or approves a pending call.')
  const identity = t.identity ?? t.report.identity, nonce = randomUUID().replaceAll('-', '')
  fs.closeSync(fs.openSync(f.checkpoint, 'wx'))
  const state = { schemaVersion: '2026-11-17.late-media.1', status: 'Unrun', profile: f.profile, packageIdentity: clone(t.report.packageIdentity), projectId: identity.projectId, anchorSessionId: identity.sessionId,
    modelConfigId: t.dualModel.configuration.a.modelConfigId, marker: 'R2_LATE_MEDIA_' + nonce, fixtures: fixtureFiles(t), inputs: [],
    boundary: 'P only: production packaged Main/preload/native SQLite and official fixed runtime with existing deterministic loopback model. Actual UI native import if necessary and one prepare_asset local copy; no media supplier, real autonomous inference, upload, OAuth, new provider, SDK, native bridge/store/DTO substitution, original replay or unknown gate release.' }
  assert(state.fixtures.length)
  state.goal = state.marker + ' Prepare the attached local PNG as one native reusable image asset and return its original result card. Preserve its exact bytes. Do not generate media, upload, modify any source or create other work.'
  append(t, state, 'checkpoint-reserved-before-any-input-or-import')
  state.baselineGates = await readGates(t, state.projectId); state.baselineDocuments = (await t.s.snapshot()).documents
  await ui.selectConversation(t, state.anchorSessionId)
  const ids = new Set((await t.s.snapshot()).sessions.map(row => row.id))
  append(t, state, 'before-one-visible-new-chat', { newChatAttempted: true })
  await t.s.click(button(t.s.page, /^(新会话|New chat)$/u).first(), 'create one independent real late-media conversation')
  const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !ids.has(row.id) && row.projectId === state.projectId && row.value.role === 'primary'), 'one real late-media conversation')
  state.sessionId = session.id; append(t, state, 'original-independent-conversation-recorded')
  if (session.value.modelId !== state.modelConfigId) {
    await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose the already authorized ordinary local model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(state.modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${state.modelConfigId}"]`), 'select the same existing model identity')
    await t.s.page.keyboard.press('Escape')
  }
  const source = await findReference(t, state)
  if (source) return finishPreparation(t, state)
  append(t, state, 'before-one-real-native-file-picker', { importPickerAttempted: true, reason: 'No hash-verified fixture PNG is already imported; select one listed existing fixture file in the actual native dialog.' })
  await t.s.click(button(composer(t), /^(添加|Add)$/u), 'open the actual source menu for a real local import')
  await t.s.click(t.s.page.getByRole('menuitem', { name: /^(添加本地文件|Add local files)$/u, exact: true }), 'open the actual native file picker once')
  return { status: 'Unrun', stage: 'awaiting-actual-native-file-picker', sessionId: state.sessionId, fixtures: state.fixtures, next: 'Parent selects one exact listed file in the real native dialog, then calls resumePreparation(t). No injected dialog result or import DTO.' }
}
async function resumePreparation(t) {
  const state = load(t)
  assert(state.sessionId && state.importPickerAttempted && !state.assistantGoalAttempted, 'Continue only the exact existing native picker/import; no new chat, picker or goal replay.')
  await waitFor(async () => !!await findReference(t, state), 'original native import creates the authorized fixture reference', 20000)
  return finishPreparation(t, state)
}
async function continuePreparedOriginal(t) {
  const state = load(t), f = locations(t)
  assert(state.assistantGoalAttempted && state.nativeCall?.id && state.nativeReceipt?.operationId && state.nativeReceipt?.result?.id, 'Only the already completed original asset preparation can be continued.')
  assert.equal(state.nativeReceipt.tool, 'library_prepare_asset'); assert.equal(state.nativeReceipt.phase ?? state.nativeReceipt.state, 'completed')
  assert.equal(state.nativeReceipt.result.assetType, 'Image'); assert.equal(state.nativeReceipt.result.contentHash, state.source?.original.sha256)
  if (!state.preservedFirstPreparationFailure) {
    assert.equal(state.status, 'Failed', 'This entry supplements the recorded original driver failure; it does not replace preparation.')
    const raw = fs.readFileSync(f.checkpoint), file = path.join(f.output, `late-media-first-preparation-failure-preserved-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    const failure = { status: state.status, stage: state.stage, error: state.error, recordedAt: state.recordedAt, originalPackageIdentity: clone(state.packageIdentity), originalCheckpoint: f.checkpoint, originalCheckpointSha256: hash(raw), originalState: clone(state) }
    fs.writeFileSync(file, JSON.stringify(failure, null, 2), { flag: 'wx' })
    state.preservedFirstPreparationFailure = { status: 'Failed', file, originalCheckpointSha256: failure.originalCheckpointSha256, originalPackageIdentity: clone(state.packageIdentity) }
    append(t, state, 'before-same-prepared-original-read-only-continuation')
  }
  const continuation = { status: 'Unrun', scope: 'same-original-prepared-asset-card-and-unsent-reading-history', currentPackageIdentity: clone(t.report.packageIdentity), currentHelperSha256: hash(fs.readFileSync(__filename)),
    originalGoalNeverResent: true, originalCallId: state.nativeCall.id, originalOperationId: state.nativeReceipt.operationId, originalAssetId: state.nativeReceipt.result.id,
    preservedFirstFailure: state.preservedFirstPreparationFailure, originalPackageIdentity: state.packageIdentity }
  let prior, router
  try {
    // Only the real owning DB row can establish that this original Main call
    // completed. Reading a scripted model's receipt alone cannot establish it.
    const database = path.join(f.profile, 'video-tool/generation-storage/generation-runtime.sqlite'), db = new DatabaseSync(database, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout=2000')
      const row = db.prepare('SELECT id,project_id,revision,value_json FROM creative_operation WHERE id=?').get(state.nativeReceipt.operationId)
      assert(row && row.project_id === state.projectId)
      const value = JSON.parse(row.value_json)
      assert.equal(value.tool, 'library_prepare_asset'); assert.equal(value.phase, 'completed'); assert.equal(value.scope?.sessionId, state.sessionId)
      assert.equal(value.receipt?.operationId, state.nativeReceipt.operationId); assert.equal(value.receipt?.result?.id, state.nativeReceipt.result.id)
      assert.equal(value.receipt.result.contentHash, state.source.original.sha256)
      continuation.actualOriginalOperation = { database, ...row, value }
    } finally { db.close() }
    const actual = await readSession(t, state.sessionId), originalMessages = actual.value.messages.filter(row => row.role === 'user' && row.text === state.goal)
    assert.equal(originalMessages.length, 1, 'The original goal must still have exactly one genuine admission.')
    const admitted = state.inputs.find(row => row.text === state.goal)
    assert(admitted?.completed && admitted.messageId === originalMessages[0].id && admitted.turnId === originalMessages[0].turnId)
    const messages = actual.value.messages.filter(row => row.role === 'assistant' && row.refs?.some(ref => ref.kind === 'asset' && ref.id === state.nativeReceipt.result.id))
    assert.equal(messages.length, 1, 'Use the existing owning assistant result, never a substitute message.')
    const message = messages[0], target = message.refs.find(ref => ref.kind === 'asset' && ref.id === state.nativeReceipt.result.id)
    if (state.messageId) assert.equal(message.id, state.messageId)
    if (state.target) assert.deepEqual(target, state.target)
    state.messageId = message.id; state.turnId = message.turnId; state.target = target
    await ui.selectConversation(t, state.sessionId)
    const card = (await t.api({ type: 'artifactPresentation', projectId: state.projectId, refs: [target] })).result[0]
    continuation.sameOriginalCard = card
    if (card.state !== 'available' || card.mediaKind !== 'image' || !card.mediaUrl) {
      continuation.reason = 'The same original native asset card remains unavailable. No goal, prepare call, input or asset identity was replaced.'
      append(t, state, 'same-prepared-original-card-still-unavailable', { lastPreparedOriginalContinuation: continuation })
      return continuation
    }
    state.card = card; state.mediaUrl = card.mediaUrl; state.managedOriginal = await originalBytes(t, card.mediaUrl)
    assert.equal(state.managedOriginal.sha256, state.source.original.sha256)
    continuation.sameOriginalBytes = state.managedOriginal
    const image = t.s.page.locator(`.creative-message[data-message-id="${state.messageId}"] .creative-artifact-card img`)
    await image.waitFor()
    continuation.actualVisibleImage = await waitFor(async () => image.evaluate(node => node.complete && node.naturalWidth > 0 ? { src: node.currentSrc || node.src, complete: node.complete, naturalWidth: node.naturalWidth, naturalHeight: node.naturalHeight } : null), 'same original real artifact-card image decodes')
    assert.equal(continuation.actualVisibleImage.src, state.mediaUrl)
    const readings = Array.from({ length: 4 }, (_, index) => `${state.marker}_READ_${index} Discuss this local reading sample only; do not create, save, generate, upload or delegate.\n${Array.from({ length: 10 }, (_, line) => `Reading sample ${index + 1}.${line + 1}: retain this ordinary real conversation message and the editable native original above.`).join('\n')}`)
    prior = t.ux.selectCalls
    router = async context => {
      const current = manifest(context.body)?.admission?.executionObjective?.text
      if (!Array.isArray(context.body.tools) || !context.body.tools.length || !readings.includes(current)) return prior(context)
      const file = path.join(f.output, `late-media-same-original-reading-model-${context.requestIndex}.json`)
      fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
      ;(continuation.actualReadingRequests ??= []).push({ objective: current, requestIndex: context.requestIndex, file, sha256: hash(JSON.stringify(context.body)) })
      append(t, state, 'same-original-reading-model-request-no-business-call', { lastPreparedOriginalContinuation: continuation })
      return []
    }
    t.ux.selectCalls = router
    for (const reading of readings) {
      const previous = state.inputs.find(row => row.text === reading)
      if (previous) {
        assert(previous.completed, 'An already attempted unfinished reading input cannot be resent; inspect its original identity.')
        const existing = (await readSession(t, state.sessionId)).value.messages.filter(row => row.role === 'user' && row.text === reading)
        assert.equal(existing.length, 1); assert.equal(existing[0].id, previous.messageId); assert.equal(existing[0].turnId, previous.turnId)
        continue
      }
      await sendOnce(t, state, reading)
    }
    assert.equal(state.inputs.filter(row => row.text === state.goal).length, 1)
    assert.deepEqual(await readGates(t, state.projectId), state.baselineGates); assert.deepEqual((await t.s.snapshot()).documents, state.baselineDocuments)
    continuation.status = 'Passed'; continuation.readingAdmissions = state.inputs.filter(row => readings.includes(row.text)); continuation.scenarioStatus = 'Unrun'
    continuation.boundary = 'Supplemental same-original verification after the owning Main presentation repair. Initial driver failure/package identity remain preserved. Exact original committed asset/call/goal and bytes only; four previously unsent real discussion inputs use Send once each. Actual delayed original request, natural image growth and reading anchor still require verify(t).'
    append(t, state, 'same-prepared-original-card-and-four-real-reading-inputs-established', { preparationStatus: 'Passed', lastPreparedOriginalContinuation: continuation })
    return continuation
  } catch (error) {
    continuation.status = 'Failed'; continuation.error = String(error.stack ?? error)
    append(t, state, 'same-prepared-original-continuation-failed-preserved', { lastPreparedOriginalContinuation: continuation }); throw error
  } finally {
    if (router && t.ux.selectCalls === router) t.ux.selectCalls = prior
    const file = path.join(f.output, `late-media-same-prepared-original-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(file, JSON.stringify(continuation, null, 2), { flag: 'wx' })
  }
}
function appendVerification(t, state, stage, result) {
  if (state.preservedFirstPreparationFailure) append(t, state, stage, { lastLateMediaVerification: result, verificationStatus: result.status })
  else append(t, state, stage, result)
}
async function frames(page, count = 8) { await page.evaluate(async count => { for (let index = 0; index < count; index++) await new Promise(done => requestAnimationFrame(done)) }, count) }
async function geometry(t, state, exactId) {
  return t.s.page.locator('.creative-messages').evaluate((node, { state, exactId }) => {
    const box = node.getBoundingClientRect(), rows = [...node.querySelectorAll('.creative-message')], imageRow = rows.find(row => row.dataset.messageId === state.messageId)
    const image = imageRow?.querySelector('.creative-artifact-card img'), rect = image?.getBoundingClientRect(), rowRect = imageRow?.getBoundingClientRect()
    const first = rows.find(row => row.getBoundingClientRect().bottom > box.top + 1), chosenId = exactId ?? first?.dataset.messageId, matches = rows.filter(row => row.dataset.messageId === chosenId), chosen = matches[0]
    return { image: image ? { src: image.currentSrc || image.src, complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight, width: rect.width, height: rect.height, rowHeight: rowRect.height } : null,
      anchor: { id: chosenId, count: matches.length, index: chosen ? rows.indexOf(chosen) : -1, offset: chosen ? chosen.getBoundingClientRect().top - box.top : null }, imageIndex: imageRow ? rows.indexOf(imageRow) : -1, scrollTop: node.scrollTop, maximum: node.scrollHeight - node.clientHeight }
  }, { state: { messageId: state.messageId }, exactId })
}
async function verify(t) {
  const state = load(t), f = locations(t), p = t.s.page
  assert.equal(state.preparationStatus, 'Passed', 'First establish the actual assistant image/result/history.')
  assert(!state.routeAttempted, 'An earlier byte-interception attempt is preserved; do not silently replace it.')
  append(t, state, 'before-one-exact-original-image-interception', { routeAttempted: true, routeEvents: [] })
  let release, released = false, timer, held
  const pending = new Promise(done => { release = () => { if (!released) { released = true; done() } } })
  const handler = async route => {
    const request = route.request(), event = { url: request.url(), resourceType: request.resourceType(), recordedAt: new Date().toISOString() }
    state.routeEvents.push(event)
    if (request.url() !== state.mediaUrl || request.resourceType() !== 'image' || held) { await route.continue(); return }
    held = event; append(t, state, 'actual-custom-scheme-original-image-request-held')
    timer = setTimeout(() => { event.boundedAutoRelease = true; release() }, 20000)
    await pending; clearTimeout(timer)
    event.releasedAt = new Date().toISOString(); event.action = 'continue-original-request-unmodified'
    await route.continue()
  }
  let result = { status: 'Unrun', scope: 'L06/P/ordinary-upscroll-late-original-image', profile: f.profile, sessionId: state.sessionId, messageId: state.messageId, originalUrl: state.mediaUrl }
  try {
    await ui.selectConversation(t, state.anchorSessionId)
    await p.route(state.mediaUrl, handler)
    await ui.selectConversation(t, state.sessionId)
    const messages = p.locator('.creative-messages')
    await messages.hover(); await p.mouse.wheel(0, -100000)
    try { await waitFor(() => held, 'actual custom-protocol image route callback', 6500) }
    catch {
      result.reason = 'The exact actual Electron managed-image request did not reach Playwright page.route. No replacement URL, HTTP body, src, CSS, bridge or DTO was used.'
      result.actual = await geometry(t, state)
      appendVerification(t, state, 'custom-scheme-interception-unavailable-preserved', result)
      return result
    }
    await messages.hover(); await p.mouse.wheel(0, 100000); await frames(p)
    await p.mouse.wheel(0, -340); await frames(p)
    const before = await geometry(t, state)
    assert(!held.boundedAutoRelease && !released, 'Measure while the original image bytes remain held.')
    assert(before.image && !before.image.complete && before.image.naturalWidth === 0, 'The actual image must still await its original bytes.')
    assert(before.anchor.count === 1 && before.anchor.index > before.imageIndex && before.maximum - before.scrollTop > 64, 'Ordinary wheel must select an actual message after the media, away from bottom.')
    append(t, state, 'actual-unloaded-image-and-ordinary-reader-captured', { before })
    await t.capture('r2-late-media-01-original-bytes-held-ordinary-reading')
    release()
    await waitFor(async () => { const g = await geometry(t, state, before.anchor.id); return g.image?.complete && g.image.naturalWidth > 0 && g }, 'the same actual Main image decodes after unmodified route.continue', 10000)
    const observations = []
    for (const count of [2, 4, 8]) { await frames(p, count); observations.push(await geometry(t, state, before.anchor.id)) }
    const after = observations.at(-1)
    assert(after.image.rowHeight > before.image.rowHeight + 1 && after.image.height > before.image.height + 1, 'Require measured natural image/message growth; a no-op decode cannot pass late-media.')
    for (const sample of observations) { assert.equal(sample.anchor.count, 1); assert(Math.abs(sample.anchor.offset - before.anchor.offset) < 4, JSON.stringify({ before, sample })) }
    assert.equal(after.image.src, state.mediaUrl)
    await t.capture('r2-late-media-02-original-decoded-exact-anchor-retained')
    await messages.hover(); await p.mouse.wheel(0, -220); await frames(p)
    const human = await geometry(t, state)
    assert(Math.abs(human.scrollTop - after.scrollTop) > 50, 'A later real human wheel must take over.')
    await frames(p, 12)
    const humanSettled = await geometry(t, state, human.anchor.id)
    assert.equal(humanSettled.anchor.count, 1); assert(Math.abs(humanSettled.anchor.offset - human.anchor.offset) < 4)
    assert.deepEqual(await readGates(t, state.projectId), state.baselineGates)
    assert.deepEqual((await t.s.snapshot()).documents, state.baselineDocuments)
    result = { ...result, status: 'Passed', before, observations, after, human, humanSettled, naturalImageHeightDelta: after.image.height - before.image.height, naturalRowHeightDelta: after.image.rowHeight - before.image.rowHeight, routeEvents: state.routeEvents, originalSha256: state.managedOriginal.sha256,
      boundary: 'Actual packaged P with production Main original PNG and native result identity. Only the exact original image request was held, then continued unchanged. All history came from real visible Send and local deterministic model/runtime admission. No simulated geometry or media body. Real autonomous model and media supplier remain Unrun.' }
    appendVerification(t, state, 'actual-late-original-growth-and-exact-reading-anchor-passed', result)
    return result
  } catch (error) { result = { ...result, status: 'Failed', error: String(error.stack ?? error), actual: await geometry(t, state).catch(() => null), routeEvents: state.routeEvents }; appendVerification(t, state, 'original-late-media-attempt-failed-preserved', result); throw error }
  finally {
    release(); clearTimeout(timer)
    await p.unroute(state.mediaUrl, handler)
    const artifact = path.join(f.output, `late-media-original-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(artifact, JSON.stringify(result, null, 2), { flag: 'wx' })
  }
}

module.exports = { inspect, prepare, resumePreparation, continuePreparedOriginal, verify }
