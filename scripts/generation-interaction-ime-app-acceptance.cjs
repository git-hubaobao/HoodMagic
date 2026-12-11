'use strict'

// Preparation/readback use existing public preload APIs. No product hooks or
// synthesized composition events are installed. The caller supplies real
// Windows IME input and native confirmation decisions while this App stays open.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const { prepareSession, stageCanvas } = require('./text-generation-app-support/session.cjs')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const comparable = graph => ({ nodes: graph.nodes, edges: graph.edges, groups: graph.groups || [], archivedEdges: graph.archivedEdges || [] })
const topology = graph => ({ nodes: graph.nodes.map(node => ({ id: node.id, type: node.type, position: node.position, groupId: node.groupId })),
  edges: graph.edges, groups: graph.groups || [], archivedEdges: graph.archivedEdges || [] })
async function bounded(operation, label, timeout = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function wait(read, label, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { const value = await bounded(Promise.resolve().then(read), label + ' read', Math.min(8000, end - Date.now())); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}

function inspectImeEnvironment() {
  const result = cp.spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-WinUserLanguageList | ConvertTo-Json -Depth 5 -Compress'],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (result.status !== 0) return { status: 'Unrun', error: String(result.stderr || result.error || 'Language query failed') }
  const parsed = JSON.parse(result.stdout.replace(/^\uFEFF/u, '')), languages = Array.isArray(parsed) ? parsed : [parsed]
  return { status: 'Passed', capturedAt: new Date().toISOString(), languages,
    microsoftPinyinRegistered: languages.some(language => language.LanguageTag === 'zh-Hans-CN' &&
      language.InputMethodTips?.some(tip => /81D4E9C9-1D3B-41BC-9E6C-4B40BF79E35E/iu.test(tip))) }
}

/** Pure evidence assessment. Keeps every original event and trust flag intact. */
function evaluateNativeImeEvidence(events, actions = [], { expectedCommittedText, requiredDeletionKeys = ['Backspace', 'Delete'] } = {}) {
  const records = Array.isArray(events) ? events : [], external = Array.isArray(actions) ? actions : []
  const targetOf = event => JSON.stringify({ tag: event.target?.tag, nodeId: event.target?.nodeId, label: event.target?.label, inDocumentEditor: event.target?.inDocumentEditor })
  const sameTarget = (left, right) => targetOf(left) === targetOf(right)
  const trustedStarts = records.filter(event => event.type === 'compositionstart' && event.isTrusted && event.target?.inDocumentEditor)
  const trustedUpdates = records.filter(event => event.type === 'compositionupdate' && event.isTrusted && event.target?.inDocumentEditor)
  const candidate = expectedCommittedText || [...trustedUpdates].reverse().find(event => typeof event.data === 'string' && /[\u3400-\u9fff]/u.test(event.data))?.data
  const update = candidate ? [...trustedUpdates].reverse().find(event => event.data === candidate) : undefined
  const input = update && records.find(event => event.type === 'input' && event.isTrusted && sameTarget(event, update) && event.at >= update.at &&
    event.data === candidate && typeof event.target?.value === 'string' && event.target.value.includes(candidate))
  const settledKey = input && records.find(event => event.type === 'keyup' && event.isTrusted && event.isComposing === false && sameTarget(event, input) &&
    event.at >= input.at && event.at - input.at <= 2000 && event.target?.value?.includes(candidate))
  const start = update && [...trustedStarts].reverse().find(event => sameTarget(event, update) && event.at <= update.at)
  const commit = { status: start && update && input && settledKey ? 'Passed' : 'Unrun', expectedCommittedText: candidate,
    trustedStart: start || null, trustedUpdate: update || null, trustedInput: input || null, trustedNonComposingKeyup: settledKey || null,
    observedCompositionEnds: records.filter(event => event.type === 'compositionend').map(event => ({ at: event.at, phase: event.phase, isTrusted: event.isTrusted, data: event.data, target: event.target })),
    basis: 'Trusted composition start/update, trusted native input updates the actual textarea, then trusted non-composing keyup retains the committed value. compositionend trust is recorded but is not upgraded or required.' }
  const deletionKeys = requiredDeletionKeys.map(key => {
    const keyCode = key === 'Backspace' ? 8 : key === 'Delete' ? 46 : undefined
    const direct = records.find(event => event.type === 'keydown' && event.isTrusted && event.isComposing === true && event.target?.inDocumentEditor &&
      (event.key === key || event.code === key || event.keyCode === keyCode))
    if (direct) return { key, status: 'Passed', observation: 'direct trusted composing keydown', keydown: direct }
    const keyups = records.filter(event => event.type === 'keyup' && event.isTrusted && event.isComposing === true && event.target?.inDocumentEditor &&
      (event.key === key || event.code === key || event.keyCode === keyCode))
    for (const keyup of keyups) {
      const processKeydown = [...records].reverse().find(event => event.type === 'keydown' && event.isTrusted && event.isComposing === true &&
        (event.key === 'Process' || event.keyCode === 229) && sameTarget(event, keyup) && event.phase === keyup.phase && event.at <= keyup.at && keyup.at - event.at <= 1000)
      const nativeAction = external.find(action => /sky/iu.test(String(action.via || action.source || '')) && String(action.key || '').toLowerCase() === key.toLowerCase() &&
        Math.abs(Date.parse(action.at) - keyup.at) <= 2000)
      if (processKeydown && nativeAction) return { key, status: 'Passed', observation: 'trusted composing Process/229 keydown correlated with trusted named keyup and caller native OS key action',
        keydown: processKeydown, keyup, nativeAction, directNamedKeydownObserved: false }
    }
    return { key, status: 'Unrun', observation: 'No direct trusted composing keydown or bounded Process/229 plus named keyup and native action correlation' }
  })
  return { status: commit.status === 'Passed' && deletionKeys.every(item => item.status === 'Passed') ? 'Passed' : 'Unrun',
    commit, deletionKeys, rawEventCount: records.length, originalTrustFlagsPreserved: true, compositionEventsDispatchedByEvaluator: 0 }
}

/** Prepare one real local source result; never invent a Runtime Selection or relaunch the App. */
async function prepareGenerationInteractionImeUpstreamResult(context) {
  const report = context.report, save = () => fs.writeFileSync(context.reportFile, JSON.stringify(report, null, 2))
  if (report.upstreamInitialization?.status === 'Passed') return report.upstreamInitialization
  assert(!report.upstreamInitialization, 'A source initialization is already recorded; inspect it before another submission')
  await context.saveEditor()
  const before = await context.graph(), source = before.nodes.find(node => node.id === context.identity.unrelated)
  assert.equal(source?.type, 'text_generation'); assert.match(source.data.generationPrompt || source.data.prompt, /^CASE:success(?:\s|$)/u)
  assert.deepEqual(topology(before), topology(report.initialGraph))
  const priorView = await bounded(context.page.evaluate(target => window.videoTool.getTextGenerationNodeView(target),
    { workflowId: context.identity.workflowId, nodeId: source.id }), 'read source before local initialization')
  assert(!priorView.runs.some(run => run.execution?.canCancel), 'Do not initialize an active source node')
  const initialization = report.upstreamInitialization = { status: 'Unrun', purpose: 'Explicit local success creates the exact upstream Run/Artifact/Selection required by the existing edge',
    startedAt: new Date().toISOString(), nodeId: source.id, graphBefore: before, nodeBefore: source, viewBefore: priorView,
    requestCountBefore: context.session.requests.length, originalDocumentText: source.data.documentText ?? '', commandId: crypto.randomUUID(),
    API: 'window.videoTool.startTextGeneration', fabricatedSelections: 0, realSupplierCalls: 0 }
  save()
  try {
    const run = await bounded(context.page.evaluate(input => window.videoTool.startTextGeneration(input), {
      commandId: initialization.commandId, workflowId: before.id, nodeId: source.id, expectedNodeRevision: before.revision,
    }), 'start explicit local source success')
    initialization.runId = run.id; save()
    const completed = await wait(async () => {
      const view = await context.page.evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: before.id, nodeId: source.id })
      const current = view.runs.find(item => item.id === run.id)
      if (current && ['failed', 'cancelled', 'submission_unknown'].includes(current.status)) throw Error('Local source initialization failed: ' + JSON.stringify(current.error || current.status))
      return current?.status === 'succeeded' && current.textAdoption === 'applied' && view.selection?.availability === 'available' && view.selection.runId === run.id && view.selection.artifactId ? view : undefined
    }, 'local source succeeds, selects one exact artifact and adopts document')
    const requests = context.session.requests.slice(initialization.requestCountBefore)
    assert.equal(requests.length, 1, 'Source initialization must submit exactly once'); assert.equal(requests[0].scenario, 'success')
    const after = await context.graph(); assert.deepEqual(topology(after), topology(before))
    initialization.status = 'Passed'; initialization.completedAt = new Date().toISOString(); initialization.viewAfter = completed
    initialization.graphAfter = after; initialization.request = { ...requests[0] }; initialization.artifactId = completed.selection.artifactId
    initialization.generatedDocumentText = after.nodes.find(node => node.id === source.id).data.documentText
    report.actions.push({ at: initialization.completedAt, label: 'prepare exact upstream result through one explicit local success', via: initialization.API, runId: run.id, requestIndex: requests[0].index })
    save(); await context.checkpoint('explicit-source-result-ready'); return initialization
  } catch (error) { initialization.status = 'Failed'; initialization.error = String(error.stack || error); save(); throw error }
}

/** Restore the saved IME body after the running task check, through the normal Main edit transaction. */
async function restoreGenerationInteractionImeDocument(context) {
  const report = context.report, initialization = report.upstreamInitialization
  if (!initialization) return undefined
  if (initialization.documentRestoration?.status === 'Passed') return initialization.documentRestoration
  assert.equal(initialization.status, 'Passed', 'The source fixture must have completed before restoring its body')
  const taskView = await context.view()
  assert(!taskView.runs.some(run => run.execution?.canCancel), 'Finish or explicitly stop the local hanging task before restoring the source')
  const before = await context.graph(), source = before.nodes.find(node => node.id === initialization.nodeId)
  assert.equal(source?.type, 'text_generation'); assert.deepEqual(topology(before), topology(initialization.graphBefore))
  assert([initialization.generatedDocumentText, initialization.originalDocumentText].includes(source.data.documentText ?? ''), 'Preserve a newer unrelated document edit')
  const priorView = await context.page.evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: before.id, nodeId: source.id })
  const selection = { revision: priorView.selection?.revision ?? 0, ...(priorView.selection?.runId ? { runId: priorView.selection.runId } : {}),
    ...(priorView.selection?.artifactId ? { artifactId: priorView.selection.artifactId } : {}) }
  const result = await bounded(context.page.evaluate(async input => {
    const receipt = await window.videoTool.applyCanvasCommand(input); if (!receipt.ok) throw Error(JSON.stringify(receipt)); return receipt
  }, { commandId: crypto.randomUUID(), workflowId: before.id, expectedGraphRevision: before.revision, operations: [{
    type: 'edit_text_document', nodeId: source.id, documentText: initialization.originalDocumentText, selection,
  }] }), 'restore original saved IME document through Main')
  const after = await context.graph(), restored = after.nodes.find(node => node.id === source.id)
  assert.equal(restored.data.documentText, initialization.originalDocumentText); assert.deepEqual(topology(after), topology(initialization.graphBefore))
  const parameters = data => Object.fromEntries(Object.entries(data).filter(([key]) => !['documentText', 'documentGuard'].includes(key)))
  assert.deepEqual(parameters(restored.data), parameters(initialization.nodeBefore.data), 'Source parameters must survive initialization and restoration')
  initialization.documentRestoration = { status: 'Passed', at: new Date().toISOString(), API: 'window.videoTool.applyCanvasCommand(edit_text_document)',
    originalDocumentText: initialization.originalDocumentText, restoredDocumentText: restored.data.documentText, graphAfter: after, commandId: result.result.commandId,
    parametersPreserved: true, selectionClearing: 'The normal Main document edit transaction clears the generated selection; the immutable initialized artifact remains in history.' }
  report.actions.push({ at: initialization.documentRestoration.at, label: 'restore saved native IME document and parameters after running deletion check', via: initialization.documentRestoration.API })
  fs.writeFileSync(context.reportFile, JSON.stringify(report, null, 2)); return initialization.documentRestoration
}

function assertImeRequestWhitelist(context) {
  const initialization = context.report.upstreamInitialization, requests = context.session.requests
  const success = requests.filter(request => request.scenario === 'success')
  if (initialization) {
    assert.equal(initialization.status, 'Passed'); assert.equal(success.length, 1)
    assert.equal(success[0].index, initialization.request.index); assert.equal(success[0].at, initialization.request.at)
    assert.equal(success[0].model, initialization.request.model)
  } else assert.equal(success.length, 0)
  assert(requests.every(request => request.scenario === 'hang' || initialization && request.index === initialization.request.index && request.scenario === 'success'),
    'Only the recorded single source initialization and explicit local hang submissions are allowed')
}

/** Read back an Undo already performed by the caller; this function never clicks Undo. */
async function confirmGenerationInteractionImeUndoRestoration(context) {
  const report = context.report
  if (report.undoRestoration?.status === 'Passed') return report.undoRestoration
  const before = report.runningDeletion?.find(item => item.decision === 'confirm')?.graphBefore
  assert(before, 'A native confirmed deletion must have been recorded')
  const after = await context.graph(), id = context.identity.waiting
  const original = before.nodes.find(node => node.id === id), restored = after.nodes.find(node => node.id === id)
  assert.equal(original?.type, 'text_generation'); assert.equal(restored?.type, 'text_generation')
  const originalInstance = original.data.documentGuard?.instanceId, restoredInstance = restored.data.documentGuard?.instanceId
  assert.equal(typeof originalInstance, 'string'); assert(originalInstance)
  assert.equal(typeof restoredInstance, 'string'); assert(restoredInstance)
  assert.notEqual(restoredInstance, originalInstance, 'Deletion followed by Undo must create a fresh document instance guard')
  const normalized = structuredClone(after)
  normalized.nodes.find(node => node.id === id).data.documentGuard.instanceId = originalInstance
  assert.deepEqual(comparable(normalized), comparable(before), 'Every restored field must match; only the deleted target document instance may change')
  const differences = []
  const diff = (left, right, at = '') => {
    if (Object.is(left, right)) return
    if (left && right && typeof left === 'object' && typeof right === 'object' && Array.isArray(left) === Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) diff(left[key], right[key], at ? at + '.' + key : key)
    } else differences.push({ path: at, before: left, after: right })
  }
  diff(comparable(before), comparable(after))
  assert.equal(differences.length, 1); assert.match(differences[0].path, /^nodes\.\d+\.data\.documentGuard\.instanceId$/u)
  const retainedView = await context.view(), run = retainedView.runs.find(run => run.id === report.hangingRunId)
  assert(run, 'Undo must retain the exact task that existed before deleting its node')
  assert.equal(run.nodeId, id); assert.equal(run.workflowId, context.identity.workflowId)
  assert.equal(run.inputSnapshot.documentTextCommit?.expectedInstanceId, originalInstance, 'Accepted task keeps its immutable original instance guard')
  assert.equal(run.graphSnapshot?.configuration?.documentGuard?.instanceId, originalInstance, 'Accepted graph snapshot must keep the original instance guard')
  assert.notEqual(run.inputSnapshot.documentTextCommit.expectedInstanceId, restoredInstance)
  report.undoRestoration = { status: 'Passed', at: new Date().toISOString(), verification: 'Read-only verification of the caller one-step native Undo; no additional Undo or graph edit',
    graphBefore: before, graphAfter: after, differences, originalInstance, restoredInstance, retainedRun: run,
    otherNodesAndEdgesExactlyPreserved: true, originalRunSnapshotPreserved: true, syntheticGraphEdits: 0 }
  report.actions.push({ at: report.undoRestoration.at, label: 'verify existing native Undo with fresh restored document instance guard', via: 'read-only public Main APIs', additionalUndoClicks: 0 })
  fs.writeFileSync(context.reportFile, JSON.stringify(report, null, 2)); return report.undoRestoration
}

/** Finalizes an already running old helper object; requiring this file never restarts its App. */
async function finishGenerationInteractionImeAppAcceptance(context, { expectedCommittedText, requiredDeletionKeys = ['Backspace', 'Delete'],
  requireRunningDeletion = true, saveDocument = true, closeApp = true } = {}) {
  const report = context.report, save = () => fs.writeFileSync(context.reportFile, JSON.stringify(report, null, 2))
  try {
    await context.checkpoint('native-ime-final-evidence'); report.imeEvidence = await context.evidence()
    const assessment = evaluateNativeImeEvidence(report.imeEvidence.events, report.actions, { expectedCommittedText, requiredDeletionKeys })
    report.nativeImeAssessment = assessment
    report.checks = report.checks.filter(check => !/^C04-/u.test(check.id || ''))
    report.checks.push({ id: 'C04-native-Windows-IME-composition-and-commit', status: assessment.commit.status,
      observedCompositionEndTrust: assessment.commit.observedCompositionEnds.map(event => event.isTrusted), committedText: assessment.commit.expectedCommittedText })
    for (const item of assessment.deletionKeys) report.checks.push({ id: 'C04-native-' + item.key + '-during-composition', status: item.status, observation: item.observation,
      directNamedKeydownObserved: item.directNamedKeydownObserved ?? true })
    if (saveDocument) await context.saveEditor()
    if (requireRunningDeletion && report.runningDeletion?.some(item => item.decision === 'confirm')) await confirmGenerationInteractionImeUndoRestoration(context)
    if (report.upstreamInitialization) await restoreGenerationInteractionImeDocument(context)
    const current = await context.graph(); assert.deepEqual(topology(current), topology(report.initialGraph)); report.finalGraph = current
    if (requireRunningDeletion) report.checks.push({ id: 'C04-native-active-task-delete-cancel-confirm-undo',
      status: report.runningDeletion?.some(item => item.decision === 'cancel') && report.runningDeletion?.some(item => item.decision === 'confirm') && report.undoRestoration?.status === 'Passed' ? 'Passed' : 'Unrun',
      finalTaskStatus: report.finalTaskView?.runs.find(run => run.id === report.hangingRunId)?.status,
      providerCancellationConfirmed: false })
    report.checks.push({ id: 'C04-Main-nodes-edges-preserved', status: 'Passed', nodeIds: current.nodes.map(node => node.id), edgeIds: current.edges.map(edge => edge.id) })
    report.requests = context.session.requests; assertImeRequestWhitelist(context)
    await context.capture('ime-final-preserved-graph')
    report.status = report.checks.some(check => check.status === 'Failed') ? 'Failed' : report.checks.every(check => check.status === 'Passed') ? 'Passed' : 'Unrun'
    report.phase = 'finished'; save()
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); save(); await context.capture('ime-finalizer-failure').catch(() => {}) }
  finally { if (closeApp) await context.close() }
  return { status: report.status, report: context.reportFile, output: context.session.output, checks: report.checks, error: report.error }
}

async function prepareGenerationInteractionImeAppAcceptance(electron, options = {}) {
  assert.notEqual(options.packaged, false, 'C04 requires the actual packaged App')
  const session = await prepareSession('generation-interaction-ime')
  let app, page, pid, identity, initialGraph, pendingConfirmation, closed = false
  const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
  const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  const reportFile = path.join(session.output, 'ime-app-report.json')
  const report = { status: 'Unrun', phase: 'preparing', startedAt: new Date().toISOString(), output: session.output, profile: session.profile,
    evidenceClass: 'Packaged Electron App, production Main/preload/SQLite, real Windows IME supplied by caller, explicit local hanging Responses fixture',
    realSupplierCalls: 0, paidCalls: 0, cloudUploads: 0, checks: [], actions: [], checkpoints: [], captures: [],
    nativeImeEnvironment: inspectImeEnvironment(), packageIdentity: { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) } }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const evaluate = (fn, arg) => bounded(page.evaluate(fn, arg), 'public Main API')
  const graph = () => evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), identity.itemId)
  const view = () => evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: identity.waiting })
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const composer = () => page.locator('.canvas-node-composer[data-node-id=' + JSON.stringify(identity.waiting) + ']')
  const action = (label, detail = {}) => { report.actions.push({ at: new Date().toISOString(), label, ...detail }); save() }
  const capture = async label => { const file = path.join(session.output, label.replace(/[^a-zA-Z0-9_-]/gu, '-') + '.png'); await bounded(page.screenshot({ path: file }), 'capture'); report.captures.push(file); save(); return file }
  const click = async (locator, label, clickOptions = {}) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: !!element.closest('[inert]'), disabled: !!element.disabled } })
    assert(hit.clear && !hit.inert && !hit.disabled, 'Native target unavailable: ' + label)
    await page.mouse.click(hit.x, hit.y, clickOptions); action(label, { via: 'native-mouse', ...clickOptions })
  }
  const evidence = () => evaluate(() => ({ events: window.__generationInteractionImeEvidence?.events || [],
    phase: window.__generationInteractionImeEvidence?.phase, active: (() => { const e = document.activeElement; return e ? { tag: e.tagName,
      label: e.getAttribute('aria-label'), value: 'value' in e ? e.value : undefined, editable: e.isContentEditable,
      nodeId: e.closest('.react-flow__node')?.dataset.id } : null })() }))
  const mark = async label => { await evaluate(label => { window.__generationInteractionImeEvidence.phase = label }, label); action(label, { via: 'evidence-marker' }) }
  const checkpoint = async label => {
    const current = await graph(), observed = await evidence()
    assert.deepEqual(topology(current), topology(initialGraph), 'C04 must not delete or move any fixture node/edge: ' + label)
    const row = { label, at: new Date().toISOString(), graph: current, observed }; report.checkpoints.push(row); save(); return row
  }
  const saveEditor = async () => {
    const editor = page.locator('dialog.workflow-text-document-dialog textarea')
    if (!(await editor.count())) return
    const value = await editor.inputValue()
    await click(page.getByRole('button', { name: /^(保存并关闭|Save and close)$/u }), 'save fixture document after native IME')
    await page.locator('dialog.workflow-text-document-dialog').waitFor({ state: 'detached' })
    await wait(async () => (await graph()).nodes.find(node => node.id === identity.unrelated)?.data.documentText === value, 'native editor saved through Main')
    report.savedEditorValue = value; save()
  }
  const openEditor = async () => {
    if (!(await page.locator('dialog.workflow-text-document-dialog textarea').count())) {
      await click(node(identity.unrelated).locator('.workflow-generator-preview'), 'open unrelated document with native double click', { clickCount: 2 })
    }
    await click(page.locator('dialog.workflow-text-document-dialog textarea'), 'focus real document textarea for Windows IME')
    await mark('native-ime-editor'); await checkpoint('before-native-ime'); await capture('ready-for-native-ime')
    return { nodeId: identity.unrelated, selector: 'dialog.workflow-text-document-dialog textarea', active: (await evidence()).active }
  }
  const startLocalHang = async ({ returnToEditor = false } = {}) => {
    await saveEditor(); await page.keyboard.press('Escape')
    await click(node(identity.waiting).locator('.workflow-generator-preview'), 'select waiting node for explicit local hang')
    const textarea = composer().locator('textarea'); await click(textarea, 'focus hang prompt'); await page.keyboard.press('Control+a')
    await page.keyboard.insertText('CASE:hang C04 native running-task deletion guard')
    const before = session.requests.length
    await click(composer().locator('button.media-composer__send'), 'start one explicit local hang task')
    await wait(() => session.requests.length === before + 1, 'local hang reaches fixture')
    const current = await wait(async () => { const current = await view(); return current.runs[0]?.execution?.canCancel ? current : undefined }, 'active task can cancel')
    assert.equal(session.requests.at(-1).scenario, 'hang'); report.hangingRunId = current.runs[0].id
    report.hangingTaskStartedAt = new Date().toISOString(); action('local hang accepted', { runId: report.hangingRunId, localPosts: session.requests.length })
    await page.keyboard.press('Escape'); if (returnToEditor) await openEditor(); return current
  }
  const openTokenParameterInput = async (targetId = identity.unrelated) => {
    await saveEditor(); await page.keyboard.press('Escape')
    await click(node(targetId).locator('.workflow-generator-preview'), 'select text node for native token paste')
    const panel = page.locator('.canvas-node-composer[data-node-id=' + JSON.stringify(targetId) + ']')
    await click(panel.getByRole('button', { name: /^(文本设置|Text settings)$/u }), 'open actual text parameter popover')
    const input = page.locator('.text-parameter-popover').getByRole('spinbutton', { name: /^(最大长度|Max tokens|Maximum length)$/u })
    await click(input, 'focus actual tokens input for caller OS clipboard Ctrl+V')
    const descriptor = { nodeId: targetId, selector: '.text-parameter-popover input[type=number][max]', role: 'spinbutton',
      ariaLabel: await input.getAttribute('aria-label'), currentValue: await input.inputValue(), max: Number(await input.getAttribute('max')),
      graphBefore: await graph(), nativePasteEventsInjectedByHelper: 0 }
    report.tokenPastePreparation = descriptor; await mark('native-tokens-clipboard-paste'); save()
    return { input, descriptor }
  }
  const readTokenParameterResult = async (targetId = identity.unrelated) => {
    const current = await graph(), saved = current.nodes.find(node => node.id === targetId)?.data.maxTokens
    const input = page.locator('.text-parameter-popover input[type=number][max]')
    const result = { savedMaxTokens: saved, visibleValue: await input.count() ? await input.inputValue() : undefined,
      expectedUpperLimit: report.tokenPastePreparation?.max, graph: current, events: (await evidence()).events.filter(event => event.phase === 'native-tokens-clipboard-paste') }
    report.tokenPasteResult = result; save(); return result
  }
  const requestRunningDeletionConfirmation = async () => {
    assert(!pendingConfirmation, 'Resolve the previous native confirmation before another deletion')
    await saveEditor(); await page.keyboard.press('Escape')
    const current = await view(); assert(current.runs.some(run => run.id === report.hangingRunId && run.execution?.canCancel), 'Local fixture task must still be active')
    const before = await graph()
    await click(node(identity.waiting).locator('.workflow-generator-preview'), 'open running node context menu', { button: 'right' })
    const menu = page.locator('.canvas-context-menu')
    await menu.waitFor({ state: 'visible' })
    const dialogEvent = page.waitForEvent('dialog', { timeout: 15000 })
    // Do not await this click until the caller chooses in the real native dialog.
    const trigger = click(menu.getByRole('menuitem', { name: /^(删除节点|Delete Node)$/u }), 'request running node deletion natively')
    void trigger.catch(() => {})
    const dialog = await dialogEvent
    assert.equal(dialog.type(), 'confirm')
    const info = { type: dialog.type(), message: dialog.message(), at: new Date().toISOString(), nodeId: identity.waiting, runId: report.hangingRunId }
    assert.match(info.message, /(?:仍在执行|still active)/u)
    pendingConfirmation = { trigger, dialog, info, before }; report.confirmations = [...report.confirmations || [], info]; save()
    return info
  }
  const completeRunningDeletionDecision = async (decision, nativeEvidence = {}) => {
    assert(['cancel', 'confirm'].includes(decision)); assert(pendingConfirmation, 'No native confirmation is pending')
    const pending = pendingConfirmation
    await bounded(pending.trigger, 'caller native confirmation decision', 15000); pendingConfirmation = undefined
    const after = await wait(async () => { const current = await graph(); return decision === 'cancel' || !current.nodes.some(node => node.id === identity.waiting) ? current : undefined }, 'native deletion decision persisted')
    if (decision === 'cancel') assert.deepEqual(comparable(after), comparable(pending.before), 'Cancel must preserve the complete graph')
    else {
      assert.deepEqual(after.nodes, pending.before.nodes.filter(node => node.id !== identity.waiting))
      assert.deepEqual(after.edges, pending.before.edges.filter(edge => edge.sourceNodeId !== identity.waiting && edge.targetNodeId !== identity.waiting))
      const retained = await view(); assert(retained.runs.some(run => run.id === report.hangingRunId), 'Node deletion must not erase the accepted task')
    }
    const result = { decision, nativeEvidence, graphBefore: pending.before, graphAfter: after, status: 'Passed' }
    report.runningDeletion = [...report.runningDeletion || [], result]; action('native running deletion ' + decision, { via: 'caller-native-OS-dialog', ...nativeEvidence }); save(); return result
  }
  const restoreConfirmedDeletion = async () => {
    await click(page.locator('.canvas-toolbar button[aria-label^="撤销"],.canvas-toolbar button[aria-label^="Undo"]').first(), 'undo explicitly confirmed fixture node deletion')
    const before = report.runningDeletion.find(item => item.decision === 'confirm')?.graphBefore
    assert(before, 'No confirmed deletion has been recorded')
    await wait(async () => JSON.stringify(comparable(await graph())) === JSON.stringify(comparable(before)), 'native undo restores nodes and incident edge')
    await checkpoint('running-deletion-restored'); return true
  }
  const stopLocalHang = async () => {
    await saveEditor(); await page.keyboard.press('Escape'); await click(node(identity.waiting).locator('.workflow-generator-preview'), 'select fixture task for local stop')
    const current = await view()
    if (current.runs.find(run => run.id === report.hangingRunId)?.execution?.canCancel) {
      await click(composer().getByRole('button', { name: /^(停止本地等待|Stop local waiting)$/u }), 'stop the one local hanging task')
      await wait(async () => (await view()).runs.find(run => run.id === report.hangingRunId)?.status === 'cancelled', 'explicit local cancellation')
    }
    report.finalTaskView = await view(); save(); return report.finalTaskView
  }
  const runRunningTaskDeletionProtection = async ({ nativeCancel, nativeConfirm } = {}) => {
    assert.equal(typeof nativeCancel, 'function', 'Pass nativeCancel using real Windows input, e.g. @oai/sky Escape')
    assert.equal(typeof nativeConfirm, 'function', 'Pass nativeConfirm using real Windows input, e.g. @oai/sky Enter')
    await startLocalHang()
    const cancelInfo = await requestRunningDeletionConfirmation(); await nativeCancel(cancelInfo); await completeRunningDeletionDecision('cancel', { source: 'caller @oai/sky callback' })
    const confirmInfo = await requestRunningDeletionConfirmation(); await nativeConfirm(confirmInfo); await completeRunningDeletionDecision('confirm', { source: 'caller @oai/sky callback' })
    await restoreConfirmedDeletion(); await stopLocalHang(); return report.runningDeletion
  }
  const close = async () => {
    if (closed) return; closed = true
    if (pendingConfirmation) { report.cleanupNativeDialogDismissed = true; await pendingConfirmation.dialog.dismiss().catch(() => {}); pendingConfirmation = undefined }
    if (app) { try { await bounded(app.close(), 'isolated App close', 12000) } catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } } }
    await session.close(); report.finishedAt = new Date().toISOString(); save()
  }
  const finish = async ({ requireComposingDeletion = true, requireRunningDeletion = true, saveDocument = true, closeApp = true } = {}) => {
    try {
      await checkpoint('after-native-ime-before-save'); report.imeEvidence = await evidence()
      const events = report.imeEvidence.events, compositions = events.filter(event => event.isTrusted && /^composition/u.test(event.type))
      const compositionTypes = ['compositionstart', 'compositionupdate', 'compositionend']
      const trustedComposition = compositionTypes.every(type => compositions.some(event => event.type === type))
      const composingDeletion = events.some(event => event.isTrusted && event.type === 'keydown' && event.isComposing &&
        (['Delete', 'Backspace'].includes(event.key) || ['Delete', 'Backspace'].includes(event.code) || [8, 46].includes(event.keyCode)))
      report.checks.push({ id: 'C04-native-Windows-IME-composition', status: trustedComposition ? 'Passed' : 'Unrun', trustedComposition,
        composingDeletion, compositionEventCounts: Object.fromEntries(compositionTypes.map(type => [type, compositions.filter(event => event.type === type).length])) })
      if (requireComposingDeletion) report.checks.push({ id: 'C04-native-Delete-Backspace-during-composition', status: composingDeletion ? 'Passed' : 'Unrun' })
      if (saveDocument) await saveEditor()
      const finalGraph = await graph(); assert.deepEqual(topology(finalGraph), topology(initialGraph)); report.finalGraph = finalGraph
      const cancelled = report.runningDeletion?.some(item => item.decision === 'cancel'), confirmed = report.runningDeletion?.some(item => item.decision === 'confirm')
      if (requireRunningDeletion) report.checks.push({ id: 'C04-native-active-task-delete-cancel-confirm-undo', status: cancelled && confirmed ? 'Passed' : 'Unrun' })
      report.checks.push({ id: 'C04-Main-nodes-edges-preserved', status: 'Passed', nodeIds: finalGraph.nodes.map(node => node.id), edgeIds: finalGraph.edges.map(edge => edge.id) })
      report.requests = session.requests; assert(session.requests.every(request => request.scenario === 'hang'), 'Only explicit local hang submissions are allowed')
      await capture('ime-final-preserved-graph'); report.status = report.checks.every(check => check.status === 'Passed') ? 'Passed' : 'Unrun'; report.phase = 'finished'; save()
    } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); save(); await capture('ime-failure').catch(() => {}) }
    finally { if (closeApp) await close() }
    return { status: report.status, report: reportFile, output: session.output, checks: report.checks, error: report.error }
  }
  try {
    if (options.expectedAsarSha256) assert.equal(report.packageIdentity.asarSha256, options.expectedAsarSha256)
    session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }; save()
    app = await bounded(electron.launch(session.launch), 'packaged Electron launch', 60000); pid = app.process().pid
    page = await wait(async () => (await app.windows()).find(page => page.url().includes('/renderer/index.html')), 'actual App renderer', 60000); page.setDefaultTimeout(15000)
    await page.locator('.app-settings-button').waitFor()
    report.runtime = await app.evaluate(({ app, BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('/renderer/index.html'));
      const initialNativeBounds = window.getBounds(), initialContentBounds = window.getContentBounds(); window.setSize(1480, 980); window.show(); window.focus();
      return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), initialNativeBounds, initialContentBounds, acceptanceNativeBounds: window.getBounds(), windowId: window.id } })
    assert.equal(report.runtime.packaged, true); assert.equal(path.resolve(report.runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
    assert.equal(path.resolve(report.runtime.executable).toLowerCase(), path.resolve(executable).toLowerCase())
    identity = await stageCanvas(page)
    await evaluate(async identity => { const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(identity.itemId);
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'connect_edges', edges: [{
        id: 'ime-preserved-context-edge', sourceNodeId: identity.unrelated, sourceHandle: 'text', targetNodeId: identity.waiting, targetHandle: 'prompt', order: 0,
        binding: { mode: 'follow_active', sourceNodeId: identity.unrelated } }] }] }); if (!receipt.ok) throw Error(JSON.stringify(receipt)); }, identity)
    await page.reload(); await page.locator('.app-settings-button').waitFor(); await click(page.getByRole('button', { name: '工作台', exact: true }), 'open isolated C04 Canvas')
    await node(identity.waiting).waitFor(); await click(page.getByRole('button', { name: 'Fit View', exact: true }), 'fit isolated C04 Canvas')
    await evaluate(() => {
      const state = { phase: 'installed', events: [] }; window.__generationInteractionImeEvidence = state
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'keydown', 'keyup', 'beforeinput', 'input', 'focusin', 'focusout']) document.addEventListener(type, event => {
        const target = event.target, element = target instanceof Element ? target : null, active = document.activeElement
        state.events.push({ type: event.type, at: Date.now(), timeStamp: event.timeStamp, phase: state.phase, isTrusted: event.isTrusted, isComposing: event.isComposing ?? null,
          key: event.key ?? null, code: event.code ?? null, keyCode: event.keyCode ?? null, data: event.data ?? null, inputType: event.inputType ?? null,
          target: element ? { tag: element.tagName, label: element.getAttribute('aria-label'), className: element.className, nodeId: element.closest('.react-flow__node')?.dataset.id,
            inDocumentEditor: !!element.closest('dialog.workflow-text-document-dialog'), value: 'value' in element ? element.value : undefined } : null,
          activeTag: active?.tagName, selectedNodeIds: [...document.querySelectorAll('.react-flow__node.selected')].map(node => node.dataset.id) })
        if (state.events.length > 3000) state.events.shift()
      }, true)
    })
    initialGraph = await graph(); report.initialGraph = initialGraph; report.identity = identity; report.phase = 'ready-for-native-ime'; save()
    await openEditor()
    return { app, page, session, identity, report, reportFile, graph, view, evidence, mark, checkpoint, capture, openEditor, saveEditor, startLocalHang, openTokenParameterInput, readTokenParameterResult,
      requestRunningDeletionConfirmation, completeRunningDeletionDecision, restoreConfirmedDeletion, stopLocalHang, runRunningTaskDeletionProtection,
      recordExternalNativeAction: detail => action('external native input', { via: 'caller @oai/sky', ...detail }), finish, close }
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); save(); await close(); throw error }
}

module.exports = { prepareGenerationInteractionImeAppAcceptance, inspectImeEnvironment, evaluateNativeImeEvidence, finishGenerationInteractionImeAppAcceptance,
  prepareGenerationInteractionImeUpstreamResult, restoreGenerationInteractionImeDocument, confirmGenerationInteractionImeUndoRestoration }
