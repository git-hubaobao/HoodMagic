'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { createHash } = require('node:crypto')
const { resolveAuditRuntime } = require('./verify-creative-answer-ipc.cjs')
const { packageReader } = require('./lib/native-engines.cjs')

function fixture(t) {
  const base = path.resolve(__dirname, '../tmp')
  fs.mkdirSync(base, {recursive:true})
  const root = fs.mkdtempSync(path.join(base, 'embedded-main-fixture-'))
  t.after(() => fs.rmSync(root, {recursive:true, force:true}))
  const app = path.join(root,'apps/video-tool')
  const contract = path.join(app,'src/main/creative/runtime/contracts.ts')
  const entry = path.join(app,'out/main/index.js')
  fs.mkdirSync(path.dirname(contract), {recursive:true})
  fs.mkdirSync(path.dirname(entry), {recursive:true})
  fs.writeFileSync(contract, "export const NATIVE_AGENT_VERSION = 'fixture-2'")
  const bytes = 'fixture-2 agent.sqlite hoodmagic-solid/1 .pcraft PhotoBundle'
  fs.writeFileSync(entry,bytes)
  return {root, entry, bytes}
}

test('IPC audit fingerprints the current Main without a supplied executable or cache', t => {
  const {root, entry, bytes} = fixture(t)
  assert.deepEqual(resolveAuditRuntime(root), {
    version:'fixture-2', from:entry, bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')
  })
  assert(!fs.existsSync(path.join(root,'tmp')))
})

test('IPC audit rejects stale, partial and externally delegated Main bundles', t => {
  const {root, entry, bytes} = fixture(t)
  for (const marker of bytes.split(' ')) {
    fs.writeFileSync(entry,bytes.replace(marker,''))
    assert.throws(() => resolveAuditRuntime(root), /Missing native Main component/u)
  }
  for (const legacy of ['opencode.exe','photocraft-cli.exe','sculta.exe','opencode-windows-x64.zip','@opencode-ai/sdk']) {
    fs.writeFileSync(entry,bytes + ' ' + legacy)
    assert.throws(() => resolveAuditRuntime(root), /Unexpected external engine/u)
  }
})

test('packaged audits verify the actual ASAR and reject bundled sidecars', async t => {
  const {root, entry, bytes} = fixture(t)
  const resources = path.join(root,'resources')
  fs.mkdirSync(resources)
  await packageReader().createPackage(path.resolve(entry,'../../..'), path.join(resources,'app.asar'))
  fs.unlinkSync(entry)
  assert.equal(resolveAuditRuntime(root,{resources}).sha256,createHash('sha256').update(bytes).digest('hex'))
  fs.writeFileSync(path.join(resources,'sculta.exe'),'inert fixture')
  assert.throws(() => resolveAuditRuntime(root,{resources}), /Unexpected external engine/u)
})
