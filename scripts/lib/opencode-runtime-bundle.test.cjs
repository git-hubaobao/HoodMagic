'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createHash } = require('node:crypto')
const { mkdir, mkdtemp, readFile, writeFile, access } = require('node:fs/promises')
const path = require('node:path')
const { ARCHIVE_NAME, readRuntimeContract, verifyRuntimeBundle, prepareRuntimeBundle } = require('./opencode-runtime-bundle.cjs')

const repositoryRoot = path.resolve(__dirname, '../..')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const setup = async () => {
  const parent = path.join(repositoryRoot, 'tmp/runtime-bundle-tests')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'build-'))
  await mkdir(path.join(root, 'docs'))
  const license = Buffer.from('MIT test license\n')
  await writeFile(path.join(root, 'docs/creative-harness-runtime-LICENSE.txt'), license)
  const archive = Buffer.from('local build transport fixture, not an executable ZIP')
  const contract = { version: '1.2.3', commit: 'a'.repeat(40), archiveSha256: hash(archive), executableSha256: 'b'.repeat(64) }
  return { root, license, archive, contract }
}

test('build reads the exact version and both checksums from the production runtime contract', async () => {
  const contract = await readRuntimeContract(repositoryRoot)
  const source = await readFile(path.join(repositoryRoot, 'apps/video-tool/src/main/creative/runtime/contracts.ts'), 'utf8')
  assert.ok(source.includes(`OPENCODE_VERSION = '${contract.version}'`))
  assert.ok(source.includes(`OPENCODE_WINDOWS_ZIP_SHA256 = '${contract.archiveSha256}'`))
  assert.notEqual(contract.archiveSha256, contract.executableSha256)
})

test('a verified local archive prepares a complete offline bundle and subsequent builds make no network request', async () => {
  const f = await setup()
  await mkdir(path.join(f.root, 'tmp/creative-runtime'), { recursive: true })
  await writeFile(path.join(f.root, 'tmp/creative-runtime', ARCHIVE_NAME), f.archive)
  let requests = 0
  const fetchImpl = async () => { requests++; throw new Error('Offline') }
  const prepared = await prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract, fetchImpl })
  assert.equal(prepared.source, 'verified-local-cache')
  assert.deepEqual(await verifyRuntimeBundle(prepared.directory, f.contract, f.license), {
    version: '1.2.3', archiveSha256: f.contract.archiveSha256, bytes: f.archive.length,
  })
  await prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract, fetchImpl })
  assert.equal(requests, 0)
})

test('fresh build downloads only the pinned official URL and verifies before publication', async () => {
  const f = await setup()
  const requests = []
  const prepared = await prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract,
    fetchImpl: async (url, options) => { requests.push(url); assert.ok(options.signal); return new Response(f.archive) },
  })
  assert.deepEqual(requests, ['https://github.com/anomalyco/opencode/releases/download/v1.2.3/opencode-windows-x64.zip'])
  assert.equal(prepared.source, 'official-download')
  assert.equal(hash(await readFile(path.join(prepared.directory, ARCHIVE_NAME))), f.contract.archiveSha256)
})

test('wrong downloaded bytes fail before a runtime manifest or archive is published', async () => {
  const f = await setup()
  await assert.rejects(prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract,
    fetchImpl: async () => new Response('corrupted archive'),
  }), /checksum mismatch/u)
  const directory = path.join(f.root, 'tmp/package-resources/creative-runtime')
  await assert.rejects(access(path.join(directory, ARCHIVE_NAME)), { code: 'ENOENT' })
  await assert.rejects(access(path.join(directory, 'runtime-manifest.json')), { code: 'ENOENT' })
})

test('rejected HTTP and oversized responses cancel their body before failing without publishing', async () => {
  for (const options of [{ status: 503 }, { headers: { 'content-length': String(257 * 1024 * 1024) } }]) {
    const f = await setup()
    let cancelled = false
    const body = new ReadableStream({ cancel() { cancelled = true } })
    await assert.rejects(prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract,
      fetchImpl: async () => new Response(body, options),
    }), /download failed|size limit/u)
    assert.equal(cancelled, true)
    await assert.rejects(access(path.join(f.root, 'tmp/package-resources/creative-runtime/runtime-manifest.json')), { code: 'ENOENT' })
  }
})

test('explicit corrupt cache is rejected without downloading over the error or replacing a valid bundle', async () => {
  const f = await setup()
  const prepared = await prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract, fetchImpl: async () => new Response(f.archive) })
  const previous = await readFile(path.join(prepared.directory, ARCHIVE_NAME))
  const bad = path.join(f.root, 'bad.zip')
  await writeFile(bad, 'bad')
  await assert.rejects(prepareRuntimeBundle({ repositoryRoot: f.root, archiveFile: bad, contract: f.contract,
    fetchImpl: async () => { throw new Error('must not download') },
  }), /checksum mismatch/u)
  assert.deepEqual(await readFile(path.join(prepared.directory, ARCHIVE_NAME)), previous)
})

test('package verification rejects mismatched license, manifest and corrupted or missing runtime bytes', async () => {
  const f = await setup()
  const prepared = await prepareRuntimeBundle({ repositoryRoot: f.root, contract: f.contract, fetchImpl: async () => new Response(f.archive) })
  await assert.rejects(verifyRuntimeBundle(prepared.directory, f.contract, Buffer.from('other license')), /license mismatch/u)
  const manifestPath = path.join(prepared.directory, 'runtime-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  await writeFile(manifestPath, JSON.stringify({ ...manifest, version: '9.9.9' }))
  await assert.rejects(verifyRuntimeBundle(prepared.directory, f.contract, f.license), /manifest or license mismatch/u)
  await writeFile(manifestPath, JSON.stringify(manifest))
  await writeFile(path.join(prepared.directory, ARCHIVE_NAME), 'changed')
  await assert.rejects(verifyRuntimeBundle(prepared.directory, f.contract, f.license), /archive checksum mismatch/u)
  await assert.rejects(verifyRuntimeBundle(path.join(f.root, 'missing'), f.contract, f.license), { code: 'ENOENT' })
})
