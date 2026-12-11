'use strict'

const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const repositoryRoot = path.resolve(__dirname, '..')

test('project boundary gate passes for the checked-in configuration', () => {
  const outcome = childProcess.spawnSync(process.execPath, [path.join(__dirname, 'check-project-file-boundary.cjs')], {
    cwd: repositoryRoot,
    encoding: 'utf8',
  })

  assert.equal(outcome.status, 0, outcome.stderr)
  assert.match(outcome.stdout, /Project boundary passed/u)
  assert.match(outcome.stdout, /release[\\/]win-unpacked/u)
})

test('developer packaging stays contained and public Preview uses a separate command', () => {
  const rootPackage = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'))
  const appPackage = JSON.parse(
    fs.readFileSync(path.join(repositoryRoot, 'apps', 'video-tool', 'package.json'), 'utf8'),
  )

  assert.equal(rootPackage.scripts['package-windows'], 'node scripts/package-windows-contained.cjs')
  assert.equal(rootPackage.scripts.package, 'node scripts/package-windows-contained.cjs')
  assert.equal(rootPackage.scripts['package-windows-preview'], 'node scripts/windows-preview/build.cjs')
  assert.equal(appPackage.scripts.package, 'node ../../scripts/package-windows-contained.cjs')
  assert.equal(appPackage.scripts.dist, 'node ../../scripts/package-windows-contained.cjs')
})
