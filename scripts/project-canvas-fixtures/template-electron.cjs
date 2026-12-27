'use strict'
// Only the native file selection is scripted. The app creates the files, registers
// domains, launches its own project processes and waits for their normal receipts.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { connect, wait } = require('../media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./inspector-port.cjs')
const { applicationRoot } = require('./toolbox-electron.cjs')

async function isolate(driver) {
  await driver.main(() => {
    const audit = globalThis.__mediaInAppAudit
    const cp = process.getBuiltinModule('child_process'), spawn = cp.spawn
    const path = process.getBuiltinModule('path')
    audit.pickers = []
    for (const kind of ['open', 'save']) {
      audit.electron.dialog[kind === 'open' ? 'showOpenDialog' : 'showSaveDialog'] = async (...args) => {
        const choice = audit.nextChoice
        audit.nextChoice = null
        const extensions = args.at(-1)?.filters?.flatMap(f => f.extensions)
        if (choice?.examples) {
          const properties = args.at(-1)?.properties ?? []
          const matched = kind === 'open' && extensions?.slice().sort().join(',') === 'jpeg,jpg,png' &&
            properties.includes('openFile') && properties.includes('multiSelections') && !properties.includes('openDirectory')
          const filePaths = matched ? choice.examples : []
          audit.pickers.push({ kind, extensions, properties, matched, filePaths })
          return { canceled: !filePaths.length, filePaths }
        }
        const matched = choice?.kind === kind && extensions?.length === 1 && extensions[0] === choice.extension
        const file = matched && choice.file
        audit.pickers.push({ kind, extensions, matched, file: file || null })
        if (file && choice.port) audit.expectedLaunch = choice
        return kind === 'open' ? { canceled: !file, filePaths: file ? [file] : [] } : { canceled: !file, filePath: file || '' }
      }
    }
    cp.spawn = function (exe, args, options) {
      const domain = exe === process.execPath && Array.isArray(args) && args.find(a => a.startsWith('--hoodmagic-project='))
      if (!domain) return spawn(exe, args, options)
      const launch = audit.expectedLaunch
      audit.expectedLaunch = null
      const profile = args.find(a => a.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length)
      const key = domain.slice('--hoodmagic-project='.length)
      if (!launch || audit.child?.exitCode === null || !/^[a-f0-9-]{36}$/.test(key) ||
        profile !== path.join(audit.electron.app.getPath('userData'), 'project-domains', key, 'profile') ||
        JSON.parse(audit.fs.readFileSync(path.join(profile, '../instance.json'), 'utf8')).file !== launch.file) {
        throw Error('Unexpected project launch or profile')
      }
      audit.profile = profile
      audit.child = spawn(exe, [...args, `--inspect=127.0.0.1:${launch.port}`, '--use-angle=d3d11-warp'], options)
      return audit.child
    }
    process.getBuiltinModule('module').syncBuiltinESMExports()
  })
}

async function choose(driver, run, kind, extension, file = null, port = null) {
  if (file) {
    assert.equal(path.dirname(file), run)
    assert.equal(path.extname(file), `.${extension}`)
    assert.equal(fs.existsSync(file), kind === 'open')
    if (kind === 'open') assert.equal(fs.realpathSync(file), file)
  }
  await armPicker(driver, { kind, extension, file, port })
}

async function chooseExamples(driver, run, examples) {
  for (const file of examples) {
    assert.equal(path.dirname(file), path.join(run, 'synthetic-images'))
    assert.match(path.basename(file), /^private-\d+\.(png|jpe?g)$/)
    assert.equal(fs.realpathSync(file), file)
    const stat = fs.lstatSync(file)
    assert.ok(stat.isFile() && stat.nlink === 1)
  }
  await armPicker(driver, { examples })
}

async function armPicker(driver, choice) {
  await driver.main(choice => {
    const audit = globalThis.__mediaInAppAudit
    if (audit.nextChoice || audit.expectedLaunch) throw Error('Previous picker not consumed')
    audit.nextChoice = choice
  }, choice)
}

async function verifyPickers(driver, trace, count) {
  trace.pickers = await driver.main(() => globalThis.__mediaInAppAudit.pickers)
  assert.equal(trace.pickers.length, count)
  for (const picker of trace.pickers) assert.equal(picker.matched, true, JSON.stringify(picker))
}

const childState = host => host.main(() => {
  const { child, profile } = globalThis.__mediaInAppAudit
  return child && { pid: child.pid, exitCode: child.exitCode, profile }
})

async function projectWindow(host, { run, output, report }, name, file, kind, trigger, inspect) {
  const trace = report[name] = { actions: [], inputs: [], captures: [] }
  const port = await inspectorPort()
  await choose(host, run, kind, 'hoodcreative', file, port)
  let child
  try {
    await trigger()
    const state = await wait(async () => {
      const state = await childState(host)
      return state?.exitCode === null && state
    }, `${name} project process`)
    assert.ok(state.pid && state.profile.startsWith(path.join(run, kind === 'save' ? 'host' : 'cold', 'profile/project-domains') + path.sep))
    trace.pid = state.pid
    child = await connect({ applicationRoot, profile: state.profile, port, output, bootstrapSettleMs: 1200,
      retainInspectorPromises: true }, state, trace)
    assert.equal(await child.main(() => process.pid), state.pid)
    await isolate(child)
    assert.equal(await child.evaluate(() => window.videoTool.projectFileWindow), true)
    await inspect(child, trace)
    await verifyPickers(child, trace, 0)
  } finally {
    try {
      if (child) {
        await child.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 200) })
        await child.finish()
        await wait(async () => (await childState(host)).exitCode !== null, `${name} project exit`, 12000)
      }
    } finally {
      await host.main(() => {
        const { child } = globalThis.__mediaInAppAudit
        if (child?.exitCode === null) child.kill()
      })
    }
  }
  trace.exitCode = (await childState(host)).exitCode
  assert.equal(trace.exitCode, 0)
  assert.deepEqual(trace.network, [])
  assert.deepEqual(trace.consoleErrors, [])
}

module.exports = { isolate, choose, chooseExamples, verifyPickers, projectWindow }
