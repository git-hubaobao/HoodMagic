'use strict'

// Actual built application with isolated synthetic provider setup/rotation only.
// Local note actions use native input; observations and negative probes use real preload IPC.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (parent, target) => {
  const value = path.relative(path.resolve(parent), path.resolve(target))
  return value && value !== '..' && !value.startsWith('..' + path.sep) && !path.isAbsolute(value)
}
assert.equal(path.resolve(config.root), path.resolve(__dirname, '../../../..'))
assert.equal(path.resolve(config.applicationRoot), path.join(path.resolve(config.root), 'apps/video-tool'))
assert(inside(path.join(config.root, 'tmp/ark-local-drafts'), config.profile))
assert(inside(path.join(config.root, 'output/ark-local-drafts'), config.output))
assert.equal(fs.lstatSync(config.profile).isSymbolicLink(), false)
assert(process.argv.includes('--provider-chain-test'))
const fixturePath = process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
assert(fixturePath && inside(path.dirname(config.profile), fixturePath))
const transportFixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
assert.deepEqual(transportFixture.routes, [])
assert.equal(path.resolve(transportFixture.logPath), path.resolve(config.requestLog))
assert.equal(path.resolve(app.getPath('userData')), path.resolve(config.profile))
assert(['current', 'restart'].includes(config.phase))
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { version: 1, phase: config.phase, status: 'Unrun', checks: [], uiActions: [], captures: [], network: [], observations: {} }
const statePath = path.join(config.output, 'restart-state.json')
const top = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
const requests = () => fs.existsSync(config.requestLog)
  ? fs.readFileSync(config.requestLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
let window, completed = false
const done = error => {
  if (completed) return
  completed = true
  if (error) result.error = String(error.stack || error)
  result.status = error || result.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Passed'
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2))
  app.exit(result.status === 'Passed' ? 0 : 1)
}
process.on('uncaughtException', done)
process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create')
  .subscribe(() => done(Error('Unexpected actual Main network request')))
const wait = async (read, label, timeout = 45000) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  throw Error('Timed out: ' + label)
}
const ev = (fn, ...args) => window.webContents.executeJavaScript(
  '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
const key = async (keyCode, modifiers = []) => {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  if (keyCode === 'Enter' && modifiers.length === 0)
    window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  result.uiActions.push({ type: 'native-key', keyCode, modifiers })
  await delay(100)
}
const click = async (selector, label) => {
  window.show(); window.restore(); window.focus(); window.webContents.focus()
  const target = await wait(() => ev((selector, label) => {
    const element = [...document.querySelectorAll(selector)].find(item =>
      !item.disabled && item.getClientRects().length &&
      (label == null || item.textContent.trim() === label || item.getAttribute('aria-label') === label))
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = element.getBoundingClientRect()
    const points = [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
      { x: rect.x + Math.min(8, rect.width / 2), y: rect.y + rect.height / 2 }]
    const point = points.find(p => p.x > 0 && p.y > 0 && p.x < innerWidth && p.y < innerHeight &&
      element.contains(document.elementFromPoint(p.x, p.y)))
    return point ? { ...point, label: element.getAttribute('aria-label') || element.textContent.trim() } : null
  }, selector, label), 'unobscured enabled native target ' + selector + ' ' + (label ?? ''), 15000)
  const zoom = window.webContents.getZoomFactor()
  const point = { x: Math.round(target.x * zoom), y: Math.round(target.y * zoom) }
  window.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
  window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
  result.uiActions.push({ type: 'native-click', selector, label: target.label })
  await delay(180)
}
const type = async (selector, value) => {
  await click(selector)
  assert(await ev(selector => document.activeElement?.matches(selector), selector), 'Typing target must own focus')
  await key('A', ['control'])
  await window.webContents.insertText(value)
  assert(await ev((selector, value) => document.activeElement?.matches(selector) &&
    document.activeElement.value === value, selector, value), 'Native typing must reach the real control')
  result.uiActions.push({ type: 'native-text', selector,
    ...(selector.includes('apiKey') ? { syntheticSecret: true } : { value }) })
  await delay(160)
}
const capture = async name => {
  assert(await ev(() => [...document.querySelectorAll('input[name=apiKey]')].every(input => input.type === 'password')),
    'Never capture a visible credential')
  const file = config.phase + '-' + name + '.png'
  const image = await window.webContents.capturePage()
  assert.equal(image.isEmpty(), false)
  fs.writeFileSync(path.join(config.output, file), image.toPNG())
  result.captures.push({ name, file, evidence: 'Actual built Electron window capture' })
}
const check = async (id, action) => {
  const start = result.uiActions.length
  try {
    const observation = await action()
    result.checks.push({ id, status: 'Passed', uiActionRange: [start, result.uiActions.length], ...observation })
  } catch (error) {
    result.checks.push({ id, status: 'Failed', uiActionRange: [start, result.uiActions.length], error: String(error.stack || error) })
    result.observations.failureDom = await ev(() => ({
      text: document.body.innerText.slice(-12000),
      buttons: [...document.querySelectorAll('button')].filter(item => item.getClientRects().length)
        .map(item => ({ text: item.textContent.trim(), label: item.getAttribute('aria-label'), disabled: item.disabled })),
    })).catch(() => null)
    await capture(id + '-failure').catch(() => {})
    throw error
  }
}

const NOTE_LABEL = 'Synthetic Ark local note'
const NEXT_LABEL = 'Synthetic Ark current note'
let panel
const snapshot = modelConfigId => ev(modelConfigId =>
  window.videoTool.arkAssetDraftOperation({ operation: 'list', modelConfigId }), modelConfigId)
const assertLocalOnly = value => {
  assert(value.drafts.every(draft => draft.executionEligible === false &&
    ['unverified', 'stale'].includes(draft.status)), 'No draft may become executable or verified')
  assert.equal(JSON.stringify(value).includes('provider-chain-synthetic-'), false, 'Public notes must never expose synthetic keys')
}
const install = () => ev(async () => {
  const api = window.videoTool
  const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
  const installation = await api.upsertProviderInstallation({
    registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
    connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com/api/v3',
    apiKey: 'test-provider-chain-synthetic-ark-local-initial', displayName: 'Synthetic Ark local draft acceptance',
  })
  const model = await api.addManagedProviderModel({
    registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'doubao-seedance-2-0-260128',
  })
  await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
  return { installationId: installation.id, modelId: model.id, mediaKind: model.mediaKind, upstreamModel: model.upstreamModel }
})
const openPanel = async modelConfigId => {
  await click('button[aria-label="设置"]')
  await click(top + ' button', '模型管理')
  panel = await wait(() => ev(() => {
    const element = [...document.querySelectorAll('.settings-model-management-body > details.settings-resource-panel')]
      .find(item => item.querySelector(':scope > summary')?.textContent === 'Ark 资产本地草稿')
    if (!element) return null
    return '.settings-model-management-body > :nth-child(' + ([...element.parentElement.children].indexOf(element) + 1) + ')'
  }), 'actual Ark local draft Settings panel')
  await click(panel + ' > summary')
  assert(await ev(panel => document.querySelector(panel).textContent.includes('不是生成输入') &&
    document.querySelector(panel).textContent.includes('不会联网、上传、注册资产、接受协议或生成内容'), panel))
  await click(panel + ' > button', '读取已配置 Ark 账号')
  await wait(() => ev((panel, id) => [...document.querySelector(panel + ' > label:first-of-type select').options]
    .some(option => option.value === id), panel, modelConfigId), 'configured exact Ark model')
  const selector = panel + ' > label:first-of-type select'
  await click(selector); await key('End'); await key('Enter')
  await wait(() => ev((selector, id) => document.querySelector(selector).value === id, selector, modelConfigId),
    'native account selector committed exact model')
  assert.equal(requests().length, 0, 'Opening, local account read and selection must not use provider transport')
}
const refreshNotes = async () => {
  await click(panel + ' > button', '读取本地草稿')
  await wait(() => ev(panel => document.querySelector(panel).getAttribute('aria-busy') === 'false', panel), 'local draft list idle')
}
const noteRow = label => ev((panel, label) => {
  const rows = [...document.querySelectorAll(panel + ' > ul > li')]
  const index = rows.findIndex(row => row.querySelector('span')?.textContent.startsWith(label + ' · '))
  return index < 0 ? null : panel + ' > ul > li:nth-child(' + (index + 1) + ')'
}, panel, label)
const addNativeNote = async (label, assetUri) => {
  await type(panel + ' > label:nth-of-type(2) input', label)
  await type(panel + ' > label:nth-of-type(3) input', assetUri)
  await click(panel + ' > button', '保存本地未验证草稿')
  return wait(() => noteRow(label), 'native saved local note ' + label)
}
const selectNativeNote = async (label, modelConfigId) => {
  const row = await wait(() => noteRow(label), 'local note row')
  await click(row + ' button', '选择本地草稿')
  return wait(async () => {
    const current = await snapshot(modelConfigId)
    return current.selectedDraftId === current.drafts.find(draft => draft.label === label)?.draftId ? current : null
  }, 'native local selection persisted')
}
const viewRow = async label => {
  const selector = await noteRow(label)
  assert(selector, 'Expected visible local note row')
  // Scrolling is presentation only, never changing a product value or operation.
  await ev(selector => document.querySelector(selector).scrollIntoView({ block: 'center' }), selector)
  await delay(250)
}
const rejectRequest = request => ev(async request => {
  try { await window.videoTool.arkAssetDraftOperation(request); return false }
  catch { return true }
}, request)
const assertStaleView = async label => {
  const row = await noteRow(label)
  assert(row)
  assert(await ev(row => {
    const element = document.querySelector(row)
    return element.textContent.includes('已失效') && element.textContent.includes('账号配置已变化') &&
      [...element.querySelectorAll('button')].some(button => button.textContent === '选择本地草稿' && button.disabled) &&
      !element.querySelector('[aria-pressed="true"]')
  }, row), 'Stale note must be labelled and unselectable')
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.network.push({ method: details.method, origin: new URL(details.url).origin })
    callback({ cancel: true }); done(Error('Unexpected renderer network request'))
  })
  window = await wait(() => BrowserWindow.getAllWindows().find(item =>
    item.webContents.getURL().includes('/renderer/index.html') && !item.webContents.isLoading()), 'actual built App window')
  window.setSize(1536, 1000); window.webContents.setBackgroundThrottling(false)
  window.show(); window.restore(); window.focus()
  await wait(() => ev(() => Boolean(window.videoTool?.arkAssetDraftOperation &&
    document.querySelector('button[aria-label="设置"]'))), 'actual App and Ark preload ready')
  result.runtime = { profile: app.getPath('userData'), appPath: app.getAppPath(), executable: process.execPath, versions: process.versions }

  if (config.phase === 'restart') {
    const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    await check('cold-restart-persistence', async () => {
      const current = await snapshot(saved.modelId)
      assert.deepEqual(current, saved.snapshot, 'Cold restart must retain exact stale/current notes and local selection')
      assertLocalOnly(current)
      assert.equal(current.drafts.find(draft => draft.label === NOTE_LABEL)?.status, 'stale')
      assert.equal(current.selectedDraftId, current.drafts.find(draft => draft.label === NEXT_LABEL)?.draftId)
      await openPanel(saved.modelId); await refreshNotes(); await assertStaleView(NOTE_LABEL)
      const activeRow = await noteRow(NEXT_LABEL)
      assert(await ev(row => document.querySelector(row)?.textContent.includes('已选本地草稿（非生成输入）'), activeRow))
      await viewRow(NEXT_LABEL); await capture('persisted-stale-and-local-selection')
      return { modelId: saved.modelId, draftCount: current.drafts.length, staleRetained: true, selectedNoteRetained: true, providerRequests: 0 }
    })
    await check('local-remove-only', async () => {
      const row = await noteRow(NEXT_LABEL)
      await click(row + ' button', '移除本地记录')
      const current = await wait(async () => {
        const value = await snapshot(saved.modelId)
        return value.drafts.length === 1 && value.selectedDraftId === null ? value : null
      }, 'only selected local record removed')
      assertLocalOnly(current); assert.equal(current.drafts[0].label, NOTE_LABEL); assert.equal(current.drafts[0].status, 'stale')
      await assertStaleView(NOTE_LABEL)
      await viewRow(NOTE_LABEL); await capture('local-record-removed-no-remote-action')
      assert.equal(requests().length, 0)
      return { remainingDraftCount: 1, selectionCleared: true, remoteActions: 0 }
    })
  } else {
    const setup = await install()
    assert.equal(setup.mediaKind, 'video'); assert.equal(setup.upstreamModel, 'doubao-seedance-2-0-260128')
    result.observations.syntheticSetup = { ...setup, method: 'Fixture-only provider/model setup through actual IPC; generated synthetic key' }
    await check('native-local-note', async () => {
      await openPanel(setup.modelId)
      await addNativeNote(NOTE_LABEL, 'asset://ark_local_fixture_1')
      let current = await snapshot(setup.modelId)
      assertLocalOnly(current); assert.equal(current.drafts.length, 1); assert.equal(current.selectedDraftId, null)
      assert.equal(current.drafts[0].status, 'unverified')
      current = await selectNativeNote(NOTE_LABEL, setup.modelId)
      assertLocalOnly(current); assert.equal(current.selectedDraftId, current.drafts[0].draftId)
      await viewRow(NOTE_LABEL); await capture('unverified-local-selection-not-generation')
      return { draftId: current.drafts[0].draftId, executionEligible: false, nativeAddAndSelect: true, providerRequests: 0 }
    })
    await check('forged-authority-rejected', async () => {
      const before = await snapshot(setup.modelId)
      const base = { operation: 'addLocal', modelConfigId: setup.modelId, label: 'Forged note',
        assetUri: 'asset://forged_note', mediaKind: 'image' }
      const rejected = []
      for (const [field, value] of Object.entries({
        status: 'verified', executionEligible: true, scope: 'forged', ownerFingerprint: 'forged',
        credentialBindingId: 'forged', providerConnectionId: 'forged', consent: true,
      })) {
        assert(await rejectRequest({ ...base, [field]: value }), 'Forged authority field was accepted: ' + field)
        rejected.push(field)
      }
      for (const operation of ['verify', 'register', 'upload']) {
        assert(await rejectRequest({ operation, modelConfigId: setup.modelId }), 'Remote-like operation was accepted')
        rejected.push('operation:' + operation)
      }
      assert(await rejectRequest({ ...base, assetUri: 'https://example.invalid/source.png' }))
      assert.deepEqual(await snapshot(setup.modelId), before, 'Rejected probes must not mutate local records')
      assert.equal(requests().length, 0)
      return { rejected, invalidHttpsRejected: true, mutatedRecords: 0, providerRequests: 0 }
    })
    await check('untrusted-renderer-rejected', async () => {
      const before = await snapshot(setup.modelId)
      const page = path.join(path.dirname(config.profile), 'untrusted-note-probe.html')
      assert(inside(path.join(config.root, 'tmp/ark-local-drafts'), page))
      fs.writeFileSync(page, '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"></head><body>Isolated untrusted IPC probe</body></html>', { flag: 'wx' })
      const probe = new BrowserWindow({ show: false, webPreferences: {
        preload: path.join(config.applicationRoot, 'out/preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
      } })
      try {
        await probe.loadFile(page)
        assert(await probe.webContents.executeJavaScript('Boolean(window.videoTool?.arkAssetDraftOperation)'), 'Actual preload must exist for sender-trust probe')
        const rejected = await probe.webContents.executeJavaScript(
          '(async () => { try { await window.videoTool.arkAssetDraftOperation(' +
          JSON.stringify({ operation: 'addLocal', modelConfigId: setup.modelId, label: 'Untrusted note', assetUri: 'asset://untrusted_note', mediaKind: 'image' }) +
          '); return false } catch { return true } })()')
        assert.equal(rejected, true, 'Untrusted test window must not invoke Main local-note mutations')
      } finally { probe.destroy() }
      assert.deepEqual(await snapshot(setup.modelId), before)
      return { actualPreloadUsed: true, foreignWindowRejected: true, mutatedRecords: 0 }
    })
    await check('credential-rotation-stales', async () => {
      await ev(async installationId => {
        const api = window.videoTool
        const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
        await api.upsertProviderInstallation({
          registryFingerprint, providerInstallationId: installationId,
          credentialUpdates: { apiKey: { action: 'replace', value: 'provider-chain-synthetic-ark-local-rotated' } },
        })
      }, setup.installationId)
      result.uiActions.push({ type: 'synthetic-credential-rotation-fixture', scope: 'Isolated tmp profile only; no real credentials or security grants' })
      let current = await snapshot(setup.modelId)
      assertLocalOnly(current); assert.equal(current.drafts[0].status, 'stale')
      assert.equal(current.drafts[0].reason, 'account_changed'); assert.equal(current.selectedDraftId, null)
      assert(await rejectRequest({ operation: 'selectLocal', modelConfigId: setup.modelId, draftId: current.drafts[0].draftId }),
        'Stale local note selection must fail in Main too')
      await refreshNotes(); await assertStaleView(NOTE_LABEL)
      await viewRow(NOTE_LABEL); await capture('rotated-account-stale-unselectable')
      await addNativeNote(NEXT_LABEL, 'asset://ark_local_fixture_2')
      current = await selectNativeNote(NEXT_LABEL, setup.modelId)
      assertLocalOnly(current); assert.equal(current.drafts.length, 2)
      assert.equal(current.drafts.find(draft => draft.label === NOTE_LABEL).status, 'stale')
      assert.equal(current.drafts.find(draft => draft.label === NEXT_LABEL).status, 'unverified')
      fs.writeFileSync(statePath, JSON.stringify({ modelId: setup.modelId, installationId: setup.installationId, snapshot: current }, null, 2))
      result.restartPrepared = true
      return { staleSelectionCleared: true, staleReselectionRejected: true, newScopeNoteUnverified: true, providerRequests: 0 }
    })
  }
  assert.equal(requests().length, 0); assert.equal(result.network.length, 0)
  done()
}).catch(done)
setTimeout(() => done(Error('Ark local draft application acceptance deadline exceeded')), 210000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
