import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { pathInside } from './ProjectContainerPaths'

/** Main-only ownership journal. An operation never scans unrelated export folders. */
export type ProjectExportStage = Readonly<{ version: 1; operationId: string; directory: string; token: string }>
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const tokenPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u
const markerBytes = (stage: ProjectExportStage) => JSON.stringify({ version: 1, operationId: stage.operationId, token: stage.token })
const prefix = (id: string) => `.hoodmagic-project-${createHash('sha256').update(libraryIdentity(id)).digest('hex').slice(0, 20)}-`

export async function allocateProjectExportStage(operationId: string, destination: string, dataDirectory: string): Promise<ProjectExportStage> {
  libraryIdentity(operationId)
  if (!isAbsolute(destination)) throw new WorkbenchInputError('invalid_project_destination', 'Choose an absolute project export destination.')
  const parent = await realpath(dirname(destination)), protectedRoot = await realpath(dataDirectory).catch((error) => { if (absent(error)) return resolve(dataDirectory); throw error })
  if (pathInside(protectedRoot, parent)) throw new WorkbenchInputError('unsafe_export_target', 'Export outside application data.')
  const token = randomUUID()
  return { version: 1, operationId, directory: join(parent, `${prefix(operationId)}${token}.stage`), token }
}

export function parseProjectExportStage(value: unknown, operationId: string, destination: string): ProjectExportStage {
  if (!libraryRecord(value) || value.version !== 1 || value.operationId !== operationId || typeof value.directory !== 'string' || typeof value.token !== 'string' || !tokenPattern.test(value.token) || !isAbsolute(value.directory) || basename(value.directory) !== `${prefix(operationId)}${value.token}.stage` || dirname(value.directory) !== dirname(destination)) throw new WorkbenchInputError('project_export_stage_invalid', 'The export staging ownership record is invalid. No files were removed.')
  return { version: 1, operationId, directory: value.directory, token: value.token }
}

/** The caller first persists the descriptor, then creates this exclusive directory. */
export async function beginProjectExportStage(stage: ProjectExportStage): Promise<void> {
  await mkdir(stage.directory, { mode: 0o700 })
  try {
    const marker = await open(join(stage.directory, '.owner.json'), 'wx', 0o600)
    try { await marker.writeFile(markerBytes(stage), 'utf8'); await marker.sync() } finally { await marker.close() }
  } catch (error) {
    // This invocation created the directory exclusively. No preceding user's data is owned.
    await rm(stage.directory, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

export async function projectExportStageExists(stage: ProjectExportStage): Promise<boolean> {
  let info
  try { info = await lstat(stage.directory) } catch (error) { if (absent(error)) return false; throw error }
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(stage.directory) !== join(await realpath(dirname(stage.directory)), basename(stage.directory))) throw new WorkbenchInputError('project_export_stage_invalid', 'The export staging directory changed and was not followed or removed.')
  const markerPath = join(stage.directory, '.owner.json'), marker = await lstat(markerPath)
  if (!marker.isFile() || marker.isSymbolicLink() || marker.size > 4096 || await readFile(markerPath, 'utf8') !== markerBytes(stage)) throw new WorkbenchInputError('project_export_stage_invalid', 'The staging ownership marker changed. No unverified files were removed.')
  return true
}

export const projectExportStagePayload = (stage: ProjectExportStage, format: 'zip' | 'folder'): string => join(stage.directory, format === 'zip' ? 'project.hoodproject' : 'project')

export async function publishProjectExportStage(stage: ProjectExportStage, format: 'zip' | 'folder', destination: string): Promise<void> {
  if (!await projectExportStageExists(stage)) throw new WorkbenchInputError('project_export_stage_missing', 'The accepted export staging is unavailable.')
  const payload = projectExportStagePayload(stage, format), info = await lstat(payload)
  if (info.isSymbolicLink() || (format === 'zip' ? !info.isFile() : !info.isDirectory())) throw new WorkbenchInputError('project_export_stage_invalid', 'The verified export payload changed.')
  await rename(payload, destination)
}

export async function discardProjectExportStage(stage: ProjectExportStage): Promise<void> {
  if (await projectExportStageExists(stage)) await rm(stage.directory, { recursive: true, force: true })
}
