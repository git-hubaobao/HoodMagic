import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const allowlistRelativePath = 'config/secret-scan-allowlist.json'
const outputRelativePath = 'output/secret-scan-report.json'
const utf8Decoder = new TextDecoder('utf-8', { fatal: true })

const fixedRules = Object.freeze([
  ['private_key', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/u],
  ['aws_access_key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u],
  ['github_token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/u],
  ['gitlab_token', /\bglpat-[A-Za-z0-9_-]{20,}\b/u],
  ['slack_token', /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/u],
  ['stripe_live_key', /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/u],
  ['openai_api_key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/u],
  [
    'authorization_header',
    /\b(?:authorization|proxy-authorization)\s*[:=]\s*(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{20,}/iu,
  ],
  [
    'sensitive_url_query',
    /[?&](?:api[-_]?key|access[-_]?token|refresh[-_]?token|signature|sig|token)=[A-Za-z0-9._~+/=-]{16,}/iu,
  ],
])

const credentialAssignment =
  /\b(?:api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password)\s*[:=]\s*['"`]([^'"`\s]{20,})['"`]/giu

const hashText = (value) => createHash('sha256').update(value).digest('hex')

const normalizedPath = (value) => value.split(path.sep).join('/')

const allowlistKey = ({ path: file, line, rule, sha256 }) => `${file}:${line}:${rule}:${sha256}`

const shannonEntropy = (value) => {
  const counts = new Map()
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1)
  return [...counts.values()].reduce((entropy, count) => {
    const probability = count / value.length
    return entropy - probability * Math.log2(probability)
  }, 0)
}

const looksLikeOpaqueCredential = (value) => {
  if (/^(?:example|test|fake|dummy|placeholder|redacted|not-a-secret)/iu.test(value)) return false
  return shannonEntropy(value) >= 3.5
}

const findingsForLine = (line) => {
  const rules = fixedRules.filter(([, pattern]) => pattern.test(line)).map(([rule]) => rule)
  for (const match of line.matchAll(credentialAssignment)) {
    if (looksLikeOpaqueCredential(match[1])) rules.push('opaque_credential_assignment')
  }
  return [...new Set(rules)].sort()
}

const assertRelativePath = (value, label) => {
  if (
    typeof value !== 'string' ||
    !value ||
    path.isAbsolute(value) ||
    value.split(/[\\/]/u).some((segment) => segment === '..')
  ) {
    throw new TypeError(`${label} must be a non-empty repository-relative path.`)
  }
  return value.replaceAll('\\', '/')
}

export const validateSecretScanAllowlist = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Secret scan allowlist must be an object.')
  }
  if (value.schemaVersion !== 1 || !Array.isArray(value.entries)) {
    throw new TypeError('Secret scan allowlist must have schemaVersion 1 and an entries array.')
  }
  const knownRules = new Set([...fixedRules.map(([rule]) => rule), 'opaque_credential_assignment'])
  const seenIds = new Set()
  const seenKeys = new Set()
  const entries = value.entries.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError('Secret scan allowlist entries must be objects.')
    }
    if (typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{2,79}$/u.test(entry.id) || seenIds.has(entry.id)) {
      throw new TypeError('Secret scan allowlist entry ids must be unique, stable identifiers.')
    }
    if (!knownRules.has(entry.rule)) throw new TypeError(`Unknown secret scan rule: ${entry.rule}`)
    if (!Number.isSafeInteger(entry.line) || entry.line <= 0) {
      throw new TypeError('Secret scan allowlist entry lines must be positive integers.')
    }
    if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(entry.sha256)) {
      throw new TypeError('Secret scan allowlist entries require a lowercase SHA-256 line hash.')
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 12) {
      throw new TypeError('Secret scan allowlist entries require a specific reason.')
    }
    const normalized = {
      id: entry.id,
      path: assertRelativePath(entry.path, 'Secret scan allowlist entry path'),
      line: entry.line,
      rule: entry.rule,
      sha256: entry.sha256,
      reason: entry.reason.trim(),
    }
    const key = allowlistKey(normalized)
    if (seenKeys.has(key)) throw new TypeError('Secret scan allowlist entries must not duplicate a finding.')
    seenIds.add(normalized.id)
    seenKeys.add(key)
    return normalized
  })
  return Object.freeze(entries)
}

export const scanTrackedTextFiles = async ({ root, paths, allowlist }) => {
  const absoluteRoot = path.resolve(root)
  const entries = validateSecretScanAllowlist(allowlist)
  const allowed = new Map(entries.map((entry) => [allowlistKey(entry), entry]))
  const consumedAllowlistIds = new Set()
  const findings = []
  const skippedBinaryFiles = []
  const skippedMissingFiles = []
  let scannedTextFiles = 0

  for (const file of [...paths].sort()) {
    const repositoryPath = assertRelativePath(normalizedPath(file), 'Tracked file path')
    const absolutePath = path.resolve(absoluteRoot, repositoryPath)
    if (path.relative(absoluteRoot, absolutePath).startsWith('..')) {
      throw new TypeError(`Tracked file escapes repository root: ${repositoryPath}`)
    }
    let info
    try {
      info = await lstat(absolutePath)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        skippedMissingFiles.push(repositoryPath)
        continue
      }
      throw error
    }
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new TypeError(`Tracked file must be a regular file: ${repositoryPath}`)
    }
    const bytes = await readFile(absolutePath)
    let text
    try {
      if (bytes.includes(0)) throw new TypeError('binary')
      text = utf8Decoder.decode(bytes)
    } catch {
      skippedBinaryFiles.push(repositoryPath)
      continue
    }
    scannedTextFiles += 1
    for (const [index, line] of text.split(/\r?\n/u).entries()) {
      const lineNumber = index + 1
      const lineHash = hashText(line)
      for (const rule of findingsForLine(line)) {
        const key = allowlistKey({ path: repositoryPath, line: lineNumber, rule, sha256: lineHash })
        const allowedEntry = allowed.get(key)
        if (allowedEntry) {
          consumedAllowlistIds.add(allowedEntry.id)
          continue
        }
        findings.push({ path: repositoryPath, line: lineNumber, rule })
      }
    }
  }

  const staleAllowlistEntries = entries.filter((entry) => !consumedAllowlistIds.has(entry.id)).map((entry) => entry.id)
  return {
    summary: {
      worktreeFiles: paths.length,
      scannedTextFiles,
      skippedBinaryFiles: skippedBinaryFiles.length,
      skippedMissingFiles: skippedMissingFiles.length,
      findings: findings.length,
      staleAllowlistEntries: staleAllowlistEntries.length,
    },
    findings: findings.sort(
      (left, right) =>
        left.path.localeCompare(right.path) || left.line - right.line || left.rule.localeCompare(right.rule),
    ),
    skippedBinaryFiles: skippedBinaryFiles.sort(),
    skippedMissingFiles: skippedMissingFiles.sort(),
    staleAllowlistEntries,
  }
}

const worktreeFiles = (root) => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '-z'], { cwd: root, encoding: 'buffer' })
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'buffer',
  })
  return [
    ...new Set([...tracked.toString('utf8').split('\0'), ...untracked.toString('utf8').split('\0')].filter(Boolean)),
  ]
}

const main = async () => {
  const allowlistPath = path.join(repositoryRoot, allowlistRelativePath)
  const allowlist = JSON.parse(await readFile(allowlistPath, 'utf8'))
  const report = await scanTrackedTextFiles({ root: repositoryRoot, paths: worktreeFiles(repositoryRoot), allowlist })
  const result = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    scope: 'Current non-ignored Git worktree UTF-8 text files; binary and deleted paths are reported but not decoded.',
    allowlist: allowlistRelativePath,
    ...report,
  }
  const outputPath = path.join(repositoryRoot, outputRelativePath)
  await mkdir(path.dirname(outputPath), { recursive: true })
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  console.log(
    `Secret scan: ${result.summary.scannedTextFiles}/${result.summary.worktreeFiles} worktree files scanned; ${result.summary.findings} finding(s).`,
  )
  console.log(`Report: ${outputRelativePath}`)
  if (result.summary.findings > 0 || result.summary.staleAllowlistEntries > 0) {
    for (const finding of result.findings) console.error(`- ${finding.path}:${finding.line} (${finding.rule})`)
    for (const entryId of result.staleAllowlistEntries) console.error(`- stale allowlist entry: ${entryId}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
