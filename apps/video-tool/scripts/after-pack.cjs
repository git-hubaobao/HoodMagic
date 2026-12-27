const { copyFileSync, existsSync, readdirSync } = require('node:fs')
const { createRequire } = require('node:module')
const { join, resolve } = require('node:path')
const { spawnSync } = require('node:child_process')
const { verifySharpRuntime } = require('./verify-sharp-runtime.cjs')
const { verifySqliteRuntime } = require('./verify-sqlite-runtime.cjs')
const { verifyPdfRuntime } = require('./verify-pdf-runtime.cjs')

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') {
    return
  }

  const projectDir = context.packager.projectDir
  for (const file of readdirSync(join(context.appOutDir, 'resources'), { recursive: true })) {
    if (/(^|[\\/])(opencode\.exe|opencode-windows-x64\.zip|photocraft-cli\.exe|sculta\.exe)$/i.test(file))
      throw new Error('External creative runtime in packaged resources: ' + file)
  }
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
  // pnpm's optional native package can be omitted by the Electron dependency collector.
  const compiler = createRequire(require.resolve('esbuild')).resolve('@esbuild/win32-x64/esbuild.exe')
  const packagedCompiler = join(context.appOutDir, 'resources', 'esbuild.exe')
  copyFileSync(compiler, packagedCompiler)
  const probe = spawnSync(packagedCompiler, ['--version'], { encoding: 'utf8', windowsHide: true })
  if (probe.status !== 0 || probe.stdout.trim() !== require('esbuild').version)
    throw new Error('Packaged animation compiler is unavailable or incompatible.')
  verifySqliteRuntime(exePath)
  verifyPdfRuntime(exePath, join(context.appOutDir, 'resources'))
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
