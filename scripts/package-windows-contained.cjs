'use strict'

const childProcess = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const {
  PROJECT_TEMP_ROOT,
  RELEASE_ROOT,
  REQUIRED_PROJECT_ROOT,
  WINDOWS_EXECUTABLE,
  WINDOWS_UNPACKED_ROOT,
  assertProjectRoot,
  assertSingleReleaseEntries,
  assertWindowsUnpackedRoot,
} = require('./lib/project-path-policy.cjs')

const repositoryRoot = assertProjectRoot(path.resolve(__dirname, '..'))
const applicationRoot = path.join(repositoryRoot, 'apps', 'video-tool')
assertWindowsUnpackedRoot(WINDOWS_UNPACKED_ROOT)

const ensureSingleReleaseTarget = () => {
  fs.mkdirSync(RELEASE_ROOT, { recursive: true })
  assertSingleReleaseEntries(fs.readdirSync(RELEASE_ROOT, { withFileTypes: true }))
}

const run = (command, args, cwd, environment) => {
  const isWindows = process.platform === 'win32'
  const executable = isWindows ? (process.env.ComSpec ?? 'cmd.exe') : command
  const commandArgs = isWindows ? ['/d', '/s', '/c', [`${command}.cmd`, ...args].join(' ')] : args
  const outcome = childProcess.spawnSync(executable, commandArgs, {
    cwd,
    env: environment,
    shell: false,
    stdio: 'inherit',
  })
  if (outcome.error) throw outcome.error
  if (outcome.status !== 0) process.exit(outcome.status ?? 1)
}

const sha256File = (filePath) => {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

const environment = {
  ...process.env,
  ELECTRON_BUILDER_CACHE: path.join(PROJECT_TEMP_ROOT, 'electron-builder-cache'),
  HOODMAGIC_PROJECT_ROOT: REQUIRED_PROJECT_ROOT,
  TEMP: PROJECT_TEMP_ROOT,
  TMP: PROJECT_TEMP_ROOT,
  TMPDIR: PROJECT_TEMP_ROOT,
  XDG_CACHE_HOME: path.join(PROJECT_TEMP_ROOT, 'cache'),
}

const main = async () => {
  ensureSingleReleaseTarget()
  fs.mkdirSync(PROJECT_TEMP_ROOT, { recursive: true })


  run('pnpm', ['--filter', 'video-tool', 'build'], repositoryRoot, environment)
  run(
    'pnpm',
    ['exec', 'electron-builder', '--dir', '--config', 'electron-builder.yml', '--config.directories.output=release'],
    applicationRoot,
    environment,
  )

  ensureSingleReleaseTarget()
  if (!fs.existsSync(WINDOWS_EXECUTABLE)) {
    throw new Error(`Contained package did not create ${WINDOWS_EXECUTABLE}`)
  }

  childProcess.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(repositoryRoot, 'scripts/windows-preview/install-runtime.ps1'), '-PythonOnly',
    '-Destination', path.join(WINDOWS_UNPACKED_ROOT, 'resources'), '-ArchiveDirectory', path.join(repositoryRoot, 'tmp')],
    { cwd: repositoryRoot, env: environment, stdio: 'inherit', windowsHide: true })
  const stats = fs.statSync(WINDOWS_EXECUTABLE)
  console.log(`Updated HoodMagic V1 package: ${WINDOWS_UNPACKED_ROOT}`)
  console.log(`HoodMagic.exe SHA-256: ${sha256File(WINDOWS_EXECUTABLE)}`)
  console.log(`HoodMagic.exe size: ${stats.size} bytes`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
