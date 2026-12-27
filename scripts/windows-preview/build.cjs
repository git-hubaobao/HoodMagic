'use strict'

const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const runtimeLock = require('./runtime-lock.json')

const root = path.resolve(__dirname, '../..')
const app = path.join(root, 'apps/video-tool')
const manifest = require(path.join(app, 'package.json'))
const appRequire = createRequire(path.join(app, 'package.json'))
const builderRequire = createRequire(appRequire.resolve('electron-builder/package.json'))
const asar = createRequire(builderRequire.resolve('app-builder-lib/package.json'))('@electron/asar')

function run(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  assert.equal(result.status, 0, `${command} failed with code ${result.status}`)
}

function writePayload(resources, destination) {
  const installerFiles = [
    'app.asar', 'app.asar.unpacked', 'icon.ico', 'FFMPEG-NOTICE.txt', 'LOBE-ICONS-LICENSE.txt',
    'CREATIVE-HARNESS-RUNTIME-LICENSE.txt', 'PhotoCraft-LICENSE.txt', 'Solid-GPL-3.0.txt', 'solid-source',
  ]
  const upstreamDirs = runtimeLock.npm.map(({ name }) => `node_modules/${name}`)
  for (const relative of installerFiles) {
    const target = path.join(destination, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.cpSync(path.join(resources, relative), target, { recursive: true, filter(source) {
      const unpacked = path.relative(path.join(resources, 'app.asar.unpacked'), source).replaceAll('\\', '/')
      return !upstreamDirs.some((dir) => unpacked === dir || unpacked.startsWith(`${dir}/`))
    } })
  }
  const archive = path.join(destination, 'app.asar')
  const members = asar.listPackage(archive).map((file) => file.slice(1))
  for (const file of members) {
    const stat = asar.statFile(archive, file, false)
    if (/(?:\.(?:exe|dll|node|dylib|so|zip|tgz|7z))$/iu.test(file)) {
      const portable = file.replaceAll('\\', '/')
      assert(stat.unpacked && upstreamDirs.some((dir) => portable.startsWith(`${dir}/`)), `Unexpected binary in ASAR: ${file}`)
    }
  }
  for (const file of fs.readdirSync(destination, { recursive: true })) {
    assert(!/\.(?:exe|dll|node|dylib|so|zip|tgz|7z)$/iu.test(file), `Unexpected binary in Setup payload: ${file}`)
  }
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(destination, 'HoodMagic-LICENSE.txt'))
  fs.copyFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(destination, 'THIRD_PARTY_NOTICES.md'))
  fs.copyFileSync(path.join(root, 'licenses/OpenCut-Classic.txt'), path.join(destination, 'OpenCut-Classic-LICENSE.txt'))
  fs.copyFileSync(path.join(app, 'src/shared/workbench/directorStage/LICENSE'), path.join(destination, 'DirectorStage-LICENSE.txt'))
  for (const dependency of ['remotion', 'esbuild']) {
    fs.copyFileSync(path.join(app, 'node_modules', dependency, 'LICENSE.md'), path.join(destination, dependency + '-LICENSE.md'))
  }
}

async function main() {
  assert.equal(`${process.platform}-${process.arch}`, 'win32-x64', 'Build on Windows x64.')
  assert(process.env.npm_execpath, 'Run with pnpm run package-windows-preview.')
  assert.equal(manifest.devDependencies.electron, runtimeLock.electron.version, 'Update the pinned Electron archive.')
  assert.equal(runtimeLock.npm.find(pkg => pkg.name === '@esbuild/win32-x64')?.version,
    manifest.dependencies.esbuild, 'Update the pinned animation compiler.')
  const lockfile = fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
  for (const { name, version, digest } of runtimeLock.npm) {
    const stanza = lockfile.split(`\n  '${name}@${version}':\n`)[1]?.split('\n')[0]
    assert(stanza?.includes(`sha512-${Buffer.from(digest.split(':')[1], 'hex').toString('base64')}`), `Pinned npm package does not match pnpm-lock.yaml: ${name}`)
  }
  const nsis = process.env.HOODMAGIC_MAKENSIS ? path.resolve(process.env.HOODMAGIC_MAKENSIS) : 'makensis.exe'
  const nsisLicense = path.resolve(__dirname, 'NSIS-COPYING.txt')
  const out = path.join(root, 'output/windows-preview')
  const temp = path.join(root, 'tmp')
  fs.mkdirSync(temp, { recursive: true })
  fs.mkdirSync(out, { recursive: true })
  const work = fs.mkdtempSync(path.join(temp, 'windows-preview-'))
  console.log(`Preview build staging: ${work}`)
  const env = { ...process.env, TMP: work, TEMP: work, TMPDIR: work }
  run(process.execPath, [process.env.npm_execpath, 'run', 'build'], root, env)
  const stage = path.join(work, 'stage')
  const builderCli = path.join(path.dirname(appRequire.resolve('electron-builder/package.json')), 'cli.js')
  run(process.execPath, [builderCli, '--dir', '--x64', '--config', 'electron-builder.yml', `--config.directories.output=${stage}`], app, env)
  const payload = path.join(work, 'payload')
  writePayload(path.join(stage, 'win-unpacked/resources'), payload)
  fs.copyFileSync(nsisLicense, path.join(payload, 'NSIS-COPYING.txt'))
  const filename = `HoodMagic-${manifest.version}-preview-Windows-x64-Online-Setup.exe`
  const scratchExe = path.join(work, filename)
  run(nsis, ['/V3', `/DSETUP_EXE=${scratchExe}`, `/DPRODUCT_VERSION=${manifest.version}-preview`, `/DPRODUCT_ICON=${path.join(payload, 'icon.ico')}`, `/DPAYLOAD=${payload}`, 'installer.nsi'], __dirname, env)
  fs.copyFileSync(scratchExe, path.join(out, filename))
  const sha256 = createHash('sha256').update(fs.readFileSync(scratchExe)).digest('hex')
  fs.writeFileSync(path.join(out, 'SHA256SUMS.txt'), `${sha256}  ${filename}\n`)
  console.log(`${path.join(out, filename)}\nSHA-256: ${sha256}`)
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
