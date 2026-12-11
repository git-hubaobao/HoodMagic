'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const appRequire = createRequire(path.join(applicationRoot, 'package.json'))
const directory = kind => {
  const parent = path.join(root, kind, 'native-chat-storyboard-authoring')
  fs.mkdirSync(parent, { recursive: true })
  return fs.mkdtempSync(path.join(parent, 'audit-'))
}
const temp = directory('tmp'), output = directory('output'), profile = path.join(temp, 'profile')
fs.mkdirSync(profile)
console.log(output)
for (const phase of ['author', 'restart']) {
  const file = path.join(temp, `${phase}.json`)
  fs.writeFileSync(file, JSON.stringify({ root, applicationRoot, profile, output, temp, phase }))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const log = fs.openSync(path.join(output, `${phase}-process.log`), 'w')
  const result = spawnSync(appRequire('electron'), [path.join(applicationRoot, 'src/test-support/nativeChatStoryboardAuthoringAudit.cjs'), file, `--user-data-dir=${profile}`], {
    cwd: applicationRoot, env, windowsHide: true, timeout: 130000, stdio: ['ignore', log, log],
  })
  fs.closeSync(log)
  if (result.status !== 0) throw Error(`${phase} failed: ${result.error ?? result.status}; see ${output}`)
}
