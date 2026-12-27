import { createHash, randomUUID } from 'node:crypto'
import { focusProjectWindow, presentProject, projectWindowReady } from './ProjectWindowHandoff'
import { lstat, readdir, utimes, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { App, Dialog } from 'electron'
import { atomicPublishFileIfAbsent, atomicWriteJson } from '../persistence/atomicJson'
import { isWithinDirectory } from '../creative/CreativeDirectoryGrants'
import { projectPaths } from './ProjectScope'

type Instance = Readonly<{
  file: string; operationId: string; createTitle?: string; projectId?: string
}>
export type ProjectDomain = ReturnType<typeof projectPaths> & { key: string; instance: Instance }
const keyFor = (file: string) => {
  const path = process.platform === 'win32' ? file.toLowerCase() : file
  const digest = createHash('sha256').update(path).digest('hex')
  return `${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`
}
async function canonicalFile(host: string, file: string) {
  const normalized = join(await realpath(dirname(file)), basename(file))
  if (extname(normalized).toLowerCase() !== '.hoodcreative' || isWithinDirectory(host, normalized)) throw new Error('Choose a .hoodcreative file outside application storage.')
  return normalized
}
async function readInstance(descriptor: string): Promise<Instance> {
  const stat = await lstat(descriptor)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384) throw new Error('Invalid local project registration.')
  const instance = JSON.parse(await readFile(descriptor, 'utf8')) as Instance
  if (typeof instance.file !== 'string' || typeof instance.operationId !== 'string') throw new Error('Invalid local project registration.')
  return instance
}
async function ordinaryDirectory(directory: string) {
  await mkdir(directory, { recursive: true })
  const stat = await lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(directory) !== await realpath(directory)) throw new Error('Unsafe project storage location.')
}
/** Register only a path chosen in a native picker. The descriptor stays on this
 * machine, outside the portable file. Child processes never accept a file from a URL. */
export async function prepareProjectDomain(host: string, selected: string, createTitle?: string): Promise<ProjectDomain> {
  host = await realpath(host)
  const file = await canonicalFile(host, selected)
  const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; return undefined })
  if (createTitle !== undefined ? stat !== undefined : !stat?.isFile() || stat.isSymbolicLink()) throw new Error('Choose a new file for creation, or open an existing regular file.')
  const key = keyFor(file), paths = projectPaths(host, key)
  for (const directory of [paths.domains, paths.directory, paths.profile]) await ordinaryDirectory(directory)
  const next: Instance = { file, operationId: randomUUID(), ...(createTitle !== undefined ? { createTitle } : {}) }
  const outcome = await atomicPublishFileIfAbsent(paths.descriptor, Buffer.from(JSON.stringify(next)))
  const instance = outcome === 'published' ? next : await readInstance(paths.descriptor)
  if (keyFor(instance.file) !== key || (createTitle !== undefined && (instance.projectId || instance.createTitle !== createTitle))) throw new Error('A different local project owns this location.')
  return { ...paths, key, instance }
}
export async function currentProjectDomain(app: Pick<App, 'getPath' | 'commandLine'>) {
  const profile = await realpath(app.getPath('userData'))
  const key = app.commandLine.getSwitchValue('hoodmagic-project')
  if (!key) return { host: profile, domain: undefined }
  const host = dirname(dirname(dirname(profile))), paths = projectPaths(host, key)
  if (profile !== paths.profile) throw new Error('Project profile mismatch.')
  const instance = await readInstance(paths.descriptor)
  if (keyFor(await canonicalFile(host, instance.file)) !== key) throw new Error('Project location mismatch.')
  return { host, domain: { ...paths, key, instance } }
}
export async function publishDomain(domain: ProjectDomain, projectId: string) {
  await atomicWriteJson(domain.descriptor, { file: domain.instance.file, operationId: domain.instance.operationId, projectId })
}

/** One process and one Electron userData partition per domain. This also isolates
 * protocol handlers, cache, IPC, events, MCP and queues without swapping a
 * singleton under a still running task. The native instance lock focuses reopens. */
export async function launchProject(app: Pick<App, 'isPackaged' | 'getAppPath'>, dialog: Pick<Dialog,'showOpenDialog'|'showSaveDialog'>, host: string, title?: string) {
  const filters = [{ name: 'HoodMagic', extensions: ['hoodcreative'] }]
  const choice = title === undefined ? await dialog.showOpenDialog({ properties: ['openFile'], filters })
    : await dialog.showSaveDialog({ defaultPath: `${title.replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')}.hoodcreative`, filters })
  const path = 'filePaths' in choice ? choice.filePaths[0] : choice.filePath
  if (choice.canceled || !path) return { cancelled: true }
  return launchSelectedProject(app, host, path, title)
}

/** Main only: path came from a native picker or a newly published template instance. */
export async function launchSelectedProject(app: Pick<App, 'isPackaged' | 'getAppPath'>, host:string, path:string, title?:string) {
  const domain = await prepareProjectDomain(host, path, title)
  if (process.argv.includes(`--hoodmagic-project=${domain.key}`)) {
    focusProjectWindow()
  } else {
    await presentProject(domain.key, [...(app.isPackaged ? [] : [app.getAppPath()]),
      `--user-data-dir=${domain.profile}`, `--hoodmagic-project=${domain.key}`])
  }
  const now = new Date()
  await utimes(domain.descriptor, now, now).catch(() => undefined)
  return { launched: true }
}
export async function acknowledgeProjectLaunch(app: Pick<App, 'getPath' | 'commandLine' | 'quit'>) {
  if (!app.commandLine.hasSwitch('hoodmagic-project')) return
  const { domain } = await currentProjectDomain(app)
  if (!domain?.instance.projectId) throw new Error('Project checkpoint unavailable.')
  projectWindowReady(() => app.quit())
}
export async function chooseCopyDestination(dialog: Pick<Dialog, 'showSaveDialog'>, host: string) {
  const choice = await dialog.showSaveDialog({ filters: [{ name: 'HoodMagic', extensions: ['hoodcreative'] }] })
  if (choice.canceled || !choice.filePath) return undefined
  return canonicalFile(host, choice.filePath)
}

/** Only registered, successfully published local instances can be reopened by ID. */
async function recentInstance(host: string, key: string) {
  const paths = projectPaths(host, key)
  if (await realpath(paths.directory) !== paths.directory) throw Error('Invalid project location.')
  const instance = await readInstance(paths.descriptor)
  if (!instance.projectId || keyFor(instance.file) !== key) throw Error('Project not published.')
  return { ...instance, key, accessed: (await lstat(paths.descriptor)).mtimeMs }
}
export async function recentProjects(host: string) {
  const entries = await readdir(join(host, 'project-domains'), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const records = await Promise.all(entries.filter(e => e.isDirectory()).map(e => recentInstance(host, e.name).catch(() => undefined)))
  return records.filter(record => !!record).sort((a, b) => b.accessed - a.accessed).slice(0, 12)
    .map(({ key, file }) => ({ key, title: basename(file, extname(file)), location: dirname(file) }))
}
export async function reopenProject(app: Pick<App, 'isPackaged' | 'getAppPath'>, host: string, key: string) {
  const { file } = await recentInstance(host, key)
  if (keyFor(await canonicalFile(host, file)) !== key) throw Error('Project moved.')
  return launchSelectedProject(app, host, file)
}
