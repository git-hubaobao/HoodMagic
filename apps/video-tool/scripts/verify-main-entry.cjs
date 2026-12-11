const fs = require('node:fs')
const path = require('node:path')

const entryPath = path.join(__dirname, '..', 'out', 'main', 'index.js')
const minimumEntryBytes = 64

const stats = fs.statSync(entryPath)
if (stats.size < minimumEntryBytes) {
  throw new Error(
    `Electron main entry is unexpectedly empty (${stats.size} bytes): ${path.relative(process.cwd(), entryPath)}`,
  )
}

const source = fs.readFileSync(entryPath, 'utf8')
if (!source.includes('requestSingleInstanceLock')) {
  throw new Error(`Electron main startup code is missing: ${path.relative(process.cwd(), entryPath)}`)
}

require('./verify-preload-bundles.cjs').verifyPreloadBundles()
