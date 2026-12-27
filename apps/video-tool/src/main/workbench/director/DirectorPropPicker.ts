import { readDeskProject } from '../../../shared/workbench/agenticProject'
import { open } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { DirectorApi } from '../../../shared/workbench/director'
import { directorRecord, directorRevision, DirectorInputError } from '../../../shared/workbench/directorValidation'
import type { DirectorSceneService } from './DirectorSceneService'

export async function chooseDirectorProp(scenes: DirectorSceneService, request: Parameters<DirectorApi['chooseDirectorProp']>[0]): ReturnType<DirectorApi['chooseDirectorProp']> {
  directorRecord(request, ['sceneId','expectedRevision','language'])
  const check = async () => {
    const scene = await scenes.get(request.sceneId)
    if (scene.revision !== directorRevision(request.expectedRevision) || !scene.content.stage) throw new DirectorInputError('director_revision_conflict','Scene changed.')
  }
  await check()
  const { dialog } = await import('electron')
  const zh = request.language === 'zh'
  const choice = await dialog.showOpenDialog({properties:['openFile'], filters:[{name:'OBJ / FBX',extensions:['obj','fbx']}],
    title: zh ? '仅导入有权使用及随工程保存的静态几何' : 'Only select geometry licensed for inclusion in this project',
    buttonLabel: zh ? '确认有权使用并导入' : 'Confirm rights and import' })
  const file = choice.filePaths[0]
  if (!file || choice.canceled) return null
  await check()
  const source = extname(file).slice(1).toLowerCase()
  const invalid = () => new DirectorInputError('director_model_invalid','Unsupported or oversized model.')
  if (source !== 'fbx' && source !== 'obj') throw invalid()
  const handle = await open(file,'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || !stat.size || stat.size > 8*1024*1024) throw invalid()
    const bytes = new Uint8Array(stat.size)
    if ((await handle.read(bytes,0,stat.size,0)).bytesRead !== stat.size) throw invalid()
    return {source, name: basename(file).slice(0,240), bytes}
  } finally { await handle.close() }
}

export async function chooseDeskFiles(scenes: DirectorSceneService, request: Parameters<DirectorApi['chooseDeskFiles']>[0]): ReturnType<DirectorApi['chooseDeskFiles']> {
  directorRecord(request,['sceneId','expectedRevision','kind'])
  const check = async () => {
    const scene = await scenes.get(request.sceneId)
    if (!scene.content.desk || directorRevision(request.expectedRevision) !== scene.revision) throw new DirectorInputError('director_revision_conflict','Scene changed')
  }
  await check()
  const {dialog} = await import('electron')
  const invalid = () => new DirectorInputError('director_model_invalid','Invalid project, missing resources or unsupported file size')
  const model = request.kind === 'model', json = request.kind === 'project'
  if (!model && !json && request.kind !== 'panorama') throw invalid()
  const images = ['png','jpg','jpeg','webp']
  const choice = await dialog.showOpenDialog({
    title: model ? '选择一个 FBX / OBJ，可同时选择配套贴图' : json ? '导入 Agentic 3D Director 工程为新场景' : '导入全景图',
    properties:model ? ['openFile','multiSelections'] : ['openFile'],
    filters:[{name:'Agentic 3D Director', extensions:json ? ['json'] : model ? ['fbx','obj',...images] : images}],
    buttonLabel:'确认有权使用并导入'
  })
  if (choice.canceled || !choice.filePaths.length) return null
  if (choice.filePaths.length > 32) throw invalid()
  let remaining = (json ? 48 : 24) * 1024 ** 2
  const textures:Record<string,string> = Object.create(null)
  let result:{name:string;url:string; textures:Record<string,string>} | undefined
  for (const file of choice.filePaths) {
    const name = basename(file), ext = extname(name).slice(1).toLowerCase()
    const handle = await open(file,'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !stat.size || stat.size > remaining) throw invalid()
      remaining -= stat.size
      const bytes = Buffer.alloc(stat.size)
      if ((await handle.read(bytes,0,stat.size,0)).bytesRead !== stat.size) throw invalid()
      if (json) {
        await check()
        try {return {name,project:readDeskProject(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')))}} catch {throw invalid()}
      }
      const image = images.includes(ext)
      if (!image && (!model || !['fbx','obj'].includes(ext))) throw invalid()
      const mime = image ? 'image/'+(ext==='jpg'?'jpeg':ext) : 'application/octet-stream'
      const url = 'data:'+mime+';base64,'+bytes.toString('base64')
      if (image && model) {
        if (textures[name.toLowerCase()]) throw invalid()
        textures[name.toLowerCase()] = url
      } else {
        if (result) throw invalid()
        result = {name,url,textures}
      }
    } finally { await handle.close() }
  }
  await check()
  if (!result) throw invalid()
  return result
}

export async function saveDeskMedia(scenes:DirectorSceneService,input:Parameters<DirectorApi['saveDeskMedia']>[0]) {
  directorRecord(input,['sceneId','expectedRevision','format','bytes'])
  const {format,bytes}=input
  const invalid=()=>new DirectorInputError('director_export_spec_invalid','Invalid capture or file type.')
  if (!(bytes instanceof Uint8Array) || bytes.length<16 || bytes.length>256*1024**2) throw invalid()
  const header=Buffer.from(bytes.subarray(0,12))
  if (!(format==='png' && header.readUInt32BE()===0x89504e47 ||
        format==='webm' && header.readUInt32BE()===0x1a45dfa3 ||
        format==='mp4' && header.toString('ascii',4,8)==='ftyp')) throw invalid()
  const check=async()=>{
    const scene=await scenes.get(input.sceneId)
    if (!scene.content.desk || scene.revision!==directorRevision(input.expectedRevision)) throw new DirectorInputError('director_revision_conflict','Save and capture again.')
  }
  await check()
  const {dialog}=await import('electron')
  const choice=await dialog.showSaveDialog({defaultPath:'Director-'+Date.now()+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]})
  if (choice.canceled || !choice.filePath) return {cancelled:true}
  if (extname(choice.filePath).toLowerCase()!=='.'+format) throw invalid()
  await check()
  const handle=await open(choice.filePath,'wx')
  try {await handle.writeFile(bytes); await handle.sync()} finally {await handle.close()}
  return {cancelled:false}
}
