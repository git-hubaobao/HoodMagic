const { existsSync, readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')
const { verifySharpRuntime } = require('./verify-sharp-runtime.cjs')
const { verifySqliteRuntime } = require('./verify-sqlite-runtime.cjs')
const { verifyPdfRuntime } = require('./verify-pdf-runtime.cjs')
const { readRuntimeContract, verifyRuntimeBundle } = require('../../../scripts/lib/opencode-runtime-bundle.cjs')

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') {
    return
  }

  const projectDir = context.packager.projectDir
  const runtimeContract = await readRuntimeContract(resolve(projectDir, '../..'))
  await verifyRuntimeBundle(
    join(context.appOutDir, 'resources', 'creative-runtime'),
    runtimeContract,
    readFileSync(resolve(projectDir, '../../docs/creative-harness-runtime-LICENSE.txt')),
  )
  const iconPath = join(projectDir, 'build', 'icon.ico')
  const exePath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`)
  const rceditCandidates = [
    resolve(
      projectDir,
      '..',
      '..',
      'node_modules',
      '.pnpm',
      'electron-winstaller@5.4.0',
      'node_modules',
      'electron-winstaller',
      'vendor',
      'rcedit.exe',
    ),
    resolve(projectDir, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe'),
  ]
  const rceditPath = rceditCandidates.find((candidate) => existsSync(candidate))

  if (!existsSync(iconPath)) {
    throw new Error(`HoodMagic icon not found: ${iconPath}`)
  }
  if (!existsSync(exePath)) {
    throw new Error(`Packaged executable not found: ${exePath}`)
  }
  verifySharpRuntime(join(context.appOutDir, 'resources'))
  verifySqliteRuntime(exePath)
  verifyPdfRuntime(exePath, join(context.appOutDir, 'resources'))
  const pluginPath = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', '@opencode-ai', 'plugin')
  if (JSON.parse(readFileSync(join(pluginPath, 'package.json'), 'utf8')).version !== '1.19.5' || !existsSync(join(pluginPath, 'dist', 'tool.js'))) throw new Error('Packaged pinned OpenCode tool helper is unavailable outside ASAR.')
  if (!existsSync(join(context.appOutDir, 'resources', 'CREATIVE-HARNESS-RUNTIME-LICENSE.txt'))) throw new Error('OpenCode runtime license is missing.')
  const ffmpegPath = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', '@ffmpeg-installer', 'win32-x64', 'ffmpeg.exe')
  const ffmpeg = spawnSync(ffmpegPath, ['-version'], { encoding: 'utf8', windowsHide: true })
  if (ffmpeg.status !== 0 || !ffmpeg.stdout.includes('ffmpeg version')) throw new Error('Packaged video preview transcoder is unavailable.')
  if (!existsSync(join(context.appOutDir, 'resources', 'FFMPEG-NOTICE.txt'))) throw new Error('FFmpeg license notice is missing.')
  if (!rceditPath) {
    throw new Error('rcedit.exe was not found; cannot apply the HoodMagic executable icon.')
  }

  const result = spawnSync(rceditPath, [exePath, '--set-icon', iconPath], {
    encoding: 'utf8',
    stdio: 'pipe',
  })

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'rcedit failed while applying executable icon.')
  }
}
