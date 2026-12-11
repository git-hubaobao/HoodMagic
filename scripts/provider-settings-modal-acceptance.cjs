'use strict'

// Full production Main/Preload/Renderer, with a fresh profile and synthetic
// directory only. --baseline substitutes HEAD modal CSS at bundle time; no
// shared source file or existing out/release directory is changed.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const baseline = process.argv.includes('--baseline')
const git = (args) => cp.execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/provider-settings-modal'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/provider-settings-modal/run-'))
  const output = path.join(root, 'output/provider-settings-modal', path.basename(temporary))
  fs.mkdirSync(output, { recursive: true })
  const isolatedApp = path.join(temporary, 'application')
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(isolatedApp)
  fs.mkdirSync(profile)
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(isolatedApp, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(temporary, 'node_modules'), 'junction')
  write(path.join(isolatedApp, 'package.json'), {
    name: 'hoodmagic-modal-acceptance',
    version: '1.0.0',
    main: 'out/main/index.js',
    type: 'module',
  })
  const report = {
    status: 'Unrun',
    baseline,
    startedAt: new Date().toISOString(),
    temporary,
    output,
    evidenceClass: 'isolated full source Electron application; synthetic directory; native sendInputEvent',
    branch: git(['branch', '--show-current']),
    head: git(['rev-parse', 'HEAD']),
    sourceFiles: {},
    inputs: [],
    actions: [],
    captures: [],
    checks: [],
    bundle: 'Unrun',
    packaging: 'Unrun',
    realSuppliers: 'Unrun',
    physicalWindowsIme: 'Unrun',
    controls: ['test-owned synthetic provider directory', 'test-owned delayed IPC removal acknowledgement'],
  }
  for (const file of [
    'src/renderer/src/components/modal-surface.css',
    'src/renderer/src/hooks/modalBackground.ts',
    'src/renderer/src/hooks/useModalFocus.ts',
    'src/renderer/src/components/settings/ProviderInstallationRemovalDialog.tsx',
    'src/renderer/src/components/settings/useProviderInstallationSettings.ts',
    'src/main/media/installations/ProviderInstallationRemovalService.ts',
    'src/shared/providerInstallationContracts.ts',
  ])
    report.sourceFiles[file] = hash(path.join(applicationRoot, file))
  const configPath = path.join(temporary, 'electron.vite.config.mts')
  const baselineCss = baseline
    ? git(['show', 'HEAD:apps/video-tool/src/renderer/src/components/modal-surface.css'])
    : null
  if (baselineCss !== null)
    report.baselineCssIdentity = {
      origin: 'HEAD:apps/video-tool/src/renderer/src/components/modal-surface.css',
      sha256: crypto.createHash('sha256').update(baselineCss).digest('hex'),
    }
  const configSource = `
import current from ${JSON.stringify(path.join(applicationRoot, 'electron.vite.config.ts').replaceAll('\\', '/'))};
const dir=${JSON.stringify(path.join(isolatedApp, 'out').replaceAll('\\', '/'))};
const baseline=${JSON.stringify(baselineCss)};
export default {
  ...current,
  main:{...current.main,build:{...current.main.build,outDir:dir+'/main',emptyOutDir:true}},
  preload:{...current.preload,build:{...current.preload.build,outDir:dir+'/preload',emptyOutDir:true}},
  renderer:{...current.renderer,plugins:[...current.renderer.plugins,...(baseline===null?[]:[{
    name:'isolated-modal-css-baseline',enforce:'pre',
    load(id){if(id.replaceAll('\\\\','/').endsWith('/src/renderer/src/components/modal-surface.css'))return baseline}
  }])],build:{...current.renderer.build,outDir:dir+'/renderer',emptyOutDir:true}}
};`
  fs.writeFileSync(configPath, configSource)
  write(path.join(output, 'run-manifest.json'), report)
  console.log(`Evidence: ${output}`)
  const cli = path.join(path.dirname(req.resolve('electron-vite/package.json')), 'bin/electron-vite.js')
  const build = cp.spawnSync(process.execPath, [cli, 'build', '--config', configPath], {
    cwd: applicationRoot,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
  })
  fs.writeFileSync(path.join(output, 'isolated-bundle.log'), String(build.stdout) + String(build.stderr))
  report.bundle = build.status === 0 ? 'Passed' : 'Failed'
  if (build.status !== 0) {
    report.status = 'Blocked'
    report.error = 'Isolated source bundle failed. See isolated-bundle.log.'
    write(path.join(output, 'report.json'), report)
    throw Error(report.error)
  }
  const builtFiles = fs
    .readdirSync(path.join(isolatedApp, 'out'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath || entry.path, entry.name))
  report.buildIdentity = Object.fromEntries(builtFiles.map((file) => [path.relative(isolatedApp, file), hash(file)]))
  const fixtureFile = path.join(temporary, 'directory.json')
  const requestLog = path.join(output, 'directory-requests.ndjson')
  write(fixtureFile, {
    logPath: requestLog,
    captureNativeRequests: true,
    routes: [
      {
        host: 'modal-fixture.invalid',
        method: 'GET',
        path: '/v1/models',
        json: { data: [{ id: 'gpt-5.5' }, { id: 'gpt-image-2' }] },
      },
    ],
  })
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  const config = { root, applicationRoot, profile, output, port, packaged: false }
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const child = cp.spawn(
    req('electron'),
    [
      isolatedApp,
      `--user-data-dir=${profile}`,
      '--provider-chain-test',
      `--inspect=127.0.0.1:${port}`,
      '--use-angle=d3d11-warp',
    ],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let processLog = '',
    driver
  child.stdout.on('data', (bytes) => {
    processLog += bytes
  })
  child.stderr.on('data', (bytes) => {
    processLog += bytes
  })
  const deadline = setTimeout(() => child.kill(), 180000)
  try {
    driver = await connect(config, child, report)
    const { evaluate, click, key, type, wait, capture, main } = driver
    await driver.surface(1280, 900)
    await wait(
      () => evaluate(() => Boolean(window.videoTool && document.querySelector('.topbar-settings-button'))),
      'production App ready',
    )
    await main(() => {
      const audit = globalThis.__mediaInAppAudit
      const handlers = audit.electron.ipcMain._invokeHandlers
      const channel = 'video-tool:inspect-provider-installation-removal'
      const original = handlers.get(channel)
      if (typeof original !== 'function') throw Error('Production inspection handler missing')
      audit.removalInspections = 0
      handlers.set(channel, (...args) => {
        audit.removalInspections++
        return original(...args)
      })
    })
    const installations = await evaluate(async () => {
      const { registryFingerprint } = await window.videoTool.listProviderInstallationDefinitions()
      const result = []
      for (const displayName of ['Modal acceptance query', 'Modal acceptance leave', 'Modal acceptance failure']) {
        const saved = await window.videoTool.upsertProviderInstallation({
          registryFingerprint,
          providerDefinitionId: 'openai-compatible',
          connectionKind: 'custom',
          displayName,
          url: 'https://modal-fixture.invalid/v1',
          apiKey: 'test-provider-chain-synthetic-m',
        })
        result.push({ id: saved.id, displayName })
      }
      return result
    })
    report.fixtureInstallations = installations
    await click('.topbar-settings-button')
    await wait(
      () => evaluate(() => Boolean(document.querySelector('.settings-modal .settings-provider-sidebar'))),
      'real settings provider page',
    )
    const chooseProvider = async (label) => {
      const labels = await evaluate(
        (label) =>
          [...document.querySelectorAll('.settings-provider-sidebar nav button')]
            .filter((button) => button.querySelector('strong')?.textContent === label)
            .map((button) => button.textContent.trim()),
        label,
      )
      await click('.settings-provider-sidebar nav button', labels)
      await wait(
        () =>
          evaluate(
            (label) =>
              document.querySelector('.settings-provider-detail h3')?.textContent === label &&
              document.querySelector('input[name=baseUrl]')?.value === 'https://modal-fixture.invalid/v1' &&
              document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false',
            label,
          ),
        'selected provider editor',
      )
    }
    const topDialog = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
    const removal = `${topDialog} .settings-dialog-body`
    const openRemoval = async () => {
      await click('.settings-provider-menu-trigger > button')
      await click('[role=menuitem]', ['移除供应商'])
      await wait(
        () => evaluate((selector) => Boolean(document.querySelector(selector)), removal),
        'inline removal within real parent',
      )
    }
    await chooseProvider('Modal acceptance query')
    await openRemoval()
    await wait(
      () => evaluate((selector) => !document.querySelector(`${selector} footer .primary-button`)?.disabled, topDialog),
      'removal inspection allows',
    )
    const state = await evaluate((selector) => {
      const dialog = document.querySelector(selector)
      const backdrop = dialog.closest('.modal-surface-backdrop')
      const parent = backdrop.parentElement.closest('.settings-modal')
      const button = [...dialog.querySelectorAll('button')].find((button) => button.textContent.trim() === '重新检查')
      const rect = button.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return {
        actualParent: Boolean(parent),
        pointerEvents: getComputedStyle(backdrop).pointerEvents,
        top: backdrop.dataset.modalTop,
        parentTop: parent?.closest('.modal-surface-backdrop').dataset.modalTop,
        parentBodyInert: Boolean(parent?.querySelector('.settings-provider-header')?.closest('[inert]')),
        nativeTargetHit: button.contains(hit),
        notificationOwner: parent?.dataset.notificationOwnerId,
      }
    }, topDialog)
    report.readback = state
    await capture(baseline ? 'baseline-nested-removal' : 'fixed-nested-removal')
    if (!state.actualParent) throw Error('Removal is not nested inside the actual settings modal')
    if (!state.parentBodyInert) throw Error('Background settings provider branch is not inert')
    if (baseline && !state.nativeTargetHit) {
      const point = await evaluate((selector) => {
        const button = [...document.querySelector(selector).querySelectorAll('button')].find(
          (button) => button.textContent.trim() === '重新检查',
        )
        const rect = button.getBoundingClientRect()
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      }, topDialog)
      const before = await main(() => globalThis.__mediaInAppAudit.removalInspections)
      // Deliberately send genuine native input to the visible button position.
      // The old inherited pointer rule prevents its event from reaching React.
      await driver.point(point.x, point.y)
      const after = await main(() => globalThis.__mediaInAppAudit.removalInspections)
      report.nativeBaselineFailure = { before, after, point, transport: 'Electron webContents.sendInputEvent' }
      if (after !== before) throw Error('HEAD CSS baseline unexpectedly accepted the native recheck')
      throw Error(
        'Native mouse did not reach the recheck button: inherited pointer-events:none left its target occluded',
      )
    }
    // A failing baseline remains Failed: the same native action must reach
    // the product button before any subsequent regression can be credited.
    const beforeRecheck = await main(() => globalThis.__mediaInAppAudit.removalInspections)
    await click(`${topDialog} button`, ['重新检查'])
    await wait(
      () => main(() => globalThis.__mediaInAppAudit.removalInspections).then((count) => count > beforeRecheck),
      'native recheck reaches Main',
    )
    report.nativeRecheck = {
      before: beforeRecheck,
      after: await main(() => globalThis.__mediaInAppAudit.removalInspections),
    }
    await key('Tab')
    if (!(await evaluate((selector) => document.querySelector(selector)?.contains(document.activeElement), topDialog)))
      throw Error('Native Tab escaped the top removal modal')
    await key('Escape')
    await wait(() => evaluate((selector) => !document.querySelector(selector), removal), 'Escape closes top child only')
    if (!(await evaluate(() => Boolean(document.querySelector('.settings-modal')))))
      throw Error('Escape closed the parent settings unexpectedly')
    report.checks.push('real-settings-inline-native-mouse-tab-escape-parent-retained')

    // Read-only controlled directory preview uses the real Main transport.
    await click('.settings-provider-detail button', ['拉取模型'])
    await wait(
      () => evaluate((selector) => Boolean(document.querySelector(`${selector} .settings-preview-row`)), topDialog),
      'controlled directory preview',
    )
    await click(`${topDialog} input[type=search]`)
    await type('gpt')
    if (
      !(await evaluate(
        (selector) => document.querySelector(`${selector} input[type=search]`)?.value === 'gpt',
        topDialog,
      ))
    )
      throw Error('Native preview search did not receive text')
    await capture('portal-directory-native-search')
    await click(topDialog + ' footer button', ['取消'])
    report.checks.push('real-settings-portal-directory-native-search-cancel')
    await click('.settings-provider-detail button', ['添加模型'])
    await wait(
      () => evaluate((selector) => Boolean(document.querySelector(selector + ' .media-model-manual-form')), topDialog),
      'manual model dialog',
    )
    await click(topDialog + ' input', undefined, 0)
    await type('modal-test-text')
    if (
      !(await evaluate(
        (selector) =>
          [...document.querySelectorAll(selector + ' input')].some((input) => input.value === 'modal-test-text'),
        topDialog,
      ))
    )
      throw Error('Native manual model input did not persist')
    await capture('portal-manual-model-native-input')
    await evaluate(() =>
      document.activeElement.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })),
    )
    await key('Escape')
    if (
      !(await evaluate(
        (selector) => Boolean(document.querySelector(selector + ' .media-model-manual-form')),
        topDialog,
      ))
    )
      throw Error('Native Escape dismissed the modal during the controlled IME composition')
    await evaluate(() =>
      document.activeElement.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })),
    )
    await key('Escape')
    report.checks.push('real-settings-portal-manual-native-input-composition-escape')

    await click('.settings-provider-detail form input', undefined, 0)
    await key('A', ['control'])
    await type('Modal draft retained')
    await key('Escape')
    await wait(
      () => evaluate(() => Boolean(document.querySelector('.settings-discard-panel'))),
      'real unsaved-settings confirmation portal',
    )
    await capture('portal-settings-leave-confirmation')
    await click('.settings-discard-panel button', ['继续编辑'])
    if (
      !(await evaluate(
        () => document.querySelector('.settings-provider-detail form input')?.value === 'Modal draft retained',
      ))
    )
      throw Error('Settings leave confirmation lost the native edit')
    await click('.settings-provider-detail form button', ['取消更改'])
    report.checks.push('real-settings-native-editor-portal-leave-confirmation-draft-retained')

    // Only acknowledgement is delayed; the real Main deletion handler and
    // transaction execute once. No Renderer bridge or configuration is patched.
    await main(() => {
      const audit = globalThis.__mediaInAppAudit
      const handlers = audit.electron.ipcMain._invokeHandlers
      const channel = 'video-tool:remove-provider-installation'
      const original = handlers.get(channel)
      if (typeof original !== 'function') throw Error('Production removal handler missing')
      audit.removalCalls = 0
      audit.releaseRemovalAcknowledgement = null
      handlers.set(channel, async (...args) => {
        audit.removalCalls++
        const result = await original(...args)
        await new Promise((resolve) => {
          audit.releaseRemovalAcknowledgement = resolve
        })
        return result
      })
    })
    await openRemoval()
    await click(topDialog + ' footer button', ['移除供应商'])
    await wait(
      () =>
        evaluate(
          (selector) =>
            [...document.querySelectorAll(selector + ' button')].some(
              (button) => button.textContent.trim() === '查询提交结果' && !button.disabled,
            ),
          topDialog,
        ),
      'unknown acknowledgement query available',
    )
    await capture('pending-main-acknowledgement-query')
    await click(topDialog + ' button', ['查询提交结果'])
    await wait(
      () =>
        evaluate(
          () => !document.querySelector('.settings-provider-sidebar')?.textContent.includes('Modal acceptance query'),
        ),
      'Main result query removes stale UI',
    )
    if ((await main(() => globalThis.__mediaInAppAudit.removalCalls)) !== 1)
      throw Error('Result query repeated deletion')
    await main(() => globalThis.__mediaInAppAudit.releaseRemovalAcknowledgement())
    report.checks.push('real-main-published-removal-query-with-delayed-acknowledgement-single-write')

    await chooseProvider('Modal acceptance leave')
    await openRemoval()
    await click(topDialog + ' footer button', ['移除供应商'])
    await wait(
      () =>
        evaluate(
          (selector) =>
            [...document.querySelectorAll(selector + ' footer button')].some(
              (button) => button.textContent.trim() === '取消' && !button.disabled,
            ),
          topDialog,
        ),
      'can leave long acknowledgement wait',
    )
    await click(topDialog + ' footer button', ['取消'])
    await wait(() => evaluate((selector) => !document.querySelector(selector), removal), 'leave removal waiting only')
    if (
      !(await evaluate(() => document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false'))
    )
      throw Error('Leaving deletion still locks the provider settings page')
    await capture('pending-main-acknowledgement-left')
    await main(() => globalThis.__mediaInAppAudit.releaseRemovalAcknowledgement())
    await wait(
      () =>
        evaluate(
          () => !document.querySelector('.settings-provider-sidebar')?.textContent.includes('Modal acceptance leave'),
        ),
      'late acknowledgement refreshes parent',
    )
    if ((await main(() => globalThis.__mediaInAppAudit.removalCalls)) !== 2)
      throw Error('Leaving waiting repeated a mutation')
    report.checks.push('real-main-removal-leave-no-cancel-late-refresh-unlocked-parent')
    await capture('both-fixture-installations-removed')
    await chooseProvider('Modal acceptance failure')
    await openRemoval()
    await wait(
      () => evaluate((selector) => !document.querySelector(selector + ' footer .primary-button')?.disabled, topDialog),
      'failure fixture current confirmation',
    )
    // A real concurrent Main configuration edit invalidates the confirmation.
    // The resulting rejection comes from the production service, not a mock.
    const failureInstallation = installations.find((item) => item.displayName === 'Modal acceptance failure')
    await evaluate(async (id) => {
      const { registryFingerprint } = await window.videoTool.listProviderInstallationDefinitions()
      await window.videoTool.upsertProviderInstallation({
        registryFingerprint,
        providerInstallationId: id,
        displayName: 'Modal acceptance changed concurrently',
      })
    }, failureInstallation.id)
    await click(topDialog + ' footer button', ['移除供应商'])
    await wait(
      () => evaluate((selector) => Boolean(document.querySelector(selector + ' [role=alert]')), topDialog),
      'production Main rejects stale removal confirmation',
    )
    const ownedFailure = await evaluate((selector) => {
      const dialog = document.querySelector(selector)
      return [...document.querySelectorAll('[role=alert]')]
        .filter((element) => element.getClientRects().length)
        .every((element) => dialog.contains(element))
    }, topDialog)
    if (!ownedFailure) throw Error('Removal failure leaked out of its confirmation owner')
    await capture('actual-main-state-changed-removal-failure')
    await click(topDialog + ' footer button', ['取消'])
    const preserved = await evaluate(
      async (id) => (await window.videoTool.listProviderInstallations()).some((item) => item.id === id),
      failureInstallation.id,
    )
    if (!preserved) throw Error('Rejected removal deleted its provider')
    report.checks.push('real-main-stale-confirmation-failure-owned-and-native-cancel-preserves-provider')
    report.requests = fs.existsSync(requestLog)
      ? fs
          .readFileSync(requestLog, 'utf8')
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : []
    if (report.requests.some((request) => request.method !== 'GET' || request.path !== '/v1/models'))
      throw Error('Unexpected generation or write request')
    if (
      !report.requests.length ||
      report.requests.some((request) => request.authType !== 'bearer-synthetic' || !request.matched)
    )
      throw Error('Synthetic fixture credential did not match the provider-chain authentication contract')
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error?.stack || error)
    if (driver) await driver.capture('failure').catch(() => {})
    if (baseline) report.expectedBaselineFailure = report.error.includes('occluded')
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
    if (driver)
      await driver.finish().catch((error) => {
        report.finishError = String(error)
      })
    child.kill()
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
    write(path.join(output, 'report.json'), report)
    console.log(`${report.status}: ${output}`)
    if (report.error) console.error(report.error)
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
