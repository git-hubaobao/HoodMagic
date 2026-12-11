'use strict'

// Actual built application. Mutations use focused native Electron input only.
// executeJavaScript is limited to DOM observations and read-only public APIs.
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
assert(inside(path.join(config.root, 'tmp'), config.profile))
assert(inside(path.join(config.root, 'output'), config.output))
assert.equal(path.resolve(app.getPath('userData')), path.resolve(config.profile))
assert(['current', 'restart'].includes(config.phase))
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { version: 1, phase: config.phase, status: 'Unrun', checks: [], uiActions: [], captures: [], network: [], observations: {} }
const statePath = path.join(config.output, 'restart-state.json')
const top = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
const detail = '.settings-provider-detail'
const form = detail + ' .settings-provider-form'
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
const choose = async (selector, value) => {
  await click(selector)
  await click('[role=option][data-value=' + JSON.stringify(value) + ']')
  await key('Escape')
  await wait(() => ev(selector => document.querySelector(selector)?.getAttribute('aria-expanded') === 'false', selector),
    'choice committed and menu closed')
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
const providers = () => ev(() => window.videoTool.listProviderInstallations())
const models = () => ev(() => window.videoTool.listManagedProviderModels())
const editor = id => ev(id => window.videoTool.getProviderInstallationEditorData({ providerInstallationId: id }), id)
const value = selector => ev(selector => document.querySelector(selector)?.value, selector)
const installed = label => wait(async () => (await providers()).find(item => item.displayName === label), 'saved provider ' + label)
const ready = label => wait(() => ev(label =>
  document.querySelector('.settings-provider-detail h3')?.textContent.trim() === label &&
  document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false' &&
  Boolean([...document.querySelectorAll('.settings-provider-detail input[name=apiKey]')].some(input => !input.disabled && input.getClientRects().length > 0 && !input.closest('[hidden],[inert]'))), label), 'selected saved form ' + label)
const save = async (label, targetForm = form) => {
  await click(targetForm + ' button[type=submit]')
  const saved = await installed(label)
  await ready(label)
  await wait(() => value(form + ' input[name=apiKey]').then(value => value === ''), 'saved key is write-only')
  assert.equal(saved.configurationStatus.state, 'ready')
  assert(saved.fieldStatuses.some(field => field.key === 'apiKey' && field.configured))
  const publicData = await editor(saved.id)
  assert.equal(Object.hasOwn(publicData.editableValues, 'apiKey'), false, 'Editor must never return saved secrets')
  return saved
}
const newOfficial = async label => {
  const aria = await ev(label => [...document.querySelectorAll('.settings-provider-group')]
    .find(group => group.querySelector('strong')?.textContent.trim() === label)
    ?.querySelector('.settings-provider-group-add')?.getAttribute('aria-label'), label)
  assert(aria, 'Official provider entry exists: ' + label)
  await click('.settings-provider-group-add', aria)
  await wait(() => value(form + ' input[name=apiKey]').then(value => value === ''), 'new official form')
}
const nameAndKey = async (label, keyName, targetForm = form) => {
  await type(targetForm + ' input[aria-label="配置名称"]', label)
  await type(targetForm + ' input[name=apiKey]', 'provider-chain-synthetic-' + keyName)
}
const scope = value => choose(form + ' button[aria-label="选择服务"]', value)
const modelFor = (providerId, upstream) => wait(async () => (await models()).find(item =>
  item.providerInstallationId === providerId && item.upstreamModel === upstream && item.lifecycle === 'managed'),
'managed model ' + upstream)
const modelRow = upstream => ev(upstream => {
  const rows = [...document.querySelectorAll('.media-model-row')]
  const index = rows.findIndex(row => row.textContent.includes(upstream))
  return index < 0 ? null : '.media-model-row:nth-child(' + (index + 1) + ')'
}, upstream)
const setDefault = async (providerId, upstream) => {
  let model = await modelFor(providerId, upstream)
  const selector = await wait(() => modelRow(upstream), 'model row')
  if (!model.enabled) {
    await click(selector + ' button[aria-label="启用模型"]')
    model = await wait(async () => { const found = await modelFor(providerId, upstream); return found.enabled ? found : null }, 'enabled model')
  }
  if (!model.isDefault) {
    await click(selector + ' button[aria-label="设为默认模型"]')
    model = await wait(async () => { const found = await modelFor(providerId, upstream); return found.isDefault ? found : null }, 'default model')
  }
  return model
}
const preview = async () => {
  await click(detail + ' button', '拉取模型')
  await wait(() => ev(() => document.querySelectorAll('.settings-preview-row').length > 0), 'catalog preview rows')
}
const previewInfo = () => ev(() => [...document.querySelectorAll('.settings-preview-row')].map(row => ({
  upstream: row.querySelector('span > small')?.textContent,
  label: row.querySelector(':scope > input')?.getAttribute('aria-label'),
  disabled: row.querySelector(':scope > input')?.disabled, text: row.textContent,
})))
const addPreview = async (providerId, upstream) => {
  const row = (await previewInfo()).find(row => row.upstream === upstream)
  assert(row && !row.disabled, 'Reviewed preview row must be addable: ' + upstream)
  await click('.settings-preview-row > input', row.label)
  await click(top + ' footer button', '添加所选模型')
  await wait(() => ev(() => !document.querySelector('.settings-preview-list')), 'preview closed after checked addition')
  return modelFor(providerId, upstream)
}
const snapshot = () => ev(async () => {
  const providers = await window.videoTool.listProviderInstallations()
  const models = await window.videoTool.listManagedProviderModels()
  const installations = await Promise.all(providers.map(async provider => {
    const data = await window.videoTool.getProviderInstallationEditorData({ providerInstallationId: provider.id })
    return {
      id: provider.id, displayName: provider.displayName, definition: provider.providerDefinitionId,
      connectionKind: provider.connectionKind, scope: provider.serviceScope, enabled: provider.enabled,
      mediaKinds: provider.mediaKinds, fieldStatuses: provider.fieldStatuses, configurationStatus: provider.configurationStatus,
      editableValues: data.editableValues,
    }
  }))
  return {
    installations: installations.sort((a, b) => a.id.localeCompare(b.id)),
    models: models.map(model => ({
      id: model.id, installationId: model.providerInstallationId, upstreamModel: model.upstreamModel,
      displayName: model.displayName, mediaKind: model.mediaKind, lifecycle: model.lifecycle,
      enabled: model.enabled, isDefault: model.isDefault, availability: model.availability,
      supportState: model.supportState, catalogSource: model.catalogSource,
    })).sort((a, b) => a.id.localeCompare(b.id)),
  }
})
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.network.push({ method: details.method, origin: new URL(details.url).origin })
    callback({ cancel: true })
  })
  window = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) &&
    !w.webContents.isLoading()), 'built Main application window')
  window.setSize(1536, 1000); window.webContents.setBackgroundThrottling(false)
  window.show(); window.restore(); window.focus()
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('button[aria-label="设置"]'))), 'production App ready')
  result.runtime = { profile: app.getPath('userData'), appPath: app.getAppPath(), executable: process.execPath, versions: process.versions }
  await click('button[aria-label="设置"]')
  await click(top + ' button', '供应商')
  await wait(() => ev(() => Boolean(document.querySelector('.settings-provider-sidebar'))), 'real Settings provider page')
  if (config.phase === 'restart') {
    await check('full-restart-persistence', async () => {
      const expected = JSON.parse(fs.readFileSync(statePath, 'utf8'))
      assert.deepEqual(await snapshot(), expected, 'Connections, protocols, model identity and defaults must survive full process restart')
      for (const saved of expected.installations) {
        const sidebar = await ev(label => [...document.querySelectorAll('.settings-provider-sidebar nav button')]
          .find(button => button.textContent.trim() === label)?.getAttribute('title'), saved.displayName)
        if (sidebar) await click('.settings-provider-instance[title=' + JSON.stringify(sidebar) + ']')
        else {
          const definitionLabels = { 'openai-compatible': 'OpenAI', google: 'Google', minimax: 'MiniMax', volcengine: '火山引擎', bailian: '阿里云百炼' }
          if (saved.connectionKind === 'official')
            await click('.settings-provider-group > button:first-child', definitionLabels[saved.definition])
          await click('.settings-provider-sidebar nav button', saved.displayName)
        }
        await ready(saved.displayName)
        assert.equal(await value(form + ' input[name=baseUrl]'), saved.editableValues.baseUrl)
        assert.equal(await value(form + ' input[name=apiKey]'), '')
      }
      assert.equal(requests().length, 0)
      await capture('saved-connections-reopened')
      return { providerCount: expected.installations.length, modelCount: expected.models.length, noDiscoveryOnRestart: true }
    })
    assert.equal(result.network.length, 0)
    done(); return
  }
  assert.equal((await providers()).length, 0, 'Acceptance requires a fresh isolated profile')
  assert.equal((await models()).length, 0)
  let manual, google, builtin, ark, seed, bailianText, bailianVideo
  await check('native-manual-connection', async () => {
    await click('.settings-provider-sidebar > button', '添加供应商')
    const modalForm = top + ' form'
    await choose(modalForm + ' button[aria-label="接口类型"]', 'openai-compatible')
    await nameAndKey('Native manual settings', 'manual-settings', modalForm)
    await type(modalForm + ' input[name=baseUrl]', 'https://native-settings-fixture.invalid/v1')
    await click(modalForm + ' details summary')
    await choose(modalForm + ' button[aria-label="默认文本协议"]', 'responses')
    await choose(modalForm + ' button[aria-label="Chat token 预算参数（兼容模型）"]', 'max_tokens')
    manual = await save('Native manual settings', modalForm)
    assert.equal(manual.connectionKind, 'custom')
    assert.equal(manual.providerDefinitionId, 'openai-compatible')
    const data = await editor(manual.id)
    assert.equal(data.editableValues.baseUrl, 'https://native-settings-fixture.invalid/v1')
    assert.equal(data.editableValues.textProtocol, 'responses')
    assert.equal(data.editableValues.chatTokenParameter, 'max_tokens')
    assert.equal(requests().length, 0)
    await capture('manual-connection-saved')
    return { installationId: manual.id, persistedProtocol: 'responses', persistedTokenParameter: 'max_tokens' }
  })
  await check('native-manual-model-default', async () => {
    await click(detail + ' button', '添加模型')
    await type(top + ' input[name=upstream-model]', 'Org/Native-Settings.v1')
    await choose(top + ' button[aria-label="模型协议"]', 'openai-compatible-text-v1')
    await type(top + ' input:not([name])', 'Native manual text')
    await click(top + ' footer button', '添加模型')
    await wait(() => ev(() => !document.querySelector('.media-model-manual-form')), 'manual model dialog closed')
    const model = await setDefault(manual.id, 'Org/Native-Settings.v1')
    assert.equal(model.catalogSource, 'manual')
    assert.equal(model.mediaKind, 'text')
    assert.equal(requests().length, 0, 'Adding a manual model does not generate')
    await capture('manual-model-default')
    return { modelId: model.id, defaultSelected: true }
  })
  await check('google-native-directory', async () => {
    await newOfficial('Google')
    await scope('google.text')
    await nameAndKey('Native Google text', 'google-settings')
    await type(form + ' input[name=baseUrl]', 'https://generativelanguage.googleapis.com/v1beta')
    google = await save('Native Google text')
    assert.equal(google.serviceScope, 'google.text')
    const before = (await models()).map(model => model.id).sort()
    await preview()
    assert.deepEqual((await models()).filter(model => model.lifecycle === 'managed').map(model => model.id).sort(), before,
      'Preview must not add managed models')
    const rows = await previewInfo()
    assert(rows.some(row => row.upstream === 'gemini-3.8-flash' && !row.disabled))
    assert(rows.some(row => row.upstream === 'gemini-native-unreviewed' && row.disabled))
    assert(rows.every(row => row.text.includes('生成未验证')), 'Directory is not generation verification')
    assert.equal(requests().length, 1)
    assert.equal(requests()[0].path, '/v1beta/models')
    await capture('google-native-preview')
    await addPreview(google.id, 'gemini-3.8-flash')
    const model = await setDefault(google.id, 'gemini-3.8-flash')
    assert.equal((await models()).filter(model => model.providerInstallationId === google.id && model.lifecycle === 'managed').length, 1)
    assert.equal(model.catalogSource, 'hybrid')
    assert.equal(model.mediaKind, 'text')
    return { installationId: google.id, selectedModelId: model.id, rejectedUnreviewed: true, directoryRequests: 1 }
  })
  await check('builtin-no-invented-models', async () => {
    await newOfficial('MiniMax')
    await scope('minimax.video')
    await nameAndKey('Native MiniMax video', 'minimax-settings')
    builtin = await save('Native MiniMax video')
    const beforeRequests = requests().length
    const beforeModels = (await models()).filter(model => model.lifecycle === 'managed').map(model => model.id).sort()
    await preview()
    const rows = await previewInfo()
    assert(rows.length > 0 && rows.every(row => row.text.includes('内置目录')))
    assert.deepEqual((await models()).filter(model => model.lifecycle === 'managed').map(model => model.id).sort(), beforeModels)
    assert.equal(requests().length, beforeRequests, 'A built-in-only service must not invent /models')
    const selected = rows.find(row => !row.disabled)
    assert(selected, 'Built-in reviewed model is selectable')
    await capture('builtin-preview-no-network')
    await addPreview(builtin.id, selected.upstream)
    const model = await setDefault(builtin.id, selected.upstream)
    assert.equal(model.catalogSource, 'builtin')
    assert.equal(model.mediaKind, 'video')
    assert.equal(requests().length, beforeRequests)
    return { installationId: builtin.id, selectedModel: selected.upstream, directoryRequests: 0 }
  })
  await check('ark-seed-independent-drafts', async () => {
    await newOfficial('火山引擎')
    await scope('volcengine.ark-language-image-video')
    await nameAndKey('Native Ark', 'ark-draft')
    const arkUrl = 'https://ark.cn-beijing.volces.com/api/v3'
    assert.equal(await value(form + ' input[name=baseUrl]'), arkUrl)
    await scope('volcengine.seed-audio')
    assert.equal(await value(form + ' input[name=apiKey]'), '', 'Ark key must not enter the Seed draft')
    assert.equal(await value(form + ' input[name=baseUrl]'), 'https://openspeech.bytedance.com')
    await type(form + ' input[name=apiKey]', 'provider-chain-synthetic-seed-draft')
    await scope('volcengine.ark-language-image-video')
    assert.equal(await value(form + ' input[name=apiKey]'), 'provider-chain-synthetic-ark-draft')
    assert.equal(await value(form + ' input[name=baseUrl]'), arkUrl)
    await scope('volcengine.seed-audio')
    assert.equal(await value(form + ' input[name=apiKey]'), 'provider-chain-synthetic-seed-draft')
    await scope('volcengine.ark-language-image-video')
    ark = await save('Native Ark')
    assert.equal(ark.serviceScope, 'volcengine.ark-language-image-video')
    assert.equal(ark.mediaKinds.includes('audio'), false)
    const arkBefore = await editor(ark.id)
    await click(detail + ' button', '配置 Seed Audio 音频服务')
    const modalForm = top + ' form'
    await wait(() => value(modalForm + ' input[name=baseUrl]').then(value => value === 'https://openspeech.bytedance.com'), 'dedicated Seed Audio form')
    assert.equal(await value(modalForm + ' input[name=apiKey]'), '')
    await nameAndKey('Native Seed Audio', 'seed-saved', modalForm)
    seed = await save('Native Seed Audio', modalForm)
    assert.notEqual(ark.id, seed.id)
    assert.equal(seed.serviceScope, 'volcengine.seed-audio')
    assert.deepEqual(seed.mediaKinds, ['audio'])
    await type(form + ' input[name=apiKey]', 'provider-chain-synthetic-seed-rotated')
    seed = await save('Native Seed Audio')
    assert.deepEqual(await editor(ark.id), arkBefore, 'Seed key rotation cannot mutate Ark')
    assert.equal((await providers()).filter(provider => provider.providerDefinitionId === 'volcengine').length, 2)
    await capture('seed-independent-saved')
    return { arkInstallationId: ark.id, seedInstallationId: seed.id, independentDrafts: true, arkUnchangedAfterSeedRotation: true }
  })
  await check('bailian-service-roots', async () => {
    await newOfficial('阿里云百炼')
    await scope('bailian.text')
    const textRoot = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
    const nativeRoot = 'https://dashscope.aliyuncs.com/api/v1'
    assert.equal(await value(form + ' input[name=baseUrl]'), textRoot)
    await scope('bailian.video')
    assert.equal(await value(form + ' input[name=baseUrl]'), nativeRoot)
    await scope('bailian.text')
    assert.equal(await value(form + ' input[name=baseUrl]'), textRoot)
    await nameAndKey('Native Bailian text', 'bailian-text')
    bailianText = await save('Native Bailian text')
    assert.equal(bailianText.serviceScope, 'bailian.text')
    assert.deepEqual(bailianText.mediaKinds, ['text'])
    await newOfficial('阿里云百炼')
    await scope('bailian.video')
    await nameAndKey('Native Bailian video', 'bailian-video')
    bailianVideo = await save('Native Bailian video')
    assert.equal(bailianVideo.serviceScope, 'bailian.video')
    assert.deepEqual(bailianVideo.mediaKinds, ['video'])
    assert.equal((await editor(bailianText.id)).editableValues.baseUrl, textRoot)
    assert.equal((await editor(bailianVideo.id)).editableValues.baseUrl, nativeRoot)
    assert.notEqual(bailianText.id, bailianVideo.id)
    await capture('bailian-native-video-root')
    return { textInstallationId: bailianText.id, videoInstallationId: bailianVideo.id, textRoot, nativeRoot }
  })
  const saved = await snapshot()
  assert.equal(saved.installations.length, 7)
  assert.equal(saved.models.filter(model => model.lifecycle === 'managed').length, 3)
  assert.equal(JSON.stringify(saved).includes('provider-chain-synthetic-'), false, 'Readback snapshots must not contain keys')
  assert.equal(requests().length, 1, 'Only explicit Google catalog reading may touch synthetic transport')
  assert.equal(result.network.length, 0)
  fs.writeFileSync(statePath, JSON.stringify(saved, null, 2))
  result.restartPrepared = true
  done()
}).catch(done)
setTimeout(() => done(Error('Settings lifecycle acceptance deadline exceeded')), 450000)
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
