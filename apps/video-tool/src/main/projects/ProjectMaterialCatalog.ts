import type { MaterialRequest } from '../../shared/creative/projectMaterial'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, readFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Dialog } from 'electron'
import type { LibraryEntry, LibraryOriginalSelection } from '../../shared/workbench/libraryContracts'
import { libraryRecord, parseLibraryListQuery } from '../../shared/workbench/libraryValidation'
import { isWithinDirectory } from '../creative/CreativeDirectoryGrants'
import { MAX_LIBRARY_CLIPBOARD_BYTES } from '../workbench/library/LibrarySelectionAdmission'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { projectPaths } from './ProjectScope'

export type MaterialItem = { token: string; title: string; kind: LibraryEntry['contentKind']; sizeBytes?: number }
export type Page = { items: MaterialItem[]; nextCursor?: string }
export const invalid = () => Error('Refresh the personal library and select a current local original.')
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

export function validate(r: unknown): asserts r is MaterialRequest {
  if (!libraryRecord(r) || r.type !== 'projectMaterial') throw invalid()
  const fields = ['type', 'action']
  if (r.action === 'list') {
    fields.push('search', 'cursor')
    if (r.search !== undefined && (typeof r.search !== 'string' || r.search.length > 500)) throw invalid()
    if (r.cursor !== undefined && (typeof r.cursor !== 'string' || !/^[a-zA-Z0-9_-]{1,2048}$/.test(r.cursor))) throw invalid()
  } else if (r.action === 'copy') {
    fields.push('token', 'operationId')
    if (typeof r.token !== 'string' || !/^[a-f0-9-]{36}$/.test(r.token) || typeof r.operationId !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,96}$/.test(r.operationId)) throw invalid()
  } else throw invalid()
  if (Object.keys(r).some(k => !fields.includes(k))) throw invalid()
}

// Only Main supplies the installation key. Recheck the current registration on
// each side of the native confirmation, including a newly published project.
export async function registeredFile(host: string, key: string, projectId: string) {
  const { descriptor } = projectPaths(host, key)
  const info = await lstat(descriptor)
  if (!info.isFile() || info.isSymbolicLink() || info.size > 16384 || await realpath(descriptor) !== descriptor) throw invalid()
  const saved = JSON.parse(await readFile(descriptor, 'utf8'))
  if (!projectId || saved.projectId !== projectId || typeof saved.file !== 'string') throw invalid()
  return saved.file as string
}

// The personal library also projects generated results, transferred projects
// and cloud aliases. Do not treat these projections as personal imports.
function eligible(entry: LibraryEntry) {
  return ['managed_file', 'text_item', 'legacy_asset'].includes(entry.source.kind) &&
    !entry.legacyRegistrationUnavailable && !['missing', 'remote'].includes(entry.availability) &&
    (entry.sizeBytes === undefined || entry.sizeBytes <= MAX_LIBRARY_CLIPBOARD_BYTES)
}

async function verifyPath(root: string, file: string) {
  if (!isWithinDirectory(root, file) || await realpath(file) !== file || (await lstat(file)).nlink !== 1) throw invalid()
}

async function snapshot(library: WorkbenchLibraryService, entry: LibraryEntry) {
  const source = entry.source
  let expected: string | undefined
  const legacy = source.kind === 'legacy_asset'
  const root = join(library.dependencies.dataDirectory, legacy ? 'local-assets' : 'workbench/blobs')
  if (legacy) {
    const asset = (await library.dependencies.readData()).assetCache.items.find(a => a.id === source.assetId)
    if (asset?.libraryKind !== 'local' || !asset.localFilePath || !asset.contentHash || asset.librarySelection ||
      asset.libraryOrigin === 'cloud' || asset.localAssetOwner?.kind === 'canvas_input') throw invalid()
    await verifyPath(root, asset.localFilePath)
    expected = asset.contentHash
  } else if (source.kind === 'managed_file') {
    if (!/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/.test(source.fileId)) throw invalid()
    await verifyPath(root, join(root, source.fileId))
    expected = source.fileId.slice(0, 64)
  }
  // Never resolve a cloud placement, download an asset or expose a source path.
  const original = await library.sources.resolveLocal(entry)
  const suffix = entry.contentKind === 'text' ? (original.mimeType === 'text/markdown' ? '.md' : '.txt') : ''
  const title = basename(entry.title.replaceAll('\\', '/')).replace(/[\p{Cc}<>:"|?*]/gu, '_').trim() || 'Material'
  const name = suffix && !title.toLowerCase().endsWith(suffix) ? title.slice(0, 230) + suffix : title.slice(0, 240)
  if ('text' in original) {
    if (source.kind !== 'text_item' || Buffer.byteLength(original.text) > MAX_LIBRARY_CLIPBOARD_BYTES) throw invalid()
    return { name, bytes: Buffer.from(original.text) }
  }
  if (!expected || original.sizeBytes > MAX_LIBRARY_CLIPBOARD_BYTES) throw invalid()
  await verifyPath(root, original.filePath)
  const handle = await open(original.filePath, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size !== original.sizeBytes || info.nlink !== 1) throw invalid()
    const bytes = Buffer.alloc(info.size)
    let offset = 0
    while (offset < info.size) {
      const read = await handle.read(bytes, offset, info.size - offset, offset)
      if (!read.bytesRead) throw invalid()
      offset += read.bytesRead
    }
    if (digest(bytes) !== expected) throw invalid()
    return { name, bytes }
  } finally { await handle.close() }
}

type Grant = { owner: string; expires: number; selection: LibraryOriginalSelection; title: string }
export function personalCatalog(host: string, library: WorkbenchLibraryService, dialog: Pick<Dialog, 'showMessageBox'>, signal: AbortSignal) {
  const grants = new Map<string, Grant>()
  let confirming = false
  return async (input: unknown) => {
    if (!libraryRecord(input) || typeof input.key !== 'string' || typeof input.projectId !== 'string') throw invalid()
    const { key, projectId, request } = input
    validate(request)
    const file = await registeredFile(host, key, projectId)
    const owner = `${key}:${projectId}`
    signal.throwIfAborted()
    await library.initialize()
    if (request.action === 'list') {
      await library.sources.sync()
      // Reuse the filtered native query, but not projectPage: listing must not
      // materialize originals, thumbnails or preview URLs before a user chooses.
      const query = parseLibraryListQuery({ scope: { kind: 'local' }, limit: 40, search: request.search, cursor: request.cursor })
      const page = await library.dependencies.store.workbench({ type: 'list', input: query })
      const items: MaterialItem[] = []
      for (const [token, grant] of grants) if (grant.expires <= Date.now()) grants.delete(token)
      for (const { entry, placement } of page.items) {
        if (placement.scope.kind !== 'local' || placement.deletedAt || !eligible(entry)) continue
        const token = randomUUID()
        if (grants.size >= 1000) {
          const oldest = grants.keys().next().value
          if (oldest) grants.delete(oldest)
        }
        grants.set(token, { owner, title: entry.title, expires: Date.now() + 5 * 60000,
          selection: { entryId: entry.id, placementId: placement.id, expectedEntryRevision: entry.revision, expectedPlacementRevision: placement.revision } })
        items.push({ token, title: entry.title, kind: entry.contentKind, ...(entry.sizeBytes !== undefined ? { sizeBytes: entry.sizeBytes } : {}) })
      }
      const result: Page = { items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) }
      return { meta: { action: 'list' }, bytes: Buffer.from(JSON.stringify(result)) }
    }
    const grant = grants.get(request.token)
    if (confirming || !grant || grant.owner !== owner || grant.expires <= Date.now()) throw invalid()
    grants.delete(request.token)
    confirming = true
    try {
      const s = grant.selection
      const current = async () => {
        signal.throwIfAborted()
        if (grant.expires <= Date.now() || await registeredFile(host, key, projectId) !== file) throw invalid()
        const { stored, placement } = await library.sources.requireSelection(s.entryId, s.placementId, s.expectedEntryRevision, s.expectedPlacementRevision)
        if (placement.scope.kind !== 'local' || !eligible(stored.entry) || stored.entry.title !== grant.title) throw invalid()
        return stored.entry
      }
      const entry = await current()
      const answer = await dialog.showMessageBox({ type: 'question', title: '个人素材库 / Personal library',
        message: '将个人素材的独立副本存入此工程？ / Copy this personal item into this project?',
        detail: `${entry.title}\n→ ${file}\n\n不关联原件，不上传。 / No live link or upload.`,
        buttons: ['取消 / Cancel', '复制到工程 / Copy to project'], defaultId: 0, cancelId: 0, noLink: true, signal })
      if (answer.response !== 1) return { meta: { cancelled: true } }
      const { name, bytes } = await snapshot(library, await current())
      await current()
      return { meta: { action: 'copy', name, source: digest(JSON.stringify(s)), revision: s.expectedEntryRevision,
        placementRevision: s.expectedPlacementRevision, approvedAt: new Date().toISOString() }, bytes }
    } finally { confirming = false }
  }
}
