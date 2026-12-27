import { randomUUID } from 'node:crypto'
import { constants, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import sharp from 'sharp'
import type { Dialog } from 'electron'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import type { PhotoFileImport, PhotoImport, PhotoApi, PhotoDocument, PhotoChange, PhotoCreate, PhotoFormat, PhotoTarget, PhotoWrite } from '../../shared/photo-editor'
import type { CreativeMutation } from '../../shared/creative/contracts'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { homeToolProject } from '../creative/HomeToolAgent'
import { exportWorkbenchOriginal } from '../workbench/library/WorkbenchOriginalExport'
import { systemPhotoFonts } from './PhotoFonts'
import type { PhotoEditorEngine } from './PhotoEditorEngine'
import { PhotoEditorRejection, checkId, checkTitle, digestPhoto, invalidPhoto, photoDir, photoKey, photoRecords, retainPhoto, validateInfo, type PhotoRecord, type Revision } from './PhotoFiles'

export type PhotoPublication = {
  id: string; revision: number; width: number; height: number
  entryId: string; entryRevision: number; placementId: string; placementRevision: number
  contentId: string; sha256: string; previewUrl: string
}
type Dependencies = {
  defaultSize?: () => Promise<{ width: number; height: number }>
  library?: WorkbenchLibraryService
  projects: CreativeProjectService; projectId?: string; data: string
  engine: Pick<PhotoEditorEngine,'create'|'placeFile'|'importFile'|'edit'|'inspect'|'exportFile'>
  dialog: Pick<Dialog,'showOpenDialog'|'showSaveDialog'>
  publish(path: string, doc: PhotoDocument, operationId: string, expectedId?: string): Promise<void | PhotoPublication>
}
type Authorize = () => Promise<void>
const stale = () => new PhotoEditorRejection('photocraft_stale','作品已更新，请刷新后重试。 / Refresh the changed document.')
const held = () => new PhotoEditorRejection('photocraft_busy','桌面副本正在编辑，请先收回或解除占用。 / Finish desktop editing first.')
const leaseKey = (id: string) => 'photo-desktop-' + checkId(id)
function placeMode(input: PhotoFileImport) {
  if (input.mode !== undefined && input.mode !== 'place' && input.mode !== 'replace') throw invalidPhoto()
  return input.mode === 'place'
}
const operationKey = (id: string) => {
  if (typeof id !== 'string' || !id.trim() || id.length > 500) throw invalidPhoto()
  return 'photo-' + creativeFingerprint(id)
}

/** One instance per Main profile. The database transaction publishes a revision
 * only after the layered original and its rendered PNG are both immutable. */
export class PhotoEditorService implements PhotoApi {
  async fonts() { return systemPhotoFonts() }
  private readonly directory: string
  private readonly busy = new Set<string>()
  constructor(private readonly d: Dependencies) { this.directory = photoDir(d.data) }
  assertProject(projectId: string) {
    // Home conversations share the local photo store. Object access is still
    // checked against the conversation's grants by the native tool boundary.
    if (!this.d.projectId && (/^home-tool-photocraft-[a-f0-9]{64}$/.test(projectId) ||
      /^creative-project-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(projectId))) return
    if (!projectId || projectId !== this.d.projectId) throw new PhotoEditorRejection('photocraft_project','图片编辑器需要当前独立工程。 / Open the matching project file.')
  }
  private async lock<T>(key: string, task: () => Promise<T>) {
    if (this.busy.has(key)) throw new PhotoEditorRejection('photocraft_busy','图片编辑器正在处理，请稍后重试。 / Document busy.')
    this.busy.add(key)
    try { return await task() } finally { this.busy.delete(key) }
  }
  private async temporary<T>(task: (dir: string) => Promise<T>) {
    await mkdir(this.directory,{recursive:true})
    const dir = await mkdtemp(join(this.directory,'job-'))
    try { return await task(dir) } finally { await rm(dir,{recursive:true,force:true}).catch(() => undefined) }
  }
  private async row(id: string, trashed = false) {
    const row = await this.d.projects.get<PhotoRecord>('settings',photoKey(checkId(id)))
    if (!row || row.projectId !== this.d.projectId || row.value.id !== id || (row.value.versions.at(-1)?.action === 'trash') !== trashed) throw invalidPhoto()
    return row
  }
  private async current(input: PhotoTarget) {
    const row = await this.row(input.id)
    if (row.value.versions.length !== input.expectedRevision) throw stale()
    return row.value.versions.at(-1)!
  }
  private async original(v: Revision, format: 'pcraft'|'png' = 'pcraft') {
    const hash = format === 'pcraft' ? v.source : v.png
    const path = join(this.directory, hash + '.' + format)
    if ((await digestPhoto(path)).sha256 !== hash) throw invalidPhoto()
    return path
  }
  private async document(doc: PhotoRecord, version = doc.versions.at(-1)!): Promise<PhotoDocument> {
    const {revision,width,height,layers} = version
    const thumbnail = await sharp(join(this.directory,version.png + '.png'),{limitInputPixels:40_000_000})
      .resize({width:320,height:240,fit:'inside',withoutEnlargement:true}).webp().toBuffer().catch(() => undefined)
    // Only translate the former automatic names. Custom document titles stay intact on disk.
    const title = doc.title.replace(/^新建 PhotoCraft 图像(?= \d+$|$)/u,'新建图片').replace(/^New PhotoCraft image(?= \d+$|$)/u,'New image')
    return { id:doc.id,title,revision,width,height,layers,...(thumbnail ? {preview:'data:image/webp;base64,' + thumbnail.toString('base64')} : {}) }
  }
  async list() {
    const result: PhotoDocument[] = []
    for (const doc of await photoRecords(this.d.projects,this.d.projectId)) {
      if (doc.versions.at(-1)?.action !== 'trash') result.push(await this.document(doc))
    }
    return result
  }
  async catalog({trashed}: {trashed:boolean}) {
    if (typeof trashed !== 'boolean') throw invalidPhoto()
    if (this.d.projectId) await this.d.projects.requireProject(this.d.projectId)
    const items = []
    for (const doc of await photoRecords(this.d.projects,this.d.projectId)) {
      const latest = doc.versions.at(-1)!
      if ((latest.action === 'trash') !== trashed) continue
      const {layers,...summary} = await this.document(doc)
      items.push({...summary,layerCount:layers.length,updatedAt:latest.updatedAt})
    }
    return items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
  }
  // Append a metadata-only revision so the original layers, board references and
  // recycle state survive Save a Copy without changing the project file format.
  async trash(input: PhotoWrite & {restore:boolean}) {
    if (typeof input.restore !== 'boolean') throw invalidPhoto()
    const {projects,projectId} = this.d
    const op = operationKey(input.operationId), request = {action:'trash',input}
    await this.lock(checkId(input.id),async()=>{
      if (projectId) await projects.requireProject(projectId)
      if (await projects.replay(op,request)) return
      const row = await this.row(input.id,input.restore)
      if (row.value.versions.length !== input.expectedRevision) throw stale()
      if (await this.checkout(input.id)) throw held()
      const revision = input.expectedRevision + 1
      const version = {...row.value.versions.at(-1)!,revision,action:input.restore?'untrash':'trash',updatedAt:new Date().toISOString()}
      const value = {...row.value,versions:[...row.value.versions,version]}
      await projects.commit(op,request,[{kind:'settings',id:row.id,projectId,expectedRevision:row.revision,value}],{revision})
    })
  }
  async get(id: string) { return this.document((await this.row(id)).value) }
  async versions(id: string) {
    return (await this.row(id)).value.versions.map(({revision,action,updatedAt}) => ({revision,action,updatedAt})).reverse()
  }
  async preview(input: PhotoTarget) {
    const path = await this.original(await this.current(input),'png')
    const bytes = await sharp(path,{limitInputPixels:40_000_000}).resize({width:2560,height:2560,fit:'inside',withoutEnlargement:true}).png().toBuffer()
    return 'data:image/png;base64,' + bytes.toString('base64')
  }
  private async lease(id: string) { return this.d.projects.get<{revision:number; token:string}>('settings',leaseKey(id)) }
  async checkout(id: string) { return (await this.lease(id))?.value.revision || null }
  // Recovery only for work checked out by an older HoodMagic version.
  async release(input: PhotoTarget) {
    await this.lock(checkId(input.id),async () => {
      const lease = await this.lease(input.id)
      if (!lease || lease.value.revision !== input.expectedRevision) throw stale()
      await this.d.projects.commit('photo-release-' + randomUUID(),input,[{kind:'settings',id:lease.id,expectedRevision:lease.revision,value:{revision:0,token:''}}],{})
    })
  }
  private async write(action: string, input: PhotoCreate | PhotoWrite, produce: (output: string, current?: Revision, token?: string) => Promise<boolean>, authorize?: Authorize) {
    const {projects,projectId,engine} = this.d
    const op = operationKey(input.operationId), request = {action,input}
    const id = 'id' in input ? checkId(input.id) : randomUUID()
    return this.lock('id' in input ? id : op, async () => {
      if (projectId) await projects.requireProject(projectId)
      await authorize?.()
      const replay = await projects.replay(op,request)
      if (replay) {
        const result = replay.result as {id:string;revision:number}
        const doc = (await this.row(result.id)).value
        return this.document(doc,doc.versions[result.revision-1]!)
      }
      const prior = 'id' in input ? await this.row(id) : undefined
      if ('id' in input && prior?.value.versions.length !== input.expectedRevision) throw stale()
      const title = 'title' in input ? checkTitle(input.title) : prior!.value.title
      const lease = await this.lease(id)
      if (action === 'collect') {
        if (!lease?.value.revision || lease.value.revision !== prior?.value.versions.length) throw stale()
      } else if (lease?.value.revision) throw held()
      const versions = prior?.value.versions ?? []
      return this.temporary(async dir => {
        const output = join(dir,'document.pcraft'), image = join(dir,'render.png')
        try {
          if (!await produce(output,versions.at(-1),lease?.value.token)) return null
        } catch (error) {
          if (error instanceof PhotoEditorRejection) throw error
          const safe = error instanceof Error && !/[A-Za-z]:[\/]|\\/u.test(error.message) ? error.message.slice(0,300) : '图片编辑器无法完成此操作。 / Image edit failed.'
          throw new PhotoEditorRejection('photocraft_engine',safe)
        }
        const info = await engine.inspect(output)
        validateInfo(info)
        await engine.exportFile(output,image)
        const meta = await sharp(image,{limitInputPixels:40_000_000}).metadata()
        if (meta.width !== info.width || meta.height !== info.height || meta.format !== 'png') throw invalidPhoto()
        const source = await retainPhoto(this.directory,output,'.pcraft'), png = await retainPhoto(this.directory,image,'.png')
        const revision = versions.length + 1
        const version = {width:info.width,height:info.height,layers:info.layers,source,png,revision,action,updatedAt:new Date().toISOString()}
        const value = {id,title,versions:[...versions,version]}
        const mutations: CreativeMutation[] = [{kind:'settings',id:photoKey(id),projectId,expectedRevision:prior?.revision ?? 0,value}]
        if (projectId && !prior) mutations.push({kind:'link',id:randomUUID(),projectId,expectedRevision:0,
          value:{objectKind:'photocraft',objectId:id,relation:'owned',access:'write',revision}})
        if (lease?.value.revision) mutations.push({kind:'settings',id:lease.id,expectedRevision:lease.revision,value:{revision:0,token:''}})
        await authorize?.()
        await projects.commit(op,request,mutations,{id,revision})
        return this.document(value)
      })
    })
  }
  async create(input: PhotoCreate, authorize?: Authorize) {
    return (await this.write('create',input,async out => {
      const defaults = input.width === undefined || input.height === undefined ? await this.d.defaultSize?.() : undefined
      await this.d.engine.create(out,input.width ?? defaults?.width ?? 1920,input.height ?? defaults?.height ?? 1080)
      return true
    },authorize))!
  }
  async rename(input: PhotoWrite & {title:string}) {
    const op = operationKey(input.operationId), request = {action:'rename',input}
    return this.lock(checkId(input.id), async () => {
      const row = await this.row(input.id), replay = await this.d.projects.replay(op,request)
      if (replay) return this.document(row.value,row.value.versions[(replay.result as {revision:number}).revision - 1]!)
      if (row.value.versions.length !== input.expectedRevision) throw stale()
      if (await this.checkout(input.id)) throw held()
      const revision = input.expectedRevision + 1
      const version = {...row.value.versions.at(-1)!,revision,action:'rename',updatedAt:new Date().toISOString()}
      const value = {...row.value,title:checkTitle(input.title),versions:[...row.value.versions,version]}
      await this.d.projects.commit(op,request,[{kind:'settings',id:row.id,projectId:this.d.projectId,expectedRevision:row.revision,value}],{revision})
      return this.document(value)
    })
  }
  async edit(input: PhotoChange, authorize?: Authorize) {
    return (await this.write(input.edit.type,input,async (out,v) => {
      const edit = input.edit
      if (edit.type === 'stroke' && (!Array.isArray(edit.points) || edit.points.length > 1024 || edit.points.some(([x,y])=>x>=v!.width || y>=v!.height))) throw invalidPhoto()
      if (edit.type === 'crop' && (edit.x+edit.width>v!.width || edit.y+edit.height>v!.height)) throw invalidPhoto()
      await this.d.engine.edit(await this.original(v!),out,edit)
      return true
    },authorize))!
  }
  async collect(input: PhotoWrite) {
    return (await this.write('collect',input,async (out,v,token) => {
      const path = join(this.directory,checkId(token!) + '.pcraft')
      const before = await digestPhoto(path)
      if (before.sha256 === v!.source) throw new Error('请在 图片编辑器保存副本后再收回。 / Save changes to the copy first.')
      await copyFile(path,out,constants.COPYFILE_EXCL)
      if ((await digestPhoto(out)).sha256 !== before.sha256 || (await digestPhoto(path)).sha256 !== before.sha256) throw stale()
      return true
    }))!
  }
  async restore(input: PhotoWrite & { revision:number }) {
    return (await this.write('restore',input,async out => {
      const version = (await this.row(input.id)).value.versions[input.revision-1]
      if (!Number.isSafeInteger(input.revision) || !version) throw invalidPhoto()
      await copyFile(await this.original(version),out,constants.COPYFILE_EXCL)
      return true
    }))!
  }
  async importLibrary(input: PhotoImport, authorize?: Authorize) {
    const {library,engine} = this.d
    const place = placeMode(input)
    const {entryId,placementId,expectedEntryRevision,expectedPlacementRevision} = input
    if (!library || ![entryId,placementId].every(id=>typeof id==='string' && id.length>0 && id.length<=300) ||
      !Number.isSafeInteger(expectedEntryRevision) || expectedEntryRevision < 1 || !Number.isSafeInteger(expectedPlacementRevision) || expectedPlacementRevision < 0) throw invalidPhoto()
    const verify = async () => {
      await authorize?.()
      await library.sources.requireSelection(entryId,placementId,expectedEntryRevision,expectedPlacementRevision).catch(()=>{throw stale()})
    }
    return withContentPublication(library.dependencies.dataDirectory,async () => {
      await library.initialize()
      return (await this.write(place?'place':'library',input,async (out,v) => {
        const {entry,placements} = await library.sources.requireEntry(entryId)
        if (entry.source.kind !== 'managed_file' || !placements.some(p => p.id===placementId && p.scope.kind==='local' && !p.deletedAt)) throw invalidPhoto()
        const {filePath,content} = await library.managed.resolve(entry.source.fileId)
        if (content.contentKind !== 'image' || !['image/png','image/jpeg','image/webp'].includes(content.mimeType) || content.sizeBytes>256*1024**2) throw invalidPhoto()
        if (place) await engine.placeFile(await this.original(v!),out,filePath,content.originalName)
        else await engine.importFile(filePath,out)
        return true
      },verify))!
    })
  }
  async importFile(input: PhotoFileImport) {
    const place = placeMode(input)
    return this.write(place?'place':'import',input,async (out,v) => {
      const extensions = place ? ['png','jpg','jpeg','webp'] : ['pcraft','psd','png','jpg','jpeg','webp']
      const choice = await this.d.dialog.showOpenDialog({properties:['openFile'],filters:[{name:'PCraft / PSD / Images',extensions}]})
      const path = choice.filePaths[0]
      if (!path || choice.canceled) return false
      if (!extensions.includes(extname(path).slice(1).toLowerCase())) throw invalidPhoto()
      await digestPhoto(path)
      if (place) await this.d.engine.placeFile(await this.original(v!),out,path)
      else await this.d.engine.importFile(path,out)
      return true
    })
  }
  async exportFile(input: PhotoTarget & {format:PhotoFormat}) {
    const v = await this.current(input), format = input.format
    if (!['png','jpg','psd','pcraft'].includes(format)) throw invalidPhoto()
    const title = (await this.row(input.id)).value.title.replace(/[<>:"/\\|?*]/gu,'_')
    const selection = await this.d.dialog.showSaveDialog({defaultPath:title + '.' + format,filters:[{name:format.toUpperCase(),extensions:[format]}]})
    const targetPath = selection.filePath
    if (!targetPath || selection.canceled) return false
    if (extname(targetPath).toLowerCase() !== '.' + format) throw invalidPhoto()
    return this.temporary(async dir => {
      let filePath: string
      if (format === 'pcraft' || format === 'png') filePath = await this.original(v,format)
      else {
        filePath = join(dir,'export.' + format)
        await this.d.engine.exportFile(await this.original(v),filePath)
      }
      const facts = await digestPhoto(filePath)
      await exportWorkbenchOriginal({source:{filePath,expectedHash:facts.sha256,expectedBytes:facts.sizeBytes},targetPath,dataDirectory:this.d.data,fetchImpl:fetch})
      return true
    })
  }
  /** Main-only. The operation identifies an immutable composite and its layered source. */
  async publishForAgent(input: PhotoWrite, authorize?: Authorize, projectId=this.d.projectId): Promise<PhotoPublication> {
    const { projects, library } = this.d
    if (!projectId || !library || library.managed.dataDirectory !== this.d.data) throw invalidPhoto()
    this.assertProject(projectId)
    if (!this.d.projectId) {
      if (!authorize) throw invalidPhoto()
      if (projectId !== homeToolProject({kind:'photocraft',id:input.id}) &&
        !(await projects.list('link',projectId)).some(link => link.projectId === projectId && link.value.objectKind === 'photocraft' &&
          link.value.objectId === input.id && link.value.relation === 'owned' && link.value.access === 'write')) throw invalidPhoto()
    }
    const op = operationKey(input.operationId)
    return this.lock(checkId(input.id), async () => {
      await projects.requireProject(projectId)
      await authorize?.()
      const row = await this.row(input.id), version = row.value.versions.at(-1)
      if (!version || version.revision !== input.expectedRevision) throw stale()
      if (await this.checkout(input.id)) throw held()
      await this.original(version)
      const path = await this.original(version,'png')
      const request = { action:'publish', projectId, input, png:version.png, source:version.source }
      const replay = await projects.replay(op, request)
      await library.initialize()
      const doc = await this.document(row.value)
      const expectedId = version.png + '.png'
      return withContentPublication(this.d.data, async () => {
        await authorize?.()
        await this.current(input)
        const result = replay ? replay.result as PhotoPublication : await this.d.publish(path, doc, op, expectedId)
        if (!result || result.id !== doc.id || result.revision !== doc.revision ||
            result.contentId !== expectedId || result.sha256 !== version.png) throw invalidPhoto()
        await library.sources.requireSelection(result.entryId, result.placementId, result.entryRevision, result.placementRevision)
        const { entry, placements } = await library.sources.requireEntry(result.entryId)
        if (entry.source.kind !== 'managed_file' || entry.source.fileId !== expectedId ||
            !placements.some(p => p.id === result.placementId && p.scope.kind === 'local' && !p.deletedAt)) throw stale()
        await library.managed.resolve(expectedId)
        if (!replay) await projects.commit(op,request,[],result,undefined,[{kind:'settings',id:row.id,...(this.d.projectId ? {projectId:this.d.projectId} : {}),expectedRevision:row.revision}])
        return result
      })
    })
  }
  async library(input: PhotoWrite) {
    const doc = await this.get(input.id)
    const path = await this.original(await this.current(input),'png')
    if (doc.revision !== input.expectedRevision) throw stale()
    await withContentPublication(this.d.data,()=>this.d.publish(path,doc,operationKey(input.operationId)))
  }
}
