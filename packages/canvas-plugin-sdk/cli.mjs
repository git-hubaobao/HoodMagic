#!/usr/bin/env node
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validId, requirePlugin as check } from './index.mjs'
import { readFile, pack, unpack, registry } from './registry.mjs'
const template = fileURLToPath(new URL('./template/', import.meta.url))
export function create(id, path) {
  check(validId(id), 'invalid plugin id')
  mkdirSync(path)
  mkdirSync(join(path, 'dist'))
  for (const file of [
    'plugin.json',
    'README.md',
    'CHANGELOG.md',
    'TESTING.md',
    'LICENSE',
    'fixture.json',
    'client.js',
    'main.js',
  ]) {
    writeFileSync(
      join(path, file.endsWith('.js') ? 'dist' : '', file),
      readFile(join(template, file)).replaceAll('example.note', id),
      { flag: 'wx' },
    )
  }
  return path
}
function run(action, ...args) {
  function option(name) {
    const i = args.indexOf('--' + name)
    if (i < 0) return
    check(args[i + 1] && !args[i + 1].startsWith('--'), 'missing ' + name)
    return args.splice(i, 2)[1]
  }
  const dir = option('dir'),
    file = option('file'),
    home = option('home') ?? process.env.HOODMAGIC_CANVAS_PLUGIN_HOME
  check(args.length <= 1 && !args[0]?.startsWith('-'), 'unexpected arguments')
  const id = args[0]
  if (action === 'create') {
    check(validId(id), 'invalid plugin id')
    return create(id, resolve(dir ?? id))
  }
  if (['doctor', 'check', 'pack'].includes(action)) {
    const source = dir ?? id ?? '.'
    let blob
    if (file && action !== 'pack') blob = readFile(file)
    else if (
      dir ||
      id ||
      existsSync('plugin.json') ||
      existsSync('dist/client.js') ||
      action === 'check' ||
      action === 'pack'
    )
      blob = pack(source)
    if (blob) {
      const { manifest } = unpack(blob)
      if (action === 'pack') {
        const output = file ?? join('output', manifest.id + '-' + manifest.version + '.hmcanvas')
        if (!file) mkdirSync('output', { recursive: true })
        writeFileSync(output, blob, { flag: 'wx' })
        return output
      }
      return { status: 'Passed', id: manifest.id, version: manifest.version, permissions: manifest.permissions }
    }
  }
  check(home || process.env.APPDATA, 'provide --home')
  const root = home ?? join(process.env.APPDATA, 'HoodMagic', 'canvas-plugins')
  if (action === 'doctor' || action === 'list') {
    const { statuses, audit } = registry(root)
    if (action === 'doctor' && statuses.some((s) => s.diagnostic)) process.exitCode = 1
    return { statuses, audit }
  }
  if (['install', 'update'].includes(action)) {
    check(file && !id, 'provide --file')
    return registry(root, action, readFile(file))
  }
  check(['enable', 'disable', 'rollback', 'uninstall'].includes(action) && validId(id), 'provide command and plugin id')
  return registry(root, action, id)
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(run(...process.argv.slice(2)), null, 2))
  } catch (error) {
    console.error('Failed', error.message)
    process.exitCode = 1
  }
}
