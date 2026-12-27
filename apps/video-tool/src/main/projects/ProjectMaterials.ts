import type { MaterialRequest } from '../../shared/creative/projectMaterial'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Dialog } from 'electron'
import type { LibraryImportBatch } from '../../shared/workbench/libraryContracts'
import { atomicPublishFileIfAbsent } from '../persistence/atomicJson'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { ProjectDomain } from './ProjectDomain'
import { digest, invalid, personalCatalog, registeredFile, validate, type Page } from './ProjectMaterialCatalog'
import { askMaterials, serveMaterials } from './ProjectMaterialPipe'
import { projectPaths } from './ProjectScope'

type Options = {
  host: string
  domain?: ProjectDomain | undefined
  projectId?: string | undefined
  library: WorkbenchLibraryService
  dialog: Pick<Dialog, 'showMessageBox'>
}
type Result = Page | { batch: LibraryImportBatch } | { cancelled: true }
type Copy = Extract<MaterialRequest, { action: 'copy' }>

// Keep provenance and replay state in this installation, outside exported
// project data. The only media owner created here is the existing local batch.
async function copy(d: Options, key: string, projectId: string, request: Copy, signal: AbortSignal): Promise<Result> {
  const { library, host } = d
  const dir = join(library.dependencies.dataDirectory, 'project-material-receipts')
  await mkdir(dir, { recursive: true })
  if (await realpath(dir) !== dir) throw invalid()
  const operation = digest(JSON.stringify([key, projectId, request.operationId]))
  const file = join(dir, `${operation}.json`)
  const selection = digest(request.token)
  const id = `personal-copy:${operation}`
  const previous = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  await library.initialize()
  if (previous) {
    if (!previous.isFile() || previous.isSymbolicLink() || previous.size > 4096) throw invalid()
    const receipt = JSON.parse(await readFile(file, 'utf8'))
    if (receipt.selection !== selection || receipt.id !== id) throw invalid()
    if (receipt.cancelled) return { cancelled: true }
    // A missing batch after admission was attempted is unknown, never resend.
    return { batch: await library.batches.get(id) }
  }
  const { meta, bytes } = await askMaterials(host, { key, projectId, request }, signal)
  signal.throwIfAborted()
  await registeredFile(host, key, projectId)
  if (!meta.cancelled && (meta.action !== 'copy' || !meta.name || !meta.approvedAt || !meta.source)) throw invalid()
  const receipt = { id, selection, ...meta, ...(meta.cancelled ? {} : { sha256: digest(bytes) }) }
  if (await atomicPublishFileIfAbsent(file, Buffer.from(JSON.stringify(receipt))) !== 'published') throw invalid()
  if (meta.cancelled) return { cancelled: true }
  signal.throwIfAborted()
  let batch = await library.importGranted({ operationId: id, target: { scope: { kind: 'local' }, folderId: null } },
    [{ kind: 'bytes', bytes: new Uint8Array(bytes).buffer, name: meta.name }])
  if (!batch) throw invalid()
  // Report success only for the exact finished item. Longer imports stay in
  // the regular library queue (with its own cancel, retry and recovery UI).
  for (let i = 0; i < 80 && batch.state === 'running' && !signal.aborted; i++) {
    await delay(100)
    batch = await library.batches.get(id)
  }
  return { batch }
}

export async function createProjectMaterials(d: Options) {
  const { host, library, projectId, domain } = d
  const lifetime = new AbortController()
  const { signal } = lifetime
  const profile = domain ? projectPaths(host, domain.key).profile : host
  if (Boolean(domain) !== Boolean(projectId) || library.dependencies.dataDirectory !== join(profile, domain ? 'video-tool' : 'creative-home')) throw invalid()
  // Personal material sharing is optional. A denied pipe or unavailable session
  // directory must not prevent the host from opening projects.
  const stop = domain ? undefined : await serveMaterials(host, personalCatalog(host, library, d.dialog, signal)).catch(() => undefined)
  let active: { request: Copy; job: Promise<Result> } | undefined
  async function execute(input: unknown): Promise<Result> {
    validate(input)
    if (signal.aborted || !domain || !projectId) throw invalid()
    const key = domain.key
    await registeredFile(host, key, projectId)
    if (input.action === 'list') {
      const { meta, bytes } = await askMaterials(host, { key, projectId, request: input }, signal)
      if (meta.action !== 'list' || bytes.length > 256 * 1024) throw invalid()
      signal.throwIfAborted()
      return JSON.parse(bytes.toString('utf8')) as Page
    }
    if (active) {
      if (active.request.operationId !== input.operationId || active.request.token !== input.token) throw invalid()
      return active.job
    }
    const job = copy(d, key, projectId, input, signal).finally(() => { active = undefined })
    active = { request: input, job }
    return job
  }
  return {
    async execute(request: unknown) {
      try { return await execute(request) } catch { throw invalid() }
    },
    async dispose() {
      lifetime.abort()
      await stop?.()
      await active?.job.catch(() => undefined)
    },
  }
}
