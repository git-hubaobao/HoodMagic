'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const defaultRoot = path.resolve(__dirname, '../..')
const external = /(?:opencode(?:-windows-x64\.zip|\.exe)|photocraft-cli\.exe|sculta\.exe|@opencode-ai\/(?:sdk|plugin))/iu

function packageReader() {
  // Use the same ASAR reader as the project's Electron builder.
  const app = createRequire(path.join(defaultRoot, 'apps/video-tool/package.json'))
  const builder = createRequire(app.resolve('electron-builder'))
  return createRequire(builder.resolve('app-builder-lib'))('@electron/asar')
}

function readPackagedMain(resources) {
  const { extractFile, listPackage } = packageReader()
  const archive = path.join(resources, 'app.asar')
  for (const entry of fs.readdirSync(resources, { recursive:true }).concat(listPackage(archive))) {
    assert.doesNotMatch(entry.replaceAll('\\', '/'), external, 'Unexpected external engine: ' + entry)
  }
  return extractFile(archive, path.join('out','main','index.js'))
}

/** Check the actual production entry, not an unrelated local runtime or download cache. */
function verifyNativeBuild(root = defaultRoot, { application = path.join(root, 'apps/video-tool'), resources } = {}) {
  const contract = fs.readFileSync(path.join(root, 'apps/video-tool/src/main/creative/runtime/contracts.ts'), 'utf8')
  const version = /export const NATIVE_AGENT_VERSION\s*=\s*'([^']+)'/u.exec(contract)?.[1]
  assert(version, 'Missing native agent version')
  const file = path.join(application, 'out/main/index.js')
  const bytes = resources ? readPackagedMain(resources) : fs.readFileSync(file)
  const match = external.exec(bytes.toString('utf8'))
  assert(!match, 'Unexpected external engine in Main: ' + match?.[0])
  for (const marker of [version, 'agent.sqlite', 'hoodmagic-solid/1', '.pcraft', 'PhotoBundle']) {
    assert(bytes.includes(marker), 'Missing native Main component: ' + marker + '. Rebuild HoodMagic.')
  }
  return { version, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
    from: resources ? path.join(resources, 'app.asar/out/main/index.js') : file }
}

module.exports = { verifyNativeBuild, external, packageReader }
