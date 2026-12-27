import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, realpath, statfs, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { jsonEntry, verifyProject, type ProjectFileManifest } from '../files/ProjectFileModel'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer } from '../../workbench/projects/ProjectContainerWriter'
import { captureLegacySource } from './LegacySourceSnapshot'
import { assembleLegacyProject } from './LegacyProjectCapture'
import type { LegacySource } from './legacyProjectPreflight'

import { isGrantedLegacyProfile, ordinaryPath } from './LegacyAccess'
import type { ProjectContainerOptions } from '../../workbench/projects/ProjectContainerPaths'

type Publication = {
  destination: string
  revision: string
  check: () => Promise<void>
  progress: NonNullable<ProjectContainerOptions['onProgress']>
}
// Direct open is reserved for offline synthetic fixtures.
const fixtures = fileURLToPath(new URL('../../../../../../tmp/project-canvas', import.meta.url))
const conflict = () => new Error('Migration source or destination changed. Neither file was overwritten.')
type Phase = 'prepared' | 'published' | 'original'
type Receipt = Readonly<{
  staging?: { name:string; dev:string; ino:string }
  destination?: string; phase: Phase; sourceIdentity: string; sourceRevision: string; targetFormat: 2; digest: string
  fileId: string; projectId: string; idMap: Record<string, string>; originalBytes: number
  pending: Awaited<ReturnType<typeof captureLegacySource>>['pending']
}>

async function openLedger(root: string, name: 'receipts.sqlite' | 'publication.sqlite') {
  const file = join(root, name)
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const info = await lstat(file + suffix).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)) throw conflict()
  }
  return new DatabaseSync(file)
}

async function digest(file: string) {
  const info = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) return undefined
  if (!info.isFile() || info.isSymbolicLink()) throw conflict()
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}

// A hard stop after link() can leave both names for the same verified file.
// Never scan for leftovers or remove a path based on a filename pattern alone.
async function finishPreparedLink(destination:string, receipt:Receipt) {
  const target=await lstat(destination,{bigint:true})
  if (target.nlink===1n) return
  const staging=receipt.staging
  if (target.nlink!==2n || receipt.phase!=='prepared' || !staging ||
      !/^\.hoodmagic-project-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.part$/u.test(staging.name) ||
      !target.isFile() || !target.ino || String(target.dev)!==staging.dev || String(target.ino)!==staging.ino) throw conflict()
  const part=join(dirname(destination),staging.name)
  await ordinaryPath(dirname(destination),true)
  if (part.toLowerCase()===destination.toLowerCase() || await digest(part)!==receipt.digest) throw conflict()
  for (const file of [part,destination]) {
    const current=await lstat(file,{bigint:true})
    if (!current.isFile() || current.isSymbolicLink() || current.nlink!==2n || current.dev!==target.dev ||
        current.ino!==target.ino || current.mtimeNs!==target.mtimeNs) throw conflict()
  }
  await unlink(part)
  await ordinaryPath(destination)
  if (await digest(destination)!==receipt.digest) throw conflict()
}

/** A separate, persistent ledger per migration sandbox. Never put the old
 * identity map, account bindings or reconciliation queue in a portable file. */
export class LegacyMigration {
  private constructor(private readonly root: string, private readonly db: DatabaseSync, private readonly publication?: Publication) {}

  static async forDesktop(host: string, source: LegacySource, publication: Publication) {
    if (!isGrantedLegacyProfile(source.profile)) throw conflict()
    const root = join(host, 'legacy-migration')
    await mkdir(root, { recursive: true })
    await ordinaryPath(root, true)
    return this.connect(root, publication)
  }

  static async lookup(host: string, id: string) {
    const root = join(host, 'legacy-migration')
    const file = join(root, 'receipts.sqlite')
    try { await ordinaryPath(root, true); await ordinaryPath(file) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
      const row = db.prepare('SELECT receipt FROM receipts WHERE source=?').get(id)
      if (!row) return undefined
      const receipt: Receipt = JSON.parse(String(row.receipt))
      if (receipt.sourceIdentity !== id || !receipt.destination || !['prepared','published','original'].includes(receipt.phase)) throw conflict()
      return receipt
    } finally { db.close() }
  }

  // The path in a receipt is not an identity. Ordinary saves change the
  // digest and generation while retaining the file and project identifiers.
  static async matchesPublication(host: string, receipt: Receipt) {
    if (!receipt.destination || receipt.phase !== 'published') return false
    const source = receipt.destination
    await ordinaryPath(dirname(source), true)
    await ordinaryPath(source)
    const before = await digest(source)
    if (before === receipt.digest) return true
    const staged = await stageProjectContainer(source, join(host, 'legacy-migration', 'verify'))
    try {
      const { manifest } = await verifyProject(staged)
      return manifest.fileId === receipt.fileId && manifest.projectId === receipt.projectId &&
        manifest.generation > 1 && await digest(source) === before
    } finally { await staged.dispose() }
  }

  static async open(root: string) {
    if (resolve(root) !== root || dirname(root) !== fixtures || !/^migration-[a-zA-Z0-9_-]+$/u.test(basename(root)) ||
        (await realpath(root)) !== root || (await lstat(root)).isSymbolicLink()) throw conflict()
    return this.connect(root)
  }

  private static async connect(root: string, publication?: Publication) {
    const db = await openLedger(root, 'receipts.sqlite')
    try {
      db.exec(`PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS receipts (source TEXT PRIMARY KEY, receipt TEXT NOT NULL) STRICT`)
      return new LegacyMigration(root, db, publication)
    } catch (error) { db.close(); throw error }
  }

  close() { this.db.close() }

  private record(id: string): Receipt | undefined {
    const row = this.db.prepare('SELECT receipt FROM receipts WHERE source=?').get(id)
    return row ? JSON.parse(String(row.receipt)) : undefined
  }

  private commit(previous: Receipt | undefined, next: Receipt) {
    const result = previous
      ? this.db.prepare('UPDATE receipts SET receipt=? WHERE source=? AND receipt=?').run(JSON.stringify(next), next.sourceIdentity, JSON.stringify(previous))
      : this.db.prepare('INSERT OR IGNORE INTO receipts VALUES(?,?)').run(next.sourceIdentity, JSON.stringify(next))
    if (result.changes !== 1) throw conflict()
    return next
  }

  // Rollback is a change of routing only. An already edited v2 file is never
  // renamed, deleted, replaced, or replayed against the original database.
  async returnToOriginal(source: LegacySource, projectId: string) {
    const { sourceIdentity } = await captureLegacySource(source, projectId)
    const previous = this.record(sourceIdentity)
    if (!previous || previous.phase === 'prepared') throw conflict()
    return previous.phase === 'original' ? previous : this.commit(previous, { ...previous, phase: 'original' })
  }

  async copy(source: LegacySource, projectId: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    // Hold a separate SQLite reservation across both durable receipt commits
    // and the filesystem publish. A process exit automatically releases it.
    const lock = await openLedger(this.root, 'publication.sqlite')
    try {
      lock.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0; BEGIN IMMEDIATE')
      return await this.copyReserved(source, projectId, signal)
    } finally { lock.close() }
  }

  private async copyReserved(source: LegacySource, projectId: string, signal?: AbortSignal) {
    const { workspaceItems, tasks, imageTasks, imageArtifacts, assetCache } = source.data
    const pinned = { profile: source.profile, databasePath: source.databasePath,
      data: structuredClone({ workspaceItems, tasks, imageTasks, imageArtifacts, ...(assetCache ? { assetCache } : {}) }) }
    const frozen = await captureLegacySource(pinned, projectId)
    signal?.throwIfAborted()
    const { sourceIdentity, sourceRevision, pending, originalBytes } = frozen
    if (frozen.issues.length) throw new Error('Legacy project contains unresolved history: ' + frozen.issues.map(i => i.reason).join(', '))
    if (!/^[a-f0-9]{64}$/u.test(sourceIdentity)) throw conflict()
    const publication = this.publication
    if (publication && (publication.revision !== sourceRevision || !isGrantedLegacyProfile(source.profile))) throw conflict()
    const destination = publication?.destination ?? join(this.root, `${sourceIdentity}.hoodcreative`)
    const previous = this.record(sourceIdentity)
    if (previous?.destination && previous.destination !== destination) throw conflict()
    const existing = await digest(destination)
    if (previous && (previous.sourceRevision !== sourceRevision || previous.sourceIdentity !== sourceIdentity ||
        previous.targetFormat !== 2 || previous.phase === 'original')) throw conflict()
    if (existing) {
      signal?.throwIfAborted()
      if (!previous || existing !== previous.digest || this.record(sourceIdentity)?.phase !== previous.phase) throw conflict()
      await publication?.check()
      await finishPreparedLink(destination,previous)
      const receipt = previous.phase === 'published' ? previous : this.commit(previous, { ...previous, phase: 'published' })
      return { receipt, destination }
    }
    if (previous?.phase === 'published') throw conflict()
    const { entries, idMap, payload } = await assembleLegacyProject(pinned, projectId, frozen)
    const fs = await statfs(dirname(destination))
    const required = 2 * entries.reduce((total, entry) => total + entry.sizeBytes, 0) + 16 * 1024 ** 2
    if (fs.bavail * fs.bsize < required) throw new Error('Insufficient space for migration and cold verification.')
    const manifest: ProjectFileManifest = { version: 2, format: 'hoodmagic-creative', projectSchema: 1,
      fileId: previous?.fileId ?? randomUUID(), projectId: payload.project.sourceId, generation: 1,
      createdAt: new Date().toISOString(), packageId: randomUUID(),
      files: entries.map(({ path, sizeBytes, sha256 }) => ({ path, sizeBytes, sha256 })) }
    let prepared: Receipt | undefined
    await writeProjectContainer({ destination, format: 'zip', createOnly: true, forceZip64: true,
      ...(publication ? { onProgress: publication.progress } : {}),
      protectedDataDirectory: pinned.profile, ...(signal ? { signal } : {}),
      entries: [...entries, jsonEntry('manifest.json', manifest)],
      beforePublish: async part => {
        publication?.progress({ phase: 'verifying', entries: entries.length, bytes: originalBytes })
        const staged = await stageProjectContainer(part, join(this.root, 'verify'))
        try {
          const checked = await verifyProject(staged)
          if (checked.manifest.fileId !== manifest.fileId || checked.manifest.projectId !== manifest.projectId ||
              checked.boards.size !== payload.tasks.length) throw conflict()
        } finally { await staged.dispose() }
        const hash = await digest(part)
        if (!hash || (await captureLegacySource(source, projectId)).sourceRevision !== sourceRevision) throw conflict()
        await publication?.check()
        signal?.throwIfAborted()
        const info=await lstat(part,{bigint:true})
        if (!info.isFile() || info.nlink!==1n) throw conflict()
        const staging={ name:basename(part),dev:String(info.dev),ino:String(info.ino) }
        prepared = this.commit(previous, { ...(publication ? { destination } : {}), sourceIdentity, sourceRevision, originalBytes, pending, idMap,
          fileId: manifest.fileId, projectId: manifest.projectId, digest: hash, targetFormat: 2, phase: 'prepared', staging })
      },
    })
    if (!prepared || await digest(destination) !== prepared.digest) throw conflict()
    await finishPreparedLink(destination,prepared)
    const receipt = this.commit(prepared, { ...prepared, phase: 'published' })
    return { receipt, destination }
  }
}
