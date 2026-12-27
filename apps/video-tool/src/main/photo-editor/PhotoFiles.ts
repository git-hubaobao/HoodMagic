import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { constants, copyFile, lstat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { PhotoInfo, PhotoVersion } from '../../shared/photo-editor'
import type { CreativeMutation } from '../../shared/creative/contracts'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import type { StagedProjectContainer } from '../workbench/projects/ProjectContainerReader'
import type { ProjectWriteEntry } from '../workbench/projects/ProjectContainerWriter'

export type Revision = PhotoVersion & PhotoInfo & { source: string; png: string }
export type PhotoRecord = { id: string; title: string; versions: Revision[] }
export const photoKey = (id: string) => 'photocraft-' + id
export const photoDir = (data: string) => join(data, 'photocraft')
export const photoIndex = 'plugins/photocraft.json'
const prefix = 'plugins/photocraft/'
export const assetPattern = /^plugins\/photocraft\/[0-9a-f]{64}\.(pcraft|png)$/u
export class PhotoEditorRejection extends Error {
  constructor(readonly code:string,message:string) { super(message) }
}
export const invalidPhoto = () => new PhotoEditorRejection('photocraft_invalid','图片编辑器文档不可用或校验失败。 / Invalid image document.')
export const checkId = (id: string) => {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(id)) throw invalidPhoto()
  return id
}
export function checkTitle(title: string) {
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || /\p{Cc}/u.test(title)) throw invalidPhoto()
  return title.trim()
}
export function validateInfo(info: PhotoInfo) {
  if (![info.width, info.height].every(n => Number.isSafeInteger(n) && n >= 1 && n <= 16384) || info.width * info.height > 40_000_000 ||
    !Array.isArray(info.layers) || info.layers.length > 2048 || new Set(info.layers.map(l => l.id)).size !== info.layers.length) throw invalidPhoto()
  for (const l of info.layers) {
    if ((l.bounds !== undefined && (!Array.isArray(l.bounds) || l.bounds.length !== 4 || !l.bounds.every(Number.isFinite))) ||
      (l.color !== undefined && (l.kind !== 'Type' || typeof l.color !== 'string' || !/^#[0-9a-f]{6}$/iu.test(l.color))) ||
      (l.fontFamily!==undefined && (typeof l.fontFamily!=='string'||!l.fontFamily.length||l.fontFamily.length>128||/\p{Cc}/u.test(l.fontFamily))) ||
      (l.size !== undefined && (!Number.isFinite(l.size) || l.size <= 0)) || !Number.isSafeInteger(l.id) || l.id < 0 || typeof l.name !== 'string' || l.name.length > 1024 || typeof l.kind !== 'string' || l.kind.length > 100 ||
      typeof l.visible !== 'boolean' || !Number.isFinite(l.opacity) || l.opacity < 0 || l.opacity > 1 || (l.text !== undefined && (typeof l.text !== 'string' || l.text.length > 20000)) || Object.keys(l).some(k => !['name','kind','id','opacity','visible','text','size','bounds','fontFamily','color'].includes(k))) throw invalidPhoto()
  }
}
export function photoAssets(records: PhotoRecord[]) {
  const assets = new Set<string>()
  for (const doc of records) for (const v of doc.versions) {
    assets.add(v.source + '.pcraft')
    assets.add(v.png + '.png')
  }
  return assets
}
export function validatePhotos(value: unknown, staged: StagedProjectContainer): PhotoRecord[] {
  const records = (value === undefined ? [] : value) as PhotoRecord[]
  if (!Array.isArray(records) || records.length > 1000 || new Set(records.map(d => d.id)).size !== records.length) throw invalidPhoto()
  for (const d of records) {
    checkId(d.id)
    if (checkTitle(d.title) !== d.title || Object.keys(d).length !== 3 || !Array.isArray(d.versions) || !d.versions.length) throw invalidPhoto()
    for (const [i,v] of d.versions.entries()) {
      if (v.revision !== i + 1 || typeof v.action !== 'string' || !/^[a-zA-Z]{1,24}$/u.test(v.action) || typeof v.updatedAt !== 'string' ||
        !Number.isFinite(Date.parse(v.updatedAt)) || Object.keys(v).length !== 8 || ![v.source,v.png].every(h => typeof h === 'string' && /^[a-f0-9]{64}$/u.test(h))) throw invalidPhoto()
      validateInfo(v)
    }
  }
  const assets = photoAssets(records)
  if ([...staged.files.keys()].filter(path => assetPattern.test(path)).length !== assets.size) throw invalidPhoto()
  for (const name of assets) {
    const file = staged.files.get(prefix + name)
    if (!file || file.sha256 !== name.slice(0,64) || !file.sizeBytes || file.sizeBytes > 512 * 1024 ** 2) throw invalidPhoto()
  }
  return records
}
export async function digestPhoto(path: string) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || !stat.size || stat.size > 512 * 1024 ** 2) throw invalidPhoto()
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return { sha256: hash.digest('hex'), sizeBytes: stat.size }
}
export async function retainPhoto(directory: string, path: string, suffix: '.png' | '.pcraft', expected?: string) {
  const hash = expected ?? (await digestPhoto(path)).sha256
  const dest = join(directory, hash + suffix)
  await mkdir(directory,{recursive:true})
  await copyFile(path, dest, constants.COPYFILE_EXCL).catch(error => { if (error.code !== 'EEXIST') throw error })
  if ((await digestPhoto(dest)).sha256 !== hash) throw invalidPhoto()
  return hash
}
export async function photoRecords(projects: CreativeProjectService, projectId?: string) {
  return (await projects.list('settings',projectId)).filter(row => row.projectId === projectId && row.id.startsWith(photoKey('')))
    .map(row => row.value as PhotoRecord)
}
export async function capturePhotos(directory: string, records: PhotoRecord[], entries: ProjectWriteEntry[]) {
  for (const name of photoAssets(records)) {
    const filePath = join(photoDir(directory), name)
    const facts = await digestPhoto(filePath)
    if (facts.sha256 !== name.slice(0,64)) throw invalidPhoto()
    entries.push({path:prefix + name, ...facts, source:{kind:'file',filePath}})
  }
}
export async function restorePhotos(directory: string, records: PhotoRecord[], staged: StagedProjectContainer, projectId: string): Promise<CreativeMutation[]> {
  for (const name of photoAssets(records)) {
    const file = staged.files.get(prefix + name)!
    await retainPhoto(photoDir(directory),file.filePath,name.endsWith('.png') ? '.png' : '.pcraft',file.sha256)
  }
  return records.map(value => ({kind:'settings',id:photoKey(value.id),projectId,expectedRevision:0,value}))
}
