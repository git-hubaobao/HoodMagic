import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { libraryContentKind, libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../WorkbenchStoreContracts'

export type ContentRecoveryReport = Readonly<{ recovered: number; abandoned: number; failed: readonly string[] }>
type Publication = Readonly<{ version: 1; content: ManagedWorkbenchContent; stagedName: string; ownerOperationId?: string }>
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const PUBLICATION_NAME = /^[a-f0-9-]{36}\.json$/u
const STAGED_NAME = /^[a-f0-9-]{36}\.part$/u

/** The caller holds the content-publication gate. Only Main-owned relative names are journaled. */
export class ManagedContentPublication {
  readonly directory: string
  constructor(private readonly workbenchDirectory: string, private readonly store: WorkbenchStorePort) {
    this.directory = join(workbenchDirectory, 'publications')
  }

  async publish(stagedPath: string, content: ManagedWorkbenchContent, ownerOperationId?: string): Promise<{ content: ManagedWorkbenchContent; reused: boolean }> {
    const stagedName = basename(stagedPath)
    if (!STAGED_NAME.test(stagedName) || stagedPath !== join(this.workbenchDirectory, 'staging', stagedName)) throw new WorkbenchInputError('invalid_publication', 'The staged content is not owned by this publication.')
    const publication = parsePublication({ version: 1, content, stagedName, ...(ownerOperationId ? { ownerOperationId } : {}) })
    await this.ensureDirectory()
    const target = join(this.workbenchDirectory, content.relativePath)
    const reused = await this.verifyFile(target, content)
    // Flush the intent before making the final blob visible. A process interruption after
    // rename, database registration, or retention registration can replay this same record.
    const journalPath = join(this.directory, `${randomUUID()}.json`)
    const handle = await open(journalPath, 'wx', 0o600)
    try { await handle.writeFile(JSON.stringify(publication), 'utf8'); await handle.sync() } finally { await handle.close() }
    if (!reused) await rename(stagedPath, target)
    const saved = await this.register(publication)
    await unlink(journalPath)
    return { content: saved, reused }
  }

  async recover(): Promise<ContentRecoveryReport> {
    await this.ensureDirectory()
    const files = await readdir(this.directory, { withFileTypes: true })
    if (files.length > 100_000) throw new WorkbenchInputError('publication_limit_exceeded', 'There are too many pending content publications to recover safely.')
    let recovered = 0, abandoned = 0
    const failed: string[] = []
    for (const file of files) {
      if (!file.isFile() || !PUBLICATION_NAME.test(file.name)) { failed.push(file.name); continue }
      const journalPath = join(this.directory, file.name)
      try {
        const info = await lstat(journalPath)
        if (!info.isFile() || info.isSymbolicLink() || info.size > 16_384) throw new Error('Invalid publication journal.')
        const publication = parsePublication(JSON.parse(await readFile(journalPath, 'utf8')))
        const target = join(this.workbenchDirectory, publication.content.relativePath)
        if (!await this.verifyFile(target, publication.content)) {
          const staged = join(this.workbenchDirectory, 'staging', publication.stagedName)
          if (!await this.verifyFile(staged, publication.content)) {
            // The attempt ended before publication. No other file is inferred or removed.
            await unlink(journalPath); abandoned += 1; continue
          }
          await rename(staged, target)
        }
        await this.register(publication)
        await unlink(journalPath)
        recovered += 1
      } catch {
        // Preserve evidence and the source blob; a malformed or failed record is never
        // replaced by an empty/default record or used to delete another operation's data.
        failed.push(file.name)
      }
    }
    return { recovered, abandoned, failed }
  }

  private async register(publication: Publication): Promise<ManagedWorkbenchContent> {
    const content = await this.store.workbench({ type: 'putManagedContent', input: { content: publication.content } })
    if (publication.ownerOperationId) await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: publication.ownerOperationId, contentId: content.id, referenceId: content.id } })
    return content
  }

  private async verifyFile(filePath: string, content: ManagedWorkbenchContent): Promise<boolean> {
    let info
    try { info = await lstat(filePath) } catch (error) { if (absent(error)) return false; throw error }
    if (!info.isFile() || info.isSymbolicLink() || info.size !== content.sizeBytes || await realpath(filePath) !== join(await realpath(join(filePath, '..')), basename(filePath))) throw new WorkbenchInputError('content_integrity_failed', 'An existing managed file does not match its content identity.')
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(filePath)) hash.update(bytes as Buffer)
    if (hash.digest('hex') !== content.sha256) throw new WorkbenchInputError('content_integrity_failed', 'An existing managed file does not match its content identity.')
    return true
  }

  private async ensureDirectory(): Promise<void> {
    for (const directory of [this.workbenchDirectory, join(this.workbenchDirectory, 'blobs'), join(this.workbenchDirectory, 'staging'), this.directory]) {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const info = await lstat(directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_content_directory', 'Managed content directories cannot be symbolic links.')
    }
  }
}

function parsePublication(value: unknown): Publication {
  if (!libraryRecord(value) || value.version !== 1 || !libraryRecord(value.content) || typeof value.stagedName !== 'string' || !STAGED_NAME.test(value.stagedName)) throw new WorkbenchInputError('invalid_publication', 'The content publication record is invalid.')
  const c = value.content
  if (typeof c.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(c.sha256) || typeof c.id !== 'string' || !new RegExp(`^${c.sha256}\\.[a-z0-9]{1,12}$`, 'u').test(c.id) || c.relativePath !== `blobs/${c.id}` || typeof c.mimeType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(c.mimeType) || typeof c.createdAt !== 'string' || !Number.isFinite(Date.parse(c.createdAt))) throw new WorkbenchInputError('invalid_publication', 'The content publication identity is invalid.')
  const content: ManagedWorkbenchContent = { id: c.id, sha256: c.sha256, relativePath: c.relativePath, mimeType: c.mimeType, sizeBytes: libraryRevision(c.sizeBytes), contentKind: libraryContentKind(c.contentKind), originalName: libraryName(c.originalName), createdAt: c.createdAt }
  return { version: 1, content, stagedName: value.stagedName, ...(value.ownerOperationId !== undefined ? { ownerOperationId: libraryIdentity(value.ownerOperationId) } : {}) }
}
