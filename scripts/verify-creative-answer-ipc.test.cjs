'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const test = require('node:test')
const { resolveAuditRuntime } = require('./verify-creative-answer-ipc.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
async function fixture(t) {
  const parent = path.resolve(__dirname, '../tmp/creative-answer-ipc-runtime-tests')
  await fs.mkdir(parent, { recursive: true })
  const directory = await fs.mkdtemp(path.join(parent, 'case-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'repository')
  const contract = path.join(root, 'apps/video-tool/src/main/creative/runtime/contracts.ts')
  const executable = path.join(root, 'fixtures/supplied-runtime.exe')
  await fs.mkdir(path.dirname(contract), { recursive: true })
  await fs.mkdir(path.dirname(executable), { recursive: true })
  const writeContract = expected => fs.writeFile(contract, [
    "export const OPENCODE_VERSION = '1.19.5'",
    "export const OPENCODE_COMMIT = '" + '1'.repeat(40) + "'",
    "export const OPENCODE_WINDOWS_ZIP_SHA256 = '" + '2'.repeat(64) + "'",
    "export const OPENCODE_WINDOWS_EXE_SHA256 = '" + expected + "'",
  ].join('\n'))
  const bytes = Buffer.from('isolated inert runtime reference')
  await fs.writeFile(executable, bytes)
  await writeContract(hash(bytes))
  return { root, directory, executable, bytes, writeContract }
}

test('audit uses only an explicit runtime and does not require an old tmp fixture', async t => {
  const { root, executable } = await fixture(t)
  await assert.rejects(resolveAuditRuntime(root, ''), /Set HOODMAGIC_OPENCODE_EXE/)
  assert.equal(await resolveAuditRuntime(root, 'fixtures/supplied-runtime.exe'), await fs.realpath(executable))
  await assert.rejects(fs.stat(path.join(root, 'tmp/creative-runtime')), { code: 'ENOENT' })
})

test('audit validates against the current runtime contract and rejects modified bytes', async t => {
  const { root, executable, writeContract } = await fixture(t)
  const updated = Buffer.from('another inert pinned reference')
  await fs.writeFile(executable, updated)
  await assert.rejects(resolveAuditRuntime(root, executable), /project-pinned local runtime/)
  await writeContract(hash(updated))
  assert.equal(await resolveAuditRuntime(root, executable), await fs.realpath(executable))
})

test('audit rejects missing and out-of-repository references before launching', async t => {
  const { root, directory, bytes } = await fixture(t)
  await assert.rejects(resolveAuditRuntime(root, 'missing.exe'), { code: 'ENOENT' })
  const external = path.join(directory, 'external.exe')
  await fs.writeFile(external, bytes)
  await assert.rejects(resolveAuditRuntime(root, external), /stay inside this repository/)
})
