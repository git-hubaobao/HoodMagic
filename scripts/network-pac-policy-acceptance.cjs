'use strict'

// Reproducible real-Electron PAC acceptance. The only built product modules are
// the current Main policy/configuration service; no runtime source is patched.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const appRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(appRoot, 'package.json'))
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))
const replayIndex = process.argv.indexOf('--replay-report')
const replayReport = replayIndex < 0 ? undefined : process.argv[replayIndex + 1]
const within = (parent, target) => {
  const relative = path.relative(parent, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

async function run() {
  const parent = path.join(root, 'tmp/network-pac-policy')
  fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'run-'))
  const output = path.join(root, 'output/network-pac-policy', path.basename(temporary))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(output, { recursive: true })
  fs.mkdirSync(profile)
  fs.symlinkSync(path.join(appRoot, 'node_modules'), path.join(temporary, 'node_modules'), 'junction')
  const sources = [
    'apps/video-tool/src/main/media/runtime/ProviderHttpTransportPolicy.ts',
    'apps/video-tool/src/main/network/MainNetworkConnectors.ts',
    'apps/video-tool/src/main/network/NetworkConfigurationService.ts',
    'apps/video-tool/src/shared/ipc/networkConfiguration.ts',
  ]
  const snapshots = new Map(
    sources.map((file) => [
      path.join(root, file).replaceAll('\\', '/'),
      fs.readFileSync(path.join(root, file), 'utf8'),
    ]),
  )
  const manifest = {
    startedAt: new Date().toISOString(),
    temporary,
    output,
    profile,
    branch: cp.execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim(),
    head: cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    evidenceClass:
      'real Electron non-persist Session.resolveProxy PAC + bundled production Main policy + real loopback TLS/CONNECT',
    sourceFiles: Object.fromEntries([...snapshots].map(([file, source]) => [file, hash(source)])),
    scripts: Object.fromEntries(
      [__filename, path.join(__dirname, 'network-pac-policy/fixture.cjs')].map((file) => [
        file,
        hash(fs.readFileSync(file)),
      ]),
    ),
    bundle: 'Unrun',
    fullApplicationUi: 'Unrun',
    packaging: 'Unrun',
    realSuppliers: 'Unrun',
    windowsProxyOrVpn: 'Unrun',
    controls: [
      'fresh tmp profile; non-persist partition; setProxy only on that Session',
      'PAC served on random loopback HTTP port and contains no DNS helper',
      'Node socket/DNS guards allow only controlled loopback services',
      'explicit ephemeral fixture CA; normal TLS and hostname verification remain enabled',
      'isolated tmp configuration adapter; no application data or credentials loaded',
      'no fetch/resolveProxy/connector stub; production source snapshot hashes recorded',
    ],
  }
  const reportPath = path.join(output, 'report.json')
  write(path.join(output, 'run-manifest.json'), manifest)
  console.log(`Evidence: ${output}`)
  let child
  let report
  try {
    const certificate = path.join(temporary, 'fixture.crt')
    const privateKey = path.join(temporary, 'fixture.key')
    const openssl =
      process.platform === 'win32' && fs.existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
        ? 'C:/Program Files/Git/usr/bin/openssl.exe'
        : 'openssl'
    cp.execFileSync(
      openssl,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        privateKey,
        '-out',
        certificate,
        '-days',
        '2',
        '-subj',
        '/CN=*.pac-fixture.invalid',
        '-addext',
        'subjectAltName=DNS:*.pac-fixture.invalid,IP:127.0.0.1',
      ],
      { windowsHide: true, stdio: 'ignore' },
    )
    manifest.fixtureCertificateSha256 = hash(fs.readFileSync(certificate))
    if (replayIndex >= 0 && !replayReport) throw Error('--replay-report requires an existing acceptance report')
    if (replayReport) {
      // Replay an immutable previously built product snapshot in a new profile,
      // with today's fixture. Never rewrite or roll back shared runtime files.
      const originalReport = fs.realpathSync(path.resolve(root, replayReport))
      if (!within(path.join(root, 'output/network-pac-policy'), originalReport))
        throw Error('Replay report must belong to this repository PAC acceptance output')
      const original = JSON.parse(fs.readFileSync(originalReport, 'utf8'))
      if (
        JSON.stringify(Object.keys(original.sourceFiles ?? {}).sort()) !== JSON.stringify([...snapshots.keys()].sort())
      )
        throw Error('Replay source manifest must contain only the known product source files')
      const originalBundle = fs.realpathSync(path.join(original.temporary, 'bundle/policy.cjs'))
      if (!within(parent, originalBundle) || hash(fs.readFileSync(originalBundle)) !== original.bundleSha256)
        throw Error('Replay bundle identity or workspace boundary failed')
      fs.mkdirSync(path.join(temporary, 'bundle'))
      fs.copyFileSync(originalBundle, path.join(temporary, 'bundle/policy.cjs'))
      manifest.sourceFiles = original.sourceFiles
      manifest.bundleMode = 'verified-snapshot-replay'
      manifest.replay = { originalReport, originalBundleSha256: original.bundleSha256 }
    } else {
      const entry = path.join(temporary, 'policy.ts')
      const policyFile = path
        .join(appRoot, 'src/main/media/runtime/ProviderHttpTransportPolicy.ts')
        .replaceAll('\\', '/')
      const configurationFile = path
        .join(appRoot, 'src/main/network/NetworkConfigurationService.ts')
        .replaceAll('\\', '/')
      fs.writeFileSync(
        entry,
        `export {createMainProviderHttpTransportPolicy,networkResponseMetadata} from ${JSON.stringify(policyFile)};\nexport {NetworkConfigurationService} from ${JSON.stringify(configurationFile)};\n`,
      )
      const { build } = await import(pathToFileURL(req.resolve('vite')).href)
      await build({
        configFile: false,
        root: appRoot,
        logLevel: 'warn',
        plugins: [
          {
            name: 'acceptance-current-source-snapshot',
            enforce: 'pre',
            load(id) {
              return snapshots.get(id.replaceAll('\\', '/'))
            },
          },
        ],
        build: {
          target: 'node22',
          outDir: path.join(temporary, 'bundle'),
          emptyOutDir: true,
          minify: false,
          sourcemap: true,
          lib: { entry, formats: ['cjs'], fileName: () => 'policy.cjs' },
          rollupOptions: {
            external: (id) => id.startsWith('node:') || ['electron', 'undici', 'ipaddr.js'].includes(id),
          },
        },
      })
      manifest.bundleMode = 'current-source-build'
    }
    manifest.bundle = 'Passed'
    manifest.bundleSha256 = hash(fs.readFileSync(path.join(temporary, 'bundle/policy.cjs')))
    const main = path.join(temporary, 'main.cjs')
    fs.writeFileSync(
      main,
      `'use strict';\nrequire(${JSON.stringify(path.join(__dirname, 'network-pac-policy/fixture.cjs'))}).run(${JSON.stringify(
        {
          ...manifest,
          certificate,
          privateKey,
          reportPath,
        },
      )},require('./bundle/policy.cjs')).catch(error=>{console.error(error);require('electron').app.exit(1)});\n`,
    )
    write(path.join(output, 'run-manifest.json'), manifest)
    const env = { ...process.env }
    for (const name of [
      'ELECTRON_RUN_AS_NODE',
      'NODE_TLS_REJECT_UNAUTHORIZED',
      'NODE_OPTIONS',
      'NODE_EXTRA_CA_CERTS',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'NO_PROXY',
      'http_proxy',
      'https_proxy',
      'all_proxy',
      'no_proxy',
    ])
      delete env[name]
    const exit = await new Promise((resolve, reject) => {
      child = cp.spawn(req('electron'), [main, `--user-data-dir=${profile}`, '--disable-background-networking'], {
        cwd: temporary,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const log = fs.createWriteStream(path.join(output, 'electron-process.log'))
      child.stdout.pipe(log, { end: false })
      child.stderr.pipe(log, { end: false })
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error('Isolated Electron exceeded 90s acceptance budget'))
      }, 90_000)
      child.once('error', (error) => {
        clearTimeout(timeout)
        log.end()
        reject(error)
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timeout)
        log.end()
        resolve({ code, signal })
      })
    })
    report = fs.existsSync(reportPath)
      ? JSON.parse(fs.readFileSync(reportPath, 'utf8'))
      : {
          ...manifest,
          status: 'Blocked',
          error: 'Electron exited without writing fixture evidence',
        }
    report.processExit = exit
    if (exit.code !== 0 && report.status === 'Passed') {
      report.status = 'Failed'
      report.error = 'Electron process failed after fixture checks'
    }
  } catch (error) {
    report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : { ...manifest }
    report.status = manifest.bundle === 'Passed' ? 'Blocked' : 'Failed'
    report.error = String(error?.stack || error)
  } finally {
    if (child && child.exitCode === null) child.kill()
    report ??= { ...manifest, status: 'Blocked', error: 'No acceptance report' }
    report.sourceDrift = Object.entries(report.sourceFiles ?? manifest.sourceFiles)
      .filter(([file, expected]) => hash(fs.readFileSync(file)) !== expected)
      .map(([file, expected]) => ({ file, bundledSha256: expected, currentSha256: hash(fs.readFileSync(file)) }))
    report.currentSourceVerified = report.sourceDrift.length === 0
    report.finishedAt = new Date().toISOString()
    write(reportPath, report)
    console.log(`${report.status}: ${reportPath}`)
    if (report.sourceDrift.length)
      console.warn('Evidence applies to recorded source snapshot, not concurrent newer changes.')
    for (const check of report.checks ?? []) console.log(`${check.status}: ${check.name}`)
    if (report.status !== 'Passed') process.exitCode = 1
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
