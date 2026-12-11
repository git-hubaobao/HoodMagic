'use strict'

const { createHash, randomUUID } = require('node:crypto')
const { lstat, mkdir, readFile, writeFile, rename } = require('node:fs/promises')
const path = require('node:path')

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ARCHIVE_NAME = 'opencode-windows-x64.zip'
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024

async function readRuntimeContract(repositoryRoot) {
  const source = await readFile(path.join(repositoryRoot, 'apps/video-tool/src/main/creative/runtime/contracts.ts'), 'utf8')
  const value = (name) => {
    const match = source.match(new RegExp(`export const ${name} = '([^']+)'`))
    if (!match) throw new Error(`Missing runtime build contract: ${name}`)
    return match[1]
  }
  const contract = {
    version: value('OPENCODE_VERSION'),
    commit: value('OPENCODE_COMMIT'),
    archiveSha256: value('OPENCODE_WINDOWS_ZIP_SHA256'),
    executableSha256: value('OPENCODE_WINDOWS_EXE_SHA256'),
  }
  if (!/^\d+\.\d+\.\d+$/u.test(contract.version) || !/^[a-f0-9]{40}$/u.test(contract.commit) ||
      !/^[a-f0-9]{64}$/u.test(contract.archiveSha256) || !/^[a-f0-9]{64}$/u.test(contract.executableSha256)) {
    throw new Error('Invalid pinned runtime build contract')
  }
  return contract
}

async function plainFile(file) {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Runtime bundle must contain ordinary files')
  return readFile(file)
}

async function verifyRuntimeBundle(directory, contract, licenseBytes) {
  const [archive, rawManifest, license] = await Promise.all([
    plainFile(path.join(directory, ARCHIVE_NAME)),
    plainFile(path.join(directory, 'runtime-manifest.json')),
    plainFile(path.join(directory, 'LICENSE.txt')),
  ])
  const manifest = JSON.parse(rawManifest.toString('utf8'))
  if (sha256(archive) !== contract.archiveSha256) throw new Error('Bundled runtime archive checksum mismatch')
  if (manifest.schemaVersion !== 1 || manifest.version !== contract.version || manifest.commit !== contract.commit ||
      manifest.archiveSha256 !== contract.archiveSha256 || manifest.executableSha256 !== contract.executableSha256 ||
      manifest.archive !== ARCHIVE_NAME || manifest.license !== 'MIT' || !license.equals(licenseBytes)) {
    throw new Error('Bundled runtime manifest or license mismatch')
  }
  return { version: contract.version, archiveSha256: contract.archiveSha256, bytes: archive.length }
}

async function fetchArchive(url, fetchImpl) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Runtime build download failed: ${response.status}`)
  }
  const advertised = Number(response.headers.get('content-length'))
  if (advertised > MAX_ARCHIVE_BYTES) {
    await response.body.cancel().catch(() => {})
    throw new Error('Runtime build archive exceeds size limit')
  }
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      length += next.value.length
      if (length > MAX_ARCHIVE_BYTES) throw new Error('Runtime build archive exceeds size limit')
      chunks.push(Buffer.from(next.value))
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
  return Buffer.concat(chunks)
}

/** Prepare mandatory, checksum-pinned offline resources before electron-builder.
 * No runtime/latest discovery or user/global tool configuration is involved. */
async function prepareRuntimeBundle({ repositoryRoot, archiveFile, fetchImpl = fetch, contract: suppliedContract }) {
  const root = path.resolve(repositoryRoot)
  const contract = suppliedContract ?? await readRuntimeContract(root)
  const directory = path.join(root, 'tmp/package-resources/creative-runtime')
  const license = await readFile(path.join(root, 'docs/creative-harness-runtime-LICENSE.txt'))
  const url = `https://github.com/anomalyco/opencode/releases/download/v${contract.version}/${ARCHIVE_NAME}`
  await mkdir(directory, { recursive: true })
  const entry = await lstat(directory)
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Invalid runtime bundle directory')
  const candidates = archiveFile ? [path.resolve(archiveFile)] : [
    path.join(directory, ARCHIVE_NAME),
    path.join(root, 'tmp/creative-runtime', ARCHIVE_NAME),
  ]
  let archive
  let source = 'official-download'
  for (const candidate of candidates) {
    const relative = path.relative(root, candidate)
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Runtime build archive must stay in this repository')
    try {
      const bytes = await plainFile(candidate)
      if (sha256(bytes) !== contract.archiveSha256) {
        if (archiveFile) throw new Error('Runtime build archive checksum mismatch')
        continue
      }
      archive = bytes
      source = 'verified-local-cache'
      break
    } catch (error) {
      if (archiveFile || error.code !== 'ENOENT') throw error
    }
  }
  archive ??= await fetchArchive(url, fetchImpl)
  if (sha256(archive) !== contract.archiveSha256) throw new Error('Runtime build archive checksum mismatch')
  const manifest = {
    schemaVersion: 1, ...contract, archive: ARCHIVE_NAME, license: 'MIT',
    sourceUrl: url,
  }
  // Only verified bytes are published. Interrupted scratch files stay under tmp.
  for (const [name, bytes] of [
    [ARCHIVE_NAME, archive], ['runtime-manifest.json', JSON.stringify(manifest, null, 2) + '\n'], ['LICENSE.txt', license],
  ]) {
    const temporary = path.join(directory, `.prepare-${randomUUID()}`)
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, path.join(directory, name))
  }
  return { ...await verifyRuntimeBundle(directory, contract, license), directory, source }
}

module.exports = { ARCHIVE_NAME, readRuntimeContract, verifyRuntimeBundle, prepareRuntimeBundle }
