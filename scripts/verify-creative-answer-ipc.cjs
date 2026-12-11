'use strict'
// Run after a local build, with HOODMAGIC_OPENCODE_EXE explicitly pointing to
// the verified runtime in this repository. No runtime download is performed.
// node scripts/verify-creative-answer-ipc.cjs [--canvas-node-draft]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const { readRuntimeContract } = require('./lib/opencode-runtime-bundle.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const mainEntry = path.join(applicationRoot, 'out/main/index.js')
const draftBody = 'Move the camera slowly forward.'
const attachmentPrompt = 'Use this attached original image as the first frame of a five-second shot. Move the camera slowly forward. Prepare a draft only; do not generate media.'
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function scratch(base) {
  const parent = path.join(root, base, 'creative-answer-ipc')
  fs.mkdirSync(parent, { recursive: true })
  return fs.mkdtempSync(path.join(parent, 'audit-'))
}
function within(base, target) {
  const relative = path.relative(base, target)
  return !!relative && !path.isAbsolute(relative) && !relative.split(path.sep).includes('..')
}
// Reuse the production Main compiler, adding only an exact offline model
// capability and a read-only snapshot observer to a disposable bundle.
function prepareDraftAuditBundle(temporary) {
  const applicationBuild = path.join(applicationRoot, 'out')
  const isolated = path.join(temporary, 'draft-audit-bundle')
  for (const name of ['main', 'preload', 'renderer']) fs.cpSync(path.join(applicationBuild, name), path.join(isolated, name), { recursive: true })
  fs.writeFileSync(path.join(isolated, 'package.json'), JSON.stringify({ type: 'module' }))
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(isolated, 'node_modules'), 'junction')
  const file = path.join(isolated, 'main/index.js')
  let source = fs.readFileSync(file, 'utf8')
  for (const signature of ['async start(rawIdentity, authorizeTransfer) {', 'async startCanvas(command) {']) {
    assert.equal(source.split(signature).length, 2, 'Do not run if the generation block is ambiguous')
    source = source.replace(signature, signature + '\n globalThis.__draftAudit.blockMedia();')
  }
  const capability = /(this\.dependencies\.resolveCatalogCapability\((node(?:\$\d+)?)\))(?=\]\);)/g
  assert.equal([...source.matchAll(capability)].length, 1, 'Known Main capability boundary')
  source = source.replace(capability, 'globalThis.__draftAudit.compileCapability(workflow, $2) ?? $1')
  const preflight = 'return publicResult(await this.dependencies.preflight.preflight(rawIdentity));'
  assert.equal(source.split(preflight).length, 2, 'Known Main read-only compiler boundary')
  source = source.replace(preflight, `const auditPreflight = await this.dependencies.preflight.preflight(rawIdentity);
    globalThis.__draftAudit.capturePreflight(rawIdentity, auditPreflight);
    return publicResult(auditPreflight);`)
  fs.writeFileSync(file, source)
  return file
}
// External reference inputs must be explicit: tmp/ may be cleaned between runs.
// Reuse the current application contract rather than a second pinned checksum.
async function resolveAuditRuntime(repositoryRoot = root, reference = process.env.HOODMAGIC_OPENCODE_EXE) {
  assert(typeof reference === 'string' && reference.trim(), 'Set HOODMAGIC_OPENCODE_EXE to an explicitly supplied, project-pinned runtime inside this repository.')
  const executable = fs.realpathSync(path.resolve(repositoryRoot, reference))
  assert(within(repositoryRoot, executable), 'The audit runtime must stay inside this repository.')
  assert(fs.statSync(executable).isFile(), 'The audit runtime must be a file.')
  const contract = await readRuntimeContract(repositoryRoot)
  assert.equal(sha(executable), contract.executableSha256, 'Use only the project-pinned local runtime')
  return executable
}
async function launch() {
  assert.equal(process.platform, 'win32')
  const executable = await resolveAuditRuntime()
  const electron = createRequire(path.join(applicationRoot, 'package.json'))('electron')
  const temporary = scratch('tmp'), output = scratch('output'), profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile)
  // Electron awaits an ESM entry's top-level Promise before emitting ready.
  // Keep fixture setup and the production Main import in that startup chain.
  const childEntry = path.join(temporary, 'child-entry.mjs')
  fs.writeFileSync(childEntry, `import { app } from 'electron'\nimport audit from ${JSON.stringify(pathToFileURL(__filename).href)}\ntry { await audit.runChild() } catch (error) { console.error(error); app.exit(1) }\n`)
  console.log(output)
  const env = { ...process.env, HOODMAGIC_OPENCODE_EXE: executable }
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'HOODMAGIC_CREATIVE_FIXTURE_URL', 'HOODMAGIC_PROVIDER_CHAIN_FIXTURE']) delete env[name]
  const mode = process.argv[2]
  const phases = ['--canvas-attachment','--canvas-node-attachment','--canvas-node-draft-read','--canvas-node-draft','--canvas-node-draft-with-original','--canvas-node-draft-raw-denial'].includes(mode) ? [mode.slice(2)] : ['answer', 'reopen']
  for (const phase of phases) {
    const config = path.join(temporary, phase + '.json')
    const auditedMain = phase.startsWith('canvas-node-draft') && phase !== 'canvas-node-draft-read' ? prepareDraftAuditBundle(temporary) : undefined
    fs.writeFileSync(config, JSON.stringify({ phase, profile, output, auditedMain }))
    const log = fs.openSync(path.join(temporary, phase + '.log'), 'w')
    try {
      const child = spawnSync(electron, [childEntry, '--creative-answer-ipc-child', config, '--user-data-dir=' + profile], {
        cwd: root, env, windowsHide: true, timeout: auditedMain ? 190000 : 90000, stdio: ['ignore', log, log],
      })
      assert.equal(child.status, 0, phase + ' failed; inspect ' + output + ': ' + (child.error?.message ?? ''))
    } finally { fs.closeSync(log) }
  }
}
async function runChild() {
  const { app, BrowserWindow, dialog, session } = require('electron')
  assert.equal(app.isReady(), false, 'The audit entry must await setup before Electron ready')
  const { phase, profile, output, auditedMain } = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
  assert(within(path.join(root, 'tmp'), profile) && within(path.join(root, 'output'), output))
  assert.equal(path.resolve(app.getPath('userData')).toLowerCase(), path.resolve(profile).toLowerCase())
  app.setAppPath(applicationRoot)
  app.setName('HoodMagic')
  app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
  await resolveAuditRuntime()
  const dualSelection = phase === 'canvas-node-draft-with-original'
  const frozenPin = phase === 'canvas-node-draft'
  const draftWrite = frozenPin || dualSelection || phase === 'canvas-node-draft-raw-denial'
  assert.equal(Boolean(auditedMain), draftWrite)
  if (draftWrite) assert(within(path.dirname(profile), fs.realpathSync(auditedMain)), 'Probe is executable only in the profile scratch directory')
  const report = { phase, packaged: app.isPackaged, model: 'loopback-only', mainSha256: sha(mainEntry),
    preloadSha256: sha(path.join(applicationRoot, 'out/preload/index.cjs')), unauthorizedRequests: 0, checks: [], ...(draftWrite ? { isolatedMainSha256: sha(auditedMain), mediaSubmissionAttempts: 0 } : {}) }
  let fixture, finished = false
  const finish = async error => {
    if (finished) return
    finished = true
    if (error) report.error = String(error.stack ?? error)
    report.status = error || report.unauthorizedRequests ? 'Failed' : 'Passed'
    report.modelRequests = fixture?.evidence.map(row => ({ state: row.state, requestSha256: row.requestSha256, emittedTools: row.emittedToolNames })) ?? []
    await fixture?.close()
    fs.writeFileSync(path.join(output, phase + '-result.json'), JSON.stringify(report, null, 2))
    if (report.status === 'Passed') app.quit()
    else app.exit(1)
  }
  const deny = () => {
    report.unauthorizedRequests++
    void finish(Error('Unexpected external request in offline IPC audit'))
  }
  setTimeout(() => void finish(Error('IPC audit watchdog')), draftWrite ? 175000 : 75000).unref()
  process.on('uncaughtException', error => void finish(error))
  process.on('unhandledRejection', error => void finish(error))
  const { startCreativeHarnessFixture } = await import(pathToFileURL(path.join(root, 'scripts/creative-harness-fixture.mjs')).href)
  const draftRead = draftWrite || phase === 'canvas-node-draft-read'
  const attachCanvasNode = draftRead || phase === 'canvas-node-attachment'
  const auditAttachment = attachCanvasNode || phase === 'canvas-attachment'
  const { creativeScenarioReplies } = draftRead ? await import(pathToFileURL(path.join(root, 'scripts/creative-harness-e2e-scenario.mjs')).href) : {}
  let attachmentWire, pendingDraftTool, draftReadReceipt, originalNode, draftResult, armedCompile, knownDraftGraph, draftSourceGraph, preparedOriginal, verifiedSyntheticOriginal
  const draftTools = [], knownSchemas = new Map()
  const scopeMatches = (probe, graphId, nodeId, revision) => probe && probe.workflowId === graphId && probe.nodeId === nodeId && probe.expectedWorkflowRevision === revision
  if (draftWrite) {
    globalThis.__draftAudit = {
      blockMedia() { report.mediaSubmissionAttempts++; throw Error('No generation submissions in the isolated audit') },
      compileCapability(workflow, node) {
        if (!scopeMatches(armedCompile, workflow.id, node.id, workflow.revision)) return
        assert.equal(node.type, 'video_generation')
        assert.equal(armedCompile.capabilityReads++, 0)
        return Object.freeze({
          providerId: 'draft-audit-offline', modelId: 'draft-audit-offline', modelConfigId: 'draft-audit-offline',
          outputMediaKind: 'video', acceptedInputMediaKinds: Object.freeze(['image']),
        })
      },
      capturePreflight(identity, value) {
        if (!scopeMatches(armedCompile, identity.workflowId, identity.nodeId, identity.expectedWorkflowRevision)) return
        assert.equal(armedCompile.compilations++, 0)
        armedCompile.value = value
      },
    }
  }
  fixture = await startCreativeHarnessFixture({
    scenario: { selectCalls: ({ requestIndex, userText, body, call }) => {
      if (!auditAttachment) return []
      const line = userText.split('\n').find(value => value.startsWith('{"fullManifest":'))
      assert(line, 'Actual loopback request must carry the Main context envelope')
      const manifest = JSON.parse(line).context
      assert.equal(manifest.authority, 'Main')
      assert.equal(manifest.admission.goal.text, attachmentPrompt)
      assert.equal(manifest.admission.focus.kind, 'ordinary_explicit_references')
      assert.equal(manifest.admission.references.length, dualSelection ? 2 : 1)
      const reference = dualSelection ? manifest.admission.references.find(ref => ref.kind === 'canvas_selection') : manifest.admission.references[0]
      const library = dualSelection ? manifest.admission.references.find(ref => ref.kind === 'library_entry') : undefined
      if (dualSelection) assert(reference && library, 'The person explicitly selected both the node and one exact native original')
      let pin
      if (frozenPin) {
        assert.equal(reference.kind, 'canvas_selection')
        const text = manifest.admission.referenceContent.text
        const marker = ' Exact active Canvas image output for this selected source and graph revision; reuse this pinned edge binding as-is, not raw sourceAsset or a newer run: '
        const suffix = '. This is identity only, not media observation or a transfer grant.'
        const parts = text.split(marker)
        assert.equal(parts.length, 2, 'An actual Main-frozen wire pin must appear once for the selected node')
        assert(parts[1].includes(suffix), 'Missing canonical same-turn Main wire pin')
        pin = JSON.parse(parts[1].slice(0, parts[1].indexOf(suffix)))
        assert.deepEqual(Object.keys(pin).sort(), ['artifactId','contentIdentity','mode','runId','sourceNodeId'])
        assert.equal(pin.mode, 'pinned')
        assert.equal(pin.sourceNodeId, reference.nodeId)
        assert.equal(typeof pin.runId, 'string')
        assert.equal(typeof pin.artifactId, 'string')
        assert(pin.runId && pin.artifactId)
        assert.match(pin.contentIdentity, /^sha256:[a-f0-9]{64}$/u)
        assert.equal(pin.contentIdentity, 'sha256:' + verifiedSyntheticOriginal, 'Frozen native adoption belongs to the same synthetic original bytes read by Main')
      }
      const current = { requestIndex, identity: manifest.identity, goal: manifest.admission.goal, reference, library, pin }
      if (attachmentWire) {
        assert(draftRead, 'The same submit must dispatch once outside the native tool scenario')
        assert.deepEqual(current.identity, attachmentWire.identity, 'Native tool round belongs to the same input/turn')
        assert.deepEqual(current.reference, attachmentWire.reference)
        assert.deepEqual(current.library, attachmentWire.library)
        assert.deepEqual(current.pin, attachmentWire.pin, 'Later requests retain the original admitted candidate')
      } else attachmentWire = current
      if (!draftRead) return []
      assert.equal(current.reference.kind, 'canvas_selection')
      let receipt
      if (pendingDraftTool) {
        receipt = creativeScenarioReplies(body).get(pendingDraftTool.id)
        assert(receipt, 'Actual tool output missing for ' + pendingDraftTool.name)
        assert.equal(receipt.error, undefined, JSON.stringify({ tool: pendingDraftTool.name, receipt }))
        assert.doesNotMatch(String(receipt.state), /unknown|failed|rejected/u, JSON.stringify({ tool: pendingDraftTool.name, receipt }))
        report.draftToolReceipts ??= []
        report.draftToolReceipts.push({ name: pendingDraftTool.name, operationId: receipt.operationId, execution: receipt.execution, effect: receipt.effect })
        receipt = receipt.result ?? receipt
      }
      if (pendingDraftTool?.name === 'library_prepare_asset') {
        assert.equal(receipt.id, draftReadReceipt.assetId, 'Explicit library selection must prepare the same exact Canvas original, not a replacement')
        assert.match(receipt.contentHash, /^[a-f0-9]{64}$/u)
        preparedOriginal = { id: receipt.id, contentHash: receipt.contentHash }
        receipt = draftSourceGraph
      }
      let step
      switch (draftTools.length - (dualSelection && draftTools.length > 4 ? 1 : 0)) {
        case 0: step = ['native_modules', { query: 'canvas', limit: 50 }]; break
        case 1:
          assert(receipt.items.some(item => item.name === 'canvas_read'))
          step = ['native_load_modules', { modules: dualSelection ? ['canvas','assets'] : ['canvas'], toolNames: draftWrite ? ['canvas_read','canvas_apply','canvas_preflight', ...(dualSelection ? ['library_prepare_asset'] : [])] : ['canvas_read'] }]
          break
        case 2: {
          for (const tool of receipt.tools) knownSchemas.set(tool.name, tool.schemaHash)
          const pinned = receipt.tools.find(tool => tool.name === 'canvas_read')
          assert(pinned?.schemaHash)
          step = ['native_schema_read', { toolName: 'canvas_read', schemaType: 'input', expectedSchemaHash: pinned.schemaHash, offset: 0, limit: 8000 }]
          break
        }
        case 3:
          assert.equal(receipt.hasMore, false)
          assert.equal(JSON.parse(receipt.text).type, 'object')
          step = ['canvas_read', { workflowId: current.reference.workflowId }]
          break
        case 4: {
          assert.equal(receipt.id, current.reference.workflowId)
          assert.equal(receipt.revision, current.reference.sourceGraphRevision)
          const selected = receipt.nodes.find(value => value.id === current.reference.nodeId)
          assert.equal(selected?.type, 'image_generation')
          assert.equal(selected.data.sourceAsset.status, 'Active')
          draftReadReceipt = { workflowId: receipt.id, nodeId: selected.id, revision: receipt.revision, assetId: selected.data.sourceAsset.assetId }
          if (!draftWrite) { pendingDraftTool = undefined; return [] }
          originalNode = selected
          if (dualSelection && !preparedOriginal) {
            assert(knownSchemas.has('library_prepare_asset'))
            draftSourceGraph = receipt
            step = ['library_prepare_asset', { entryId: current.library.id, placementId: current.library.placementId, expectedEntryRevision: current.library.revision, expectedPlacementRevision: current.library.placementRevision }]
            break
          }
          const { assetId } = draftReadReceipt
          assert(assetId && knownSchemas.has('canvas_apply') && knownSchemas.has('canvas_preflight'))
          const text = 'draft-audit-text', video = 'draft-audit-video', frameEdge = 'draft-audit-first-frame'
          const binding = frozenPin ? current.pin : { mode: 'asset', sourceNodeId: selected.id, assetId }
          const frameSource = frozenPin ? { kind: 'generation_artifact', runId: binding.runId, artifactId: binding.artifactId } : { kind: 'asset', assetId }
          const frameIdentity = frozenPin ? { contentIdentity: binding.contentIdentity } : {}
          step = ['canvas_apply', { workflowId: receipt.id, expectedGraphRevision: receipt.revision, operations: [
            { type: 'add_nodes', nodes: [
              { id: text, type: 'text_generation', position: { x: 40, y: 590 }, data: { label: 'Editable camera movement', prompt: '', documentText: draftBody, generationPrompt: '', modelConfigId: '', model: '', providerId: '', temperature: 0.7, maxTokens: 4096 } },
              { id: video, type: 'video_generation', position: { x: 710, y: 180 }, data: { label: 'Five-second first-frame video', prompt: '', modelConfigId: '', resolution: '720p', ratio: 'adaptive', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false,
                generationMode: 'first_frame', frameInputs: { version: 1, slots: [{ role: 'first_frame', edgeId: frameEdge, sourceNodeId: selected.id, source: frameSource, ...frameIdentity }] } } },
            ] },
            { type: 'connect_edges', edges: [
              { id: 'draft-audit-prompt', sourceNodeId: text, sourceHandle: 'text', targetNodeId: video, targetHandle: 'prompt', order: 0, binding: { mode: 'follow_active', sourceNodeId: text } },
              { id: frameEdge, sourceNodeId: selected.id, sourceHandle: 'image', targetNodeId: video, targetHandle: 'referenceImages', order: 0, binding, inputRole: 'first_frame' },
            ] },
          ] }]
          break
        }
        case 5: {
          const { graphRevision, nodeIdentityAssignments } = receipt
          assert.equal(graphRevision, draftReadReceipt.revision + 1, 'One atomic graph write')
          const ids = Object.fromEntries(nodeIdentityAssignments.map(row => [row.draftNodeId, row.permanentNodeId]))
          assert(ids['draft-audit-text'] && ids['draft-audit-video'] && ids['draft-audit-text'] !== ids['draft-audit-video'])
          draftResult = { ids, graphRevision }
          step = ['canvas_read', { workflowId: current.reference.workflowId }]
          break
        }
        case 6: {
          assert.equal(receipt.revision, draftResult.graphRevision)
          assert.equal(receipt.nodes.length, 3)
          assert.equal(receipt.edges.length, 2)
          const text = receipt.nodes.find(node => node.id === draftResult.ids['draft-audit-text'])
          const video = receipt.nodes.find(node => node.id === draftResult.ids['draft-audit-video'])
          assert.deepEqual(receipt.nodes.find(node => node.id === current.reference.nodeId), originalNode)
          assert.equal(text?.type, 'text_generation')
          assert.equal(text.data.documentText, draftBody)
          assert.equal(video?.type, 'video_generation')
          assert.equal(video.data.generationMode, 'first_frame')
          assert.equal(video.data.duration, 5)
          const [slot] = video.data.frameInputs.slots
          assert.equal(video.data.frameInputs.slots.length, 1)
          assert.equal(slot.role, 'first_frame')
          assert.equal(slot.sourceNodeId, originalNode.id)
          assert.deepEqual(slot.source, frozenPin
            ? { kind: 'generation_artifact', runId: current.pin.runId, artifactId: current.pin.artifactId }
            : { kind: 'asset', assetId: draftReadReceipt.assetId })
          if (frozenPin) assert.equal(slot.contentIdentity, current.pin.contentIdentity)
          const frame = receipt.edges.find(edge => edge.id === slot.edgeId)
          if (frozenPin) assert.deepEqual(frame.binding, current.pin)
          assert.deepEqual([frame.sourceNodeId, frame.sourceHandle, frame.targetNodeId, frame.targetHandle, frame.inputRole], [originalNode.id, 'image', video.id, 'referenceImages', 'first_frame'])
          assert(receipt.edges.some(edge => edge.sourceNodeId === text.id && edge.sourceHandle === 'text' && edge.targetNodeId === video.id && edge.targetHandle === 'prompt'))
          knownDraftGraph = { textId: text.id, videoId: video.id, frameEdgeId: frame.id }
          report.committedDraftGraph = { revision: receipt.revision, ...knownDraftGraph, documentText: text.data.documentText, slots: video.data.frameInputs.slots, duration: video.data.duration, edgeCount: receipt.edges.length, ...(frozenPin ? { admittedPin: current.pin } : {}) }
          const identity = { workflowId: receipt.id, nodeId: video.id, expectedWorkflowRevision: receipt.revision }
          armedCompile = { ...identity, capabilityReads: 0, compilations: 0 }
          step = ['canvas_preflight', identity]
          break
        }
        case 7: {
          report.preflight = { ok: receipt.ok, diagnostics: receipt.diagnostics, fingerprint: receipt.fingerprint }
          assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics))
          assert.equal(armedCompile.capabilityReads, 1)
          assert.equal(armedCompile.compilations, 1)
          assert.equal(receipt.fingerprint, armedCompile.value.fingerprint)
          const snapshot = armedCompile.value.snapshot
          assert.equal(snapshot.workflowRevision, draftResult.graphRevision)
          assert.deepEqual([snapshot.prompt.sourceNodeId, snapshot.prompt.text, snapshot.configuration.generationMode, snapshot.configuration.duration], [knownDraftGraph.textId, draftBody, 'first_frame', 5])
          assert.equal(snapshot.references.length, 1)
          const [frame] = snapshot.references
          assert.deepEqual([frame.sourceNodeId, frame.edgeId, frame.role, frame.source.kind, frame.source.assetId], [originalNode.id, knownDraftGraph.frameEdgeId, 'first_frame', 'asset', draftReadReceipt.assetId])
          if (frozenPin) {
            const admitted = current.pin
            const actual = armedCompile.value.bindings.artifacts[admitted.artifactId]
            assert.deepEqual([actual.runId, actual.artifactId, actual.sourceNodeId, actual.assetId, actual.contentIdentity], [admitted.runId, admitted.artifactId, admitted.sourceNodeId, draftReadReceipt.assetId, admitted.contentIdentity])
            assert.equal(frame.origin, 'uploaded_asset')
          }
          draftResult = { ...draftResult, ...knownDraftGraph, compiled: true, duration: snapshot.configuration.duration, firstFrameSource: frame.source, firstFrameContentIdentity: frame.contentIdentity, fingerprint: receipt.fingerprint }
          pendingDraftTool = undefined
          return []
        }
        default: throw Error('Unexpected round in native draft scenario')
      }
      const chosen = call(...step)
      pendingDraftTool = { name: step[0], id: chosen.id }
      draftTools.push(step[0])
      return [chosen]
    }, finalText: ({ requestIndex }) => 'Local audited answer ' + requestIndex },
    delayMs: 150,
  })
  process.env.HOODMAGIC_CREATIVE_FIXTURE_URL = fixture.origin
  require('node:diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
    // The local OpenCode control and gateway ports are dynamic but loopback-only.
    let url
    try { url = new URL(request.origin) } catch { deny(); return }
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)) deny()
  })
  const wait = async (read, condition, label, maxWaitMs = 12000) => {
    const start = Date.now()
    while (Date.now() - start < maxWaitMs) {
      const value = await read()
      if (condition(value)) return value
      await new Promise(resolve => setTimeout(resolve, 80))
    }
    throw Error('Timed out: ' + label)
  }
  const equal = (test, label) => { assert(test, label); report.checks.push(label) }
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_details, callback) => {
      callback({ cancel: true })
      deny()
    })
    const win = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), Boolean, 'production bundle window')
    const ipc = async request => {
      const reply = await win.webContents.executeJavaScript('window.videoTool.creative(' + JSON.stringify(request) + ')')
      if (reply?.ok === false || reply?.error) throw Error(JSON.stringify(reply.error ?? reply))
      return reply
    }
    const messages = async sessionId => (await ipc({ type: 'sessionMessages', sessionId, limit: 30 })).result.items
    const receipt = path.join(output, 'identity.json')
    if (auditAttachment) {
      const setup = (await ipc({ type: 'settings' })).result
      await ipc({ type: 'saveSettings', operationId: randomUUID(), expectedRevision: setup.revision, settings: { ...setup.settings, modelId: 'fixture-agent', ...(draftWrite ? { reviewPolicy: 'automatic' } : {}) } })
      const title = 'Isolated explicit attachment audit'
      const { projectId, sessionId } = (await ipc({ type: 'createProject', operationId: randomUUID(), title, creationMode: 'mixed' })).result
      const evalUi = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
      const click = async (selector, labels, button = 'left') => {
        const point = await wait(() => evalUi((css, names) => {
          const element = [...document.querySelectorAll(css)].find(node => node.getClientRects().length && !node.disabled &&
            (!names || [node.textContent.trim(), node.getAttribute('aria-label'), node.title].some(label => names.includes(label))))
          if (!element) return null
          element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          const rect = element.getBoundingClientRect()
          const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2)
          return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null
        }, selector, labels ?? null), Boolean, selector + ' ' + (labels ?? []).join('/'))
        for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...point, button, clickCount: 1 })
      }
      win.setSize(1280, 820)
      win.show()
      win.focus()
      const readScope = () => evalUi(() => ({
        view: document.querySelector('.app-workspace')?.getAttribute('data-view') ?? null,
        sessions: Array.from(document.querySelectorAll('.creative-assistant-host [data-testid="creative-composer"]'), form => ({
          id: form.getAttribute('data-session-id'),
          mode: form.closest('.creative-assistant-host')?.getAttribute('data-mode') ?? null,
          visible: form.getClientRects().length > 0,
        })),
      }))
      const scopeTrace = []
      let scopeSamples = 0
      const sampleScope = async () => {
        const scope = await readScope()
        scopeSamples++
        const key = JSON.stringify(scope)
        if (scopeTrace.at(-1)?.key !== key) scopeTrace.push({ elapsedAt: Date.now() - uiStarted, key })
        return scope
      }
      const findFixture = scope => scope.sessions.some(row => row.id === sessionId && row.mode === 'page' && row.visible)
      const uiStarted = Date.now()
      const pageButton = '.app-navigation-rail button'
      const pageNames = ['创作助手', 'Creative Assistant']
      try {
        if ((await sampleScope()).view !== 'assistant') {
          await click(pageButton, pageNames)
        }
        // Project creation is already durable, but the renderer's first
        // asynchronous projection can finish after the ordinary UI-action wait.
        // This is fixture preparation, not a responsiveness acceptance limit.
        const scope = await wait(sampleScope, value => value.view === 'assistant' && value.sessions.some(row => row.mode === 'page' && row.visible), 'real visible assistant Composer', 30_000)
        if (!findFixture(scope)) {
          const exactProject = '[data-testid="creative-project-row"][data-project-id=' + JSON.stringify(projectId) + ']'
          const projectVisible = await evalUi(selector => Boolean(document.querySelector(selector)?.getClientRects().length), exactProject)
          if (!projectVisible) await click('.creative-assistant-host[data-mode="page"] .creative-tree-toggle')
          await click(exactProject)
        }
        await wait(sampleScope, findFixture, 'exact fixture session in visible Composer')
        report.composerScopeTrace = scopeTrace
      } catch (error) {
        report.composerScopeTrace = scopeTrace
        report.composerScopeSamples = scopeSamples
        report.composerElapsedMs = Date.now() - uiStarted
        report.composerFinalScope = await readScope()
        report.expectedComposer = { projectId, sessionId }
        throw error
      }
      await wait(() => ipc({ type: 'readiness', sessionId }), value => value.result?.canSubmit, 'fixture ready for exact Composer')
      const filename = 'audit-explicit-original.png'
      const source = path.join(path.dirname(profile), filename)
      const sharp = createRequire(path.join(applicationRoot, 'package.json'))('sharp')
      const bytes = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#277a91' } }).png().toBuffer()
      fs.writeFileSync(source, bytes)
      const currentImportRefs = () => ipc({ type: 'inputReferences', projectId }).then(reply => reply.result)
      const before = await currentImportRefs()
      assert(Array.isArray(before))
      let pickerCalls = 0
      const originalPicker = dialog.showOpenDialog
      dialog.showOpenDialog = async (...args) => {
        const options = args.at(-1)
        assert.equal(options?.title, '导入素材 / Import originals')
        assert(options.properties.includes('openFile') && !options.properties.includes('openDirectory'))
        assert.equal(++pickerCalls, 1, 'One explicit Picker')
        return { canceled: false, filePaths: [source] }
      }
      try {
        await click('[data-testid="creative-composer"] button', ['添加', 'Add'])
        await click('button,[role="menuitem"]', ['添加本地文件', 'Add local files'])
        await wait(() => evalUi(() => Array.from(document.querySelectorAll('[data-testid="creative-composer"] .creative-input-reference'), row => row.innerText)), rows => rows.length === 1, 'ordinary image chip visible before submit')
      } finally { dialog.showOpenDialog = originalPicker }
      assert.equal(pickerCalls, 1)
      const candidates = (await currentImportRefs()).filter(ref => ref.kind === 'library_entry' && !before.some(old => old.id === ref.id && old.placementId === ref.placementId))
      assert.equal(candidates.length, 1)
      const expected = candidates[0]
      const refIdentity = ref => ref.kind === 'canvas_selection'
        ? ({ kind: ref.kind, id: ref.id, projectId: ref.projectId, sessionId: ref.sessionId, workItemId: ref.workItemId, workflowId: ref.workflowId, nodeId: ref.nodeId, sourceGraphRevision: ref.sourceGraphRevision, target: ref.target })
        : ({ kind: ref.kind, id: ref.id, placementId: ref.placementId, revision: ref.revision, placementRevision: ref.placementRevision, contentKind: ref.contentKind, inputSupport: ref.inputSupport })
      assert.equal(expected.contentKind, 'image')
      assert.equal(expected.inputSupport, 'tool_reference')
      assert(expected.placementId && Number.isInteger(expected.revision) && Number.isInteger(expected.placementRevision))
      const preview = (await ipc({ type: 'inputReferencePreview', projectId, sessionId, reference: expected })).result
      assert.equal(preview.state, 'available')
      assert.equal(preview.kind, 'image')
      const originalHash = sha(source)
      assert.equal(preview.mediaUrl, `hoodmagic-image://workbench/${originalHash}.png`, 'Fetch only the exact synthetic managed PNG')
      const served = await session.defaultSession.fetch(preview.mediaUrl)
      assert.equal(served.ok, true, 'Exact reference has a readable local original')
      assert.equal(createHash('sha256').update(Buffer.from(await served.arrayBuffer())).digest('hex'), originalHash, 'Main-served reference bytes equal the synthetic original')
      verifiedSyntheticOriginal = originalHash
      let canvas
      if (attachCanvasNode) {
        if (!dualSelection) {
          await click('[data-testid="creative-composer"] .creative-input-reference-remove')
          await wait(() => evalUi(() => !document.querySelector('[data-testid="creative-composer"] .creative-input-reference')), Boolean, 'remove ordinary library reference before the node scenario')
        }
        await click('.app-navigation-rail button', ['工作台', 'Workbench'])
        await click('button', ['新建任务', 'New task'])
        const canvasTitle = 'Isolated original-node audit'
        await wait(() => evalUi(() => Boolean(document.querySelector('.new-task-dialog input:not([type=radio])'))), Boolean, 'native task dialog')
        const configured = await evalUi(value => {
          const input = document.querySelector('.new-task-dialog input:not([type=radio])')
          const canvasOption = document.querySelector('.workspace-kind-card input[value=canvas]')
          input.focus()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          canvasOption.click()
          return { title: input.value, canvas: canvasOption.checked }
        }, canvasTitle)
        assert.deepEqual(configured, { title: canvasTitle, canvas: true }, 'Set exact title and Canvas kind through the native authoring audit controls')
        await click('.new-task-dialog button', ['创建','Create'])
        let item
        try {
          item = await wait(() => evalUi(async title => (await window.videoTool.getSessionState()).workspaceItems.find(value => value.title === title), canvasTitle), Boolean, 'native canvas task')
        } catch (error) {
          report.taskDialogDiagnostics = await evalUi(async () => ({
            tasks: (await window.videoTool.getSessionState()).workspaceItems.map(({ title, kind }) => ({ title, kind })),
            dialog: document.querySelector('.new-task-dialog')?.innerText,
          }))
          throw error
        }
        await ipc({ type: 'moveTask', operationId: randomUUID(), projectId, workspaceItemId: item.id, expectedRevision: 0 })
        const readGraph = () => evalUi(id => window.videoTool.getWorkflowForCanvasItem(id), item.id)
        await wait(readGraph, Boolean, 'native saved canvas document')
        await click('.canvas-stage .react-flow__pane', null, 'right')
        await click('.canvas-context-menu button', ['从素材添加', 'Add from library'])
        await click('.canvas-asset-drawer .asset-selection-content__item', [expected.label, filename].filter(Boolean))
        const graph = await wait(readGraph, value => value?.nodes.some(node => node.type === 'image_generation' && node.data.sourceAsset?.status === 'Active'), 'ordinary image node from the exact local original')
        assert.equal(graph.nodes.length, 1)
        const imageNode = graph.nodes[0]
        assert.equal(imageNode.type, 'image_generation')
        const drawerClose = await evalUi(() => Array.from(document.querySelectorAll('.canvas-asset-drawer button')).find(node => ['关闭素材抽屉', 'Close asset drawer'].includes(node.getAttribute('aria-label')))?.getAttribute('aria-label'))
        if (drawerClose) await click('.canvas-asset-drawer button', [drawerClose])
        await click('.creative-canvas-dock-toggle')
        await wait(() => evalUi(() => document.querySelector('[data-testid="creative-composer"]')?.dataset.sessionId), value => value === sessionId, 'same project and session in the Canvas dock')
        await click(`.canvas-stage .react-flow__node[data-id="${imageNode.id}"] [data-canvas-node-interaction-region="content"]`)
        await click('.canvas-workbench button', ['附加选中节点','Attach selected node'])
        await wait(() => evalUi(() => Array.from(document.querySelectorAll('[data-testid="creative-composer"] .creative-input-reference')).filter(row => row.getClientRects().length).length), count => count === (dualSelection ? 2 : 1), 'Canvas selected node attached by actual user control')
        canvas = { workItemId: item.id, workflowId: graph.id, nodeId: imageNode.id, revision: (await readGraph()).revision, assetId: imageNode.data.sourceAsset.assetId }
        report.boundCanvasNode = canvas
      }
      await click('[data-testid="creative-composer"] textarea')
      await win.webContents.insertText(attachmentPrompt)
      await wait(() => evalUi(() => document.querySelector('[data-testid="creative-composer"] textarea')?.value), value => value === attachmentPrompt, 'visible exact goal')
      await click('[data-testid="creative-composer"] button', ['发送', 'Send'])
      const rows = await wait(async () => {
        if (draftWrite) {
          const firstFailure = fixture.diagnostics.firstError
          if (firstFailure) throw Error(JSON.stringify({ fixtureFailure: firstFailure }))
          const run = (await ipc({ type: 'readiness', sessionId })).result?.run
          if (['failed', 'failed_before_submit', 'reconciliation_required', 'waiting_user'].includes(run?.state)) throw Error(JSON.stringify({ run }))
        }
        return messages(sessionId)
      }, list => list.some(row => row.role === 'assistant' && row.status === 'completed'), 'one completed loopback turn', draftWrite ? 150000 : 12000)
      const submitted = rows.filter(row => row.role === 'user')
      assert.equal(submitted.length, 1)
      assert.equal(submitted[0].text, attachmentPrompt)
      assert.equal(submitted[0].inputReferences.length, dualSelection ? 2 : 1)
      const admittedRef = dualSelection ? submitted[0].inputReferences.find(ref => ref.kind === 'canvas_selection') : submitted[0].inputReferences[0]
      if (dualSelection) {
        assert.deepEqual(refIdentity(submitted[0].inputReferences.find(ref => ref.kind === 'library_entry')), refIdentity(expected))
        assert.deepEqual(refIdentity(attachmentWire.library), refIdentity(expected))
      }
      const admitted = refIdentity(admittedRef)
      if (canvas) {
        assert.equal(admitted.kind, 'canvas_selection')
        assert.equal(admittedRef.inputSupport, 'tool_reference', 'A node reference is not proof of model image observation')
        assert.deepEqual([admitted.projectId, admitted.sessionId, admitted.workItemId, admitted.workflowId, admitted.nodeId, admitted.sourceGraphRevision, admitted.target.type], [projectId, sessionId, canvas.workItemId, canvas.workflowId, canvas.nodeId, canvas.revision, 'node'])
      } else assert.deepEqual(admitted, refIdentity(expected))
      assert(attachmentWire, 'The fixture actually received the explicit reference')
      assert.deepEqual([attachmentWire.identity.projectId, attachmentWire.identity.sessionId, attachmentWire.identity.turnId], [projectId, sessionId, submitted[0].turnId])
      assert.equal(attachmentWire.goal.operationId, submitted[0].turnId)
      assert.deepEqual(refIdentity(attachmentWire.reference), admitted)
      if (draftRead) {
        assert.deepEqual(draftReadReceipt, { workflowId: canvas.workflowId, nodeId: canvas.nodeId, revision: canvas.revision, assetId: canvas.assetId })
        const baseTools = ['native_modules', 'native_load_modules', 'native_schema_read', 'canvas_read']
        assert.deepEqual(fixture.evidence.flatMap(row => row.emittedToolNames), draftWrite ? [...baseTools, ...(dualSelection ? ['library_prepare_asset'] : []), 'canvas_apply', 'canvas_read', 'canvas_preflight'] : baseTools)
        report.draftStage = { checkpoint: 'read_existing_original', receipt: draftReadReceipt, compiled: false, graphMutations: false }
        if (draftWrite) {
          assert.equal(report.mediaSubmissionAttempts, 0)
          assert.equal(draftResult?.compiled, true)
          assert.equal(draftResult.firstFrameContentIdentity, 'sha256:' + originalHash)
          if (dualSelection) assert.deepEqual(preparedOriginal, { id: canvas.assetId, contentHash: originalHash })
          const graph = await evalUi(id => window.videoTool.getWorkflowForCanvasItem(id), canvas.workItemId)
          assert.equal(graph.revision, canvas.revision + 1)
          assert.equal(graph.appliedCanvasCommands.filter(row => row.graphRevision > canvas.revision).length, 1)
          const writeReceipt = report.draftToolReceipts.filter(row => row.name === 'canvas_apply')
          assert.equal(writeReceipt.length, 1)
          assert(writeReceipt[0].operationId, 'one identified native write receipt')
          report.draftStage = { checkpoint: 'single_native_write_and_offline_compile', read: draftReadReceipt, ...draftResult, graphMutations: 1, writeReceipt: writeReceipt[0], ...(dualSelection ? { explicitOriginalGrant: preparedOriginal } : {}), ...(frozenPin ? { frozenPin: attachmentWire.pin } : {}) }
          report.checks.push('one Main Canvas write saved the editable text and two native edges; the read-only compiler used exact original bytes at five seconds')
        }
        report.checks.push('native model tools reread the exact selected ordinary original node via the same admitted turn')
      } else equal(fixture.evidence.length === 1 && fixture.evidence[0].emittedToolNames.length === 0, 'exactly one same-session turn with no tool calls')
      report.attachment = { originalHash, pickerCalls, identity: attachmentWire.identity, reference: admitted, requestIndex: attachmentWire.requestIndex }
      report.checks.push(canvas
        ? 'actual Canvas attach control added the ordinary image node to the open dock composer after saving'
        : 'real Composer opened its picker and displayed one exact managed reference',
        'real Composer sent the exact natural-language goal, freezing the same Main reference into the user turn and actual loopback envelope')
    } else if (phase === 'reopen') {
      const { sessionId, sourceId, branchId, continuedText } = JSON.parse(fs.readFileSync(receipt, 'utf8'))
      const rows = await messages(sessionId)
      equal(rows.some(row => row.id === sourceId) && rows.some(row => row.id === branchId), 'cold restart preserves both exact answer IDs')
      equal(rows.find(row => row.id === sourceId)?.text === continuedText, 'cold restart preserves the continued text on its original answer ID')
      equal(fixture.evidence.length === 0, 'cold restart made no model requests')
    } else {
      const current = (await ipc({ type: 'settings' })).result
      await ipc({ type: 'saveSettings', operationId: randomUUID(), expectedRevision: current.revision, settings: { ...current.settings, modelId: 'fixture-agent' } })
      const created = (await ipc({ type: 'createProject', operationId: randomUUID(), title: 'Isolated reply IPC audit', creationMode: 'mixed' })).result
      const { projectId, sessionId } = created
      await wait(() => ipc({ type: 'readiness', sessionId }), read => read.result?.canSubmit, 'pinned local runtime and model readiness')
      const sourceTurnId = randomUUID()
      await ipc({ type: 'send', operationId: sourceTurnId, sessionId, text: 'Write a short reply only.' })
      const sourceRows = await wait(() => messages(sessionId), rows => rows.some(row => row.role === 'assistant' && row.turnId === sourceTurnId && row.status === 'completed'), 'first reply')
      await wait(() => ipc({ type: 'readiness', sessionId }), read => read.result?.canSubmit && ['idle', 'completed'].includes(read.result?.run.state), 'original execution terminal')
      const source = sourceRows.find(row => row.role === 'assistant' && row.turnId === sourceTurnId)
      const request = { type: 'reanswer', operationId: randomUUID(), sessionId, sourceTurnId }
      const replies = await win.webContents.executeJavaScript('Promise.all([window.videoTool.creative(' + JSON.stringify(request) + '),window.videoTool.creative(' + JSON.stringify(request) + ')])')
      assert.deepEqual(replies[0].result, replies[1].result)
      equal(replies[0].result?.accepted === true && replies[0].result?.operationId === request.operationId, 'same re-answer request receives the same accepted original operation')
      const rows = await wait(() => messages(sessionId), list => list.some(row => row.role === 'assistant' && row.turnId === request.operationId && row.status === 'completed'), 'distinct branch')
      const branch = rows.find(row => row.role === 'assistant' && row.turnId === request.operationId)
      assert.deepEqual(rows.find(row => row.id === source.id), source)
      equal(branch.id !== source.id && branch.answerSourceTurnId === sourceTurnId, 'separate answer is linked to the original without rewriting it')
      assert.deepEqual(rows.filter(row => row.role === 'user'), sourceRows.filter(row => row.role === 'user'))
      equal(fixture.evidence.length === 2 && fixture.evidence.every(row => row.emittedToolNames.length === 0), 'one source and one branch wire request, no tools or external effects')
      await wait(() => ipc({ type: 'readiness', sessionId }), read => read.result?.canSubmit && ['idle', 'completed'].includes(read.result?.run.state), 'branch execution terminal')
      const continuation = { type: 'continueAnswer', operationId: randomUUID(), sessionId, sourceAnswerId: source.id }
      const accepted = await ipc(continuation)
      const repeated = await ipc(continuation)
      assert.deepEqual(accepted, repeated)
      equal(accepted.result?.accepted === true, 'continue original answer is admitted once')
      const continuationRows = await wait(() => messages(sessionId), list => list.find(row => row.id === source.id)?.text !== source.text, 'continued original answer')
      const continued = continuationRows.find(row => row.id === source.id)
      equal(continued.turnId === sourceTurnId && continued.text.startsWith(source.text) && continued.text.length > source.text.length, 'suffix remains on original answer and turn')
      assert.deepEqual(continuationRows.map(row => row.id), rows.map(row => row.id))
      equal(fixture.evidence.length === 3 && fixture.evidence.every(row => row.emittedToolNames.length === 0), 'one original, one re-answer and one continuation wire request')
      fs.writeFileSync(receipt, JSON.stringify({ projectId, sessionId, sourceId: source.id, branchId: branch.id, continuedText: continued.text }, null, 2))
    }
    await finish()
  }).catch(error => void finish(error))
  await import(pathToFileURL(auditedMain ?? mainEntry).href).catch(error => finish(error))
  if (!finished) equal(!app.isReady(), 'production Main loaded before Electron ready')
}
module.exports = { resolveAuditRuntime, runChild }
if (require.main === module) {
  void launch().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
