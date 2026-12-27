import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, realpath, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import type { CreativeArchiveReceipt } from '../../../shared/creative/archive'
import type { CreativeMutation } from '../../../shared/creative/contracts'
import type { CreativeProjectService } from '../../creative/CreativeProjectService'
import { creativeFingerprint } from '../../creative/CreativeStore'
import { pathInside, PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import { stageProjectContainer, type StagedProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { jsonEntry, verifyProject, type ProjectFileManifest, type VerifiedProject } from './ProjectFileModel'

export type SaveProjectFile = { operationId: string; projectId: string; destination: string }
export type OpenProjectFile = { operationId: string; source: string }
type Checkpoint = Pick<ProjectFileManifest, 'projectId' | 'fileId' | 'generation'> & { digest: string; pathHash: string }
const checkpointKey = 'project-file-checkpoint-v2'
const preparedKey = 'project-file-publish-v2'
type Publication = {
  request: { action: string; operationId: string; projectId: string; pathHash: string }
  checkpoint: Checkpoint; previousRevision: number; receipt: CreativeArchiveReceipt
}
const conflict = () => new Error('Project file changed or is in use. Save a copy instead of overwriting it.')
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const pathHash = (path: string) => creativeFingerprint(process.platform === 'win32' ? path.toLowerCase() : path)
async function digest(path: string) {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size > PROJECT_CONTAINER_LIMITS.archiveBytes) throw conflict()
  const hash = createHash('sha256')
  let size = 0
  for await (const bytes of createReadStream(path)) {
    size += bytes.length
    if (size > info.size) throw conflict()
    hash.update(bytes)
  }
  if (size !== info.size) throw conflict()
  return hash.digest('hex')
}

/** One instance per unpublished/private Main domain. No absolute path or grant is portable. */
export class ProjectFileStore {
  constructor(private readonly projects: CreativeProjectService, private readonly directory: string) {}

  private async path(input: string) {
    if (!isAbsolute(input) || extname(input).toLowerCase() !== '.hoodcreative' || /[:\u0000-\u001f]/u.test(basename(input))) throw new Error('Choose a .hoodcreative file.')
    const canonical = join(await realpath(dirname(input)), basename(input))
    if (pathInside(await realpath(this.directory), canonical)) throw new Error('Save outside the private working directory.')
    return canonical
  }

  async verifyLocal(projectId: string, source: string): Promise<void> {
    const path = await this.path(source)
    const state = await this.projects.get<Checkpoint>('settings', checkpointKey)
    if (state && (state.value.projectId !== projectId || state.value.pathHash !== pathHash(path))) throw conflict()
    await this.projects.requireProject(projectId)
    const hash = await digest(path)
    if (state?.value.digest === hash) return
    // The file may have been atomically published just before process exit.
    // Only finish a previously verified publication, never adopt arbitrary bytes.
    const pending = (await this.projects.get<Publication>('settings', preparedKey))?.value
    if (!pending || pending.request.action !== 'save-v2' || pending.previousRevision !== (state?.revision ?? 0) ||
        pending.checkpoint.projectId !== projectId || pending.checkpoint.pathHash !== pathHash(path) || pending.checkpoint.digest !== hash) throw conflict()
    await this.finish(pending)
  }

  private async finish({ request, checkpoint, previousRevision, receipt }: Publication) {
    await this.projects.commit(request.operationId, request, request.action === 'copy-v2' ? [] : [
      { kind: 'settings', id: checkpointKey, expectedRevision: previousRevision, value: checkpoint },
    ], receipt)
    return receipt
  }

  private async verified<T>(file: string, use: (project: VerifiedProject, staged: StagedProjectContainer) => Promise<T>) {
    const staged = await stageProjectContainer(file, join(this.directory, 'creative', 'file-staging'))
    try { return await use(await verifyProject(staged), staged) } finally { await staged.dispose() }
  }

  async save(input: SaveProjectFile, copy: boolean, capture: () => Promise<{ entries: ProjectWriteEntry[]; projectId: string; check(): Promise<void> }>): Promise<CreativeArchiveReceipt> {
    const destination = await this.path(input.destination)
    const request = { operationId: input.operationId, projectId: input.projectId, pathHash: pathHash(destination), action: copy ? 'copy-v2' : 'save-v2' }
    const prior = await this.projects.replay(input.operationId, request)
    if (prior) return prior.result as CreativeArchiveReceipt
    const key = copy ? `${preparedKey}-copy-${creativeFingerprint(input.operationId)}` : preparedKey
    const prepared = await this.projects.get<Publication>('settings', key)
    if (prepared?.value.request.operationId === input.operationId) {
      if (creativeFingerprint(prepared.value.request) !== creativeFingerprint(request)) throw conflict()
      const hash = await digest(destination).catch(error => { if (!absent(error)) throw error; return undefined })
      if (hash === prepared.value.checkpoint.digest) return this.finish(prepared.value)
    }
    const state = await this.projects.get<Checkpoint>('settings', checkpointKey)
    const last = copy ? undefined : state?.value
    if (last && (last.projectId !== input.projectId || last.pathHash !== pathHash(destination))) throw conflict()
    // Serialize cooperating writers, including other Main processes. Stale locks fail closed.
    const lockPath = `${destination}.lock`
    const lock = await open(lockPath, 'wx', 0o600).catch(error => { if (error.code === 'EEXIST') throw conflict(); throw error })
    try {
      const checkDestination = async () => {
        const current = await digest(destination).catch(error => { if (!absent(error)) throw error; return undefined })
        if (current !== last?.digest) throw conflict()
      }
      await checkDestination()
      const { projectId, entries, check } = await capture()
      const manifest: ProjectFileManifest = { format: 'hoodmagic-creative', version: 2, projectSchema: 1, projectId,
        fileId: last?.fileId ?? randomUUID(), generation: (last?.generation ?? 0) + 1,
        packageId: randomUUID(), createdAt: new Date().toISOString(), files: entries.map(({ path, sha256, sizeBytes }) => ({ path, sha256, sizeBytes })) }
      entries.push(jsonEntry('manifest.json', manifest))
      let publication: Publication | undefined
      await writeProjectContainer({ destination, entries, format: 'zip', forceZip64: true, protectedDataDirectory: this.directory, createOnly: !last,
        beforePublish: async part => {
          const taskCount = await this.verified(part, async verified => {
            if (creativeFingerprint(verified.manifest) !== creativeFingerprint(manifest)) throw conflict()
            return verified.payload.tasks.length
          })
          const originalCount = entries.filter(e => e.source.kind === 'file').length
          publication = { request, previousRevision: state?.revision ?? 0,
            receipt: { operationId: input.operationId, projectId, fileCount: entries.length, taskCount, originalCount },
            checkpoint: { projectId, fileId: manifest.fileId, generation: manifest.generation, digest: await digest(part), pathHash: request.pathHash } }
          await this.projects.commit(`publish-${manifest.packageId}:prepare`, publication,
            [{ kind: 'settings', id: key, expectedRevision: prepared?.revision ?? 0, value: publication }], { prepared: true })
          await checkDestination(); await check()
        } })
      if (!publication) throw conflict()
      return await this.finish(publication)
    } finally { await lock.close(); await unlink(lockPath) }
  }

  async open(input: OpenProjectFile, restore: (project: VerifiedProject, staged: StagedProjectContainer, resume: boolean) => Promise<CreativeMutation[]>): Promise<CreativeArchiveReceipt> {
    const source = await this.path(input.source), hash = await digest(source)
    const request = { ...input, action: 'open-v2', hash }
    const prior = await this.projects.replay(input.operationId, request)
    if (prior) return prior.result as CreativeArchiveReceipt
    if ((await this.projects.list('project')).length || await this.projects.get('settings', checkpointKey)) throw new Error('Open requires a fresh private profile.')
    return this.verified(source, async (project, staged) => {
      const { projectId, generation, fileId } = project.manifest
      // An interrupted launch can only resume the same operation on identical bytes.
      // The host does not publish this domain until the final transaction succeeds.
      const preparedId = 'project-file-open-prepared-v2'
      const prepared = await this.projects.get('settings', preparedId)
      const identity = { hash, operationId: input.operationId, pathHash: pathHash(source), projectId }
      if (prepared && creativeFingerprint(prepared.value) !== creativeFingerprint(identity)) throw conflict()
      if (!prepared) await this.projects.commit(`file-open-${project.manifest.packageId}:prepare`, identity,
        [{ kind: 'settings', id: preparedId, expectedRevision: 0, value: identity }], { prepared: true })
      const records = await restore(project, staged, !!prepared)
      if (await digest(source) !== hash) throw conflict()
      const receipt: CreativeArchiveReceipt = { operationId: input.operationId, projectId, imported: true, fileCount: staged.files.size,
        taskCount: project.payload.tasks.length, originalCount: [...staged.files.keys()].filter(path => /(?:^|\/)blobs\//u.test(path)).length }
      // Publish the root, all conversation/task associations and the recovery receipt in one SQLite transaction.
      records.push({ kind: 'settings', id: checkpointKey, expectedRevision: 0, value: { projectId, generation, fileId, digest: hash, pathHash: pathHash(source) } })
      await this.projects.commit(input.operationId, request, records, receipt, { projectId, type: 'project_imported', data: receipt })
      return receipt
    })
  }
}
