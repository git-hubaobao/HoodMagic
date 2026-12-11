'use strict'
// Pure runner contract test: no package command, filesystem mutation, network or child process.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const source = fs.readFileSync(path.join(__dirname, 'verify-implementation.cjs'), 'utf8')
for (const mode of ['success', 'nonzero', 'spawn-error']) {
  const child = new EventEmitter()
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter()
  const logs = [], forwarded = [], saved = [], consoleLines = []
  const fakeFs = {
    mkdirSync() {}, existsSync: () => false, openSync: () => 9,
    writeSync: (fd, bytes) => { assert.equal(fd, 9); logs.push(String(bytes)) },
    fsyncSync() {}, closeSync() {},
    writeFileSync: (file, bytes, options) => saved.push({ file, bytes, options }),
  }
  const fakeProcess = { argv: ['node', 'verify-implementation.cjs', 'contract-test', 'check'],
    env: {}, version: process.version, platform: 'linux', stdout: { write: bytes => forwarded.push(String(bytes)) } }
  let launches = 0
  vm.runInNewContext(source, {
    __dirname, Buffer, process: fakeProcess, console: { log: value => consoleLines.push(value) },
    require(name) {
      if (name === 'node:fs') return fakeFs
      if (name === 'node:child_process') return {
        execFileSync: (command, args) => { assert.equal(command, 'git'); return Buffer.from(args[0] === 'rev-parse' ? 'synthetic-head' : '') },
        spawn: (command, args) => { launches++; assert.equal(command, 'pnpm'); assert.deepEqual(Array.from(args), ['run', 'check']); return child },
      }
      return require(name)
    },
  }, { filename: 'verify-implementation.cjs' })
  child.stdout.emit('data', Buffer.from('out line\n'))
  child.stderr.emit('data', Buffer.from('err line\n'))
  assert.deepEqual(forwarded, ['out line\n', 'err line\n'], 'real output must be visible before close')
  if (mode === 'spawn-error') child.emit('error', new Error('synthetic spawn failure'))
  child.emit('close', mode === 'nonzero' ? 7 : mode === 'spawn-error' ? null : 0, null)
  assert.equal(launches, 1)
  assert.equal(fakeProcess.exitCode, mode === 'success' ? 0 : mode === 'nonzero' ? 7 : 1)
  assert.equal(saved.length, 1); assert.equal(saved[0].options.flag, 'wx')
  const evidence = JSON.parse(saved[0].bytes)
  assert.equal(evidence.sourceUnchanged, true)
  assert.equal(evidence.exitCode, mode === 'nonzero' ? 7 : mode === 'spawn-error' ? null : 0)
  assert.equal(logs.filter(s => s === 'out line\n').length, 1)
  assert.equal(logs.filter(s => s === 'err line\n').length, 1)
  assert.equal(consoleLines.length, 1, 'close emits evidence only, not a duplicate output tail')
  assert(consoleLines[0].includes('EVIDENCE'))
}
console.log('Passed 3 verification runner contracts: streamed stdout/stderr, preserved nonzero exit, spawn error.')
