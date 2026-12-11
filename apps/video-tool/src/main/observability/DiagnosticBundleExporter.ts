import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path'

import { scanDiagnosticText } from './DiagnosticSecretScanner'

export type DiagnosticEntryCategory =
  | 'logs'
  | 'crash'
  | 'system'
  | 'integrity'
  | 'timeline'
  | 'prompt'
  | 'media'
  | 'secret'

export type DiagnosticExportEntry = Readonly<{
  id: string
  category: DiagnosticEntryCategory
  relativePath: string
  sourcePath?: string
  content?: string
}>

export type DiagnosticBundleManifest = Readonly<{
  format: 'hoodmagic-diagnostics-v1'
  createdAt: string
  privacy: Readonly<{ promptsIncluded: false; mediaIncluded: false; secretsIncluded: false }>
  included: readonly Readonly<{
    id: string
    category: DiagnosticEntryCategory
    relativePath: string
    bytes: number
    sha256: string
  }>[]
  excluded: readonly Readonly<{ id: string; category: DiagnosticEntryCategory; reason: string }>[]
  scan: Readonly<{ filesScanned: number; findings: 0 }>
}>

export type DiagnosticBundleExporterOptions = Readonly<{
  targetPath: string
  entries: readonly DiagnosticExportEntry[]
  createdAt?: string
  maxFileBytes?: number
  maxTotalBytes?: number
}>

const SAFE_TEXT_EXTENSIONS = new Set(['.json', '.jsonl', '.log', '.txt'])
const EXCLUDED_CATEGORIES = new Set<DiagnosticEntryCategory>(['prompt', 'media', 'secret'])
const MAX_ENTRIES = 256
const SAFE_ENTRY_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/u

const sha256 = (value: Uint8Array | string): string => createHash('sha256').update(value).digest('hex')

const hasUnsafeControlCharacter = (text: string): boolean =>
  Array.from(text).some((character) => {
    const code = character.charCodeAt(0)
    return code < 32 && code !== 9 && code !== 10 && code !== 13
  })

const safeRelativePath = (value: string): string => {
  if (!value || isAbsolute(value)) throw new TypeError('Diagnostic relativePath must be a non-empty relative path.')
  const normalized = normalize(value)
  if (normalized === '..' || normalized.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new TypeError('Diagnostic relativePath escapes the bundle.')
  }
  const portablePath = normalized.replaceAll('\\', '/')
  if (
    portablePath.length > 240 ||
    portablePath.split('/').some((segment) => !segment || !/^[a-zA-Z0-9._-]+$/u.test(segment))
  ) {
    throw new TypeError('Diagnostic relativePath contains unsafe characters or is too long.')
  }
  if (!SAFE_TEXT_EXTENSIONS.has(extname(normalized).toLowerCase())) {
    throw new TypeError('Diagnostic bundles accept only JSON, JSONL, log, and text files.')
  }
  return normalized
}

const assertInside = (root: string, path: string): void => {
  const child = relative(resolve(root), resolve(path))
  if (
    !child ||
    child === '..' ||
    child.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(child)
  ) {
    throw new TypeError('Diagnostic output path escapes the temporary bundle.')
  }
}

const readEntry = async (entry: DiagnosticExportEntry, maxFileBytes: number): Promise<Buffer> => {
  if ((entry.sourcePath ? 1 : 0) + (entry.content === undefined ? 0 : 1) !== 1) {
    throw new TypeError(`Diagnostic entry ${entry.id} must provide exactly one source.`)
  }
  if (entry.content !== undefined) {
    const bytes = Buffer.from(entry.content, 'utf8')
    if (bytes.length > maxFileBytes) throw new RangeError(`Diagnostic entry ${entry.id} exceeds the file limit.`)
    return bytes
  }
  const sourcePath = entry.sourcePath
  if (!sourcePath) throw new TypeError(`Diagnostic entry ${entry.id} does not have a source path.`)
  const info = await lstat(sourcePath)
  if (!info.isFile() || info.isSymbolicLink())
    throw new TypeError(`Diagnostic source ${entry.id} is not a regular file.`)
  if (info.size > maxFileBytes) throw new RangeError(`Diagnostic entry ${entry.id} exceeds the file limit.`)
  return readFile(sourcePath)
}

export const exportDiagnosticBundle = async (
  options: DiagnosticBundleExporterOptions,
): Promise<DiagnosticBundleManifest> => {
  const maxFileBytes = options.maxFileBytes ?? 25 * 1_024 * 1_024
  const maxTotalBytes = options.maxTotalBytes ?? 100 * 1_024 * 1_024
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) throw new TypeError('maxFileBytes must be positive.')
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < maxFileBytes) {
    throw new TypeError('maxTotalBytes must be an integer at least maxFileBytes.')
  }
  if (options.entries.length > MAX_ENTRIES)
    throw new RangeError(`Diagnostic bundles accept at most ${MAX_ENTRIES} entries.`)
  const createdAt = new Date(options.createdAt ?? new Date().toISOString())
  if (Number.isNaN(createdAt.valueOf())) throw new TypeError('Diagnostic createdAt must be a valid date.')
  const parent = dirname(options.targetPath)
  const temporaryPath = join(parent, `.${randomUUID()}.diagnostics.tmp`)
  const included: Array<DiagnosticBundleManifest['included'][number]> = []
  const excluded: Array<DiagnosticBundleManifest['excluded'][number]> = []
  const seenIds = new Set<string>()
  const seenPaths = new Set<string>()
  let totalBytes = 0
  await mkdir(parent, { recursive: true, mode: 0o700 })
  try {
    await mkdir(temporaryPath, { mode: 0o700 })
    await chmod(temporaryPath, 0o700)
    for (const entry of options.entries) {
      if (!SAFE_ENTRY_ID_PATTERN.test(entry.id) || seenIds.has(entry.id))
        throw new TypeError('Diagnostic entry ids must be non-empty and unique.')
      seenIds.add(entry.id)
      if (EXCLUDED_CATEGORIES.has(entry.category)) {
        excluded.push({ id: entry.id, category: entry.category, reason: 'excluded_by_default_privacy_policy' })
        continue
      }
      const relativePath = safeRelativePath(entry.relativePath)
      const pathIdentity = process.platform === 'win32' ? relativePath.toLowerCase() : relativePath
      if (seenPaths.has(pathIdentity) || relativePath === 'manifest.json') {
        throw new TypeError('Diagnostic relative paths must be unique and cannot replace the manifest.')
      }
      seenPaths.add(pathIdentity)
      const bytes = await readEntry(entry, maxFileBytes)
      totalBytes += bytes.length
      if (totalBytes > maxTotalBytes) throw new RangeError('Diagnostic bundle exceeds the total byte limit.')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (hasUnsafeControlCharacter(text)) {
        throw new Error(`Diagnostic privacy scan rejected ${entry.id}: binary_content.`)
      }
      const findings = scanDiagnosticText(text)
      if (findings.length > 0) {
        const kinds = [...new Set(findings.map((finding) => finding.kind))].sort().join(',')
        throw new Error(`Diagnostic privacy scan rejected ${entry.id}: ${kinds}.`)
      }
      const target = resolve(temporaryPath, relativePath)
      assertInside(temporaryPath, target)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, bytes, { mode: 0o600, flag: 'wx' })
      await chmod(target, 0o600)
      included.push({
        id: entry.id,
        category: entry.category,
        relativePath: relativePath.replaceAll('\\', '/'),
        bytes: bytes.length,
        sha256: sha256(bytes),
      })
    }
    const manifest: DiagnosticBundleManifest = Object.freeze({
      format: 'hoodmagic-diagnostics-v1',
      createdAt: createdAt.toISOString(),
      privacy: { promptsIncluded: false, mediaIncluded: false, secretsIncluded: false } as const,
      included: included.sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
      excluded: excluded.sort((left, right) => left.id.localeCompare(right.id)),
      scan: { filesScanned: included.length, findings: 0 as const },
    })
    const manifestPath = join(temporaryPath, 'manifest.json')
    const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
    const manifestFindings = scanDiagnosticText(manifestText)
    if (manifestFindings.length > 0) throw new Error('Diagnostic privacy scan rejected manifest metadata.')
    if (totalBytes + Buffer.byteLength(manifestText) > maxTotalBytes) {
      throw new RangeError('Diagnostic bundle and manifest exceed the total byte limit.')
    }
    await writeFile(manifestPath, manifestText, { mode: 0o600, flag: 'wx' })
    await chmod(manifestPath, 0o600)
    await rename(temporaryPath, options.targetPath)
    return manifest
  } catch (error) {
    await rm(temporaryPath, { recursive: true, force: true })
    throw error
  }
}
