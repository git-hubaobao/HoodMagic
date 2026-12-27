'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { external } = require('./native-engines.cjs')
const root = path.resolve(__dirname, '../..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')

test('Windows setup and local packaging have no external agent, photo or solid engine', () => {
  for (const name of ['scripts/windows-preview/runtime-lock.json', 'scripts/windows-preview/install-runtime.ps1',
    'scripts/windows-preview/build.cjs','scripts/package-windows-contained.cjs',
    'apps/video-tool/electron-builder.yml','apps/video-tool/package.json']) {
    const source = read(name)
    assert.doesNotMatch(source, external, name)
    assert.doesNotMatch(source, /prepareRuntimeBundle|prepare-(?:photocraft|sculta)|install-(?:photocraft|sculta|opencode)|creative-runtime|photocraft-runtime/iu, name)
  }
  const lock = JSON.parse(read('scripts/windows-preview/runtime-lock.json'))
  for (const key of ['opencode','photocraft','sculta']) assert(!Object.hasOwn(lock,key))
  const guard = read('apps/video-tool/scripts/after-pack.cjs')
  for (const name of ['opencode','photocraft-cli','sculta']) assert(guard.includes(name + '\\.exe'))
})

test('Main implements all three engines directly and does not launch their programs', () => {
  const main = 'apps/video-tool/src/main/'
  const components = {
    'creative/runtime/NativeAgentRuntime.ts': /NativeAgentStore/u,
    'photo-editor/PhotoEditorEngine.ts': /PhotoBundle/u,
    'workbench/director/SolidModel.ts': /directorSolid/u,
    'workbench/director/DirectorSolids.ts': /ShapeUtils/u,
  }
  for (const [name, marker] of Object.entries(components)) {
    const source = read(main + name)
    assert.match(source, marker, name)
    assert.doesNotMatch(source, /child_process|\bspawn(?:Sync)?\(|\bexecFile(?:Sync)?\(/u, name)
  }
  for (const name of fs.readdirSync(path.join(root,main),{recursive:true})) {
    if (!/\.tsx?$/u.test(name) || /\.(?:test|spec)\.tsx?$/u.test(name)) continue
    assert.doesNotMatch(read(main + name), external, name)
  }
})
