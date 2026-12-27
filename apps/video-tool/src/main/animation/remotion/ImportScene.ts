import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import { createAnimationContent, parseAnimationContent, withRemotionScene } from '../../../shared/animation/model'
import { isModulePath, MAX_PROJECT_SOURCE, packSceneProject, type SceneProject } from '../../../shared/animation/remotionProject'
import { bundleScene, type SceneRead } from './SceneBundle'
import { AnimationRenderWindow } from '../AnimationRenderWindow'

export async function readSceneDirectory(directory: string) {
  const root = await realpath(directory)
  const files = new Map<string,string>()
  const pending = new Map<string,Promise<string|undefined>>()
  let total = 0
  async function readLocal(path:string) {
    const file = join(root,path)
    try {
      const actual = await realpath(file)
      const rel = relative(root,actual)
      if (isAbsolute(rel) || rel.startsWith('..')) throw new Error('引用的文件不在工程目录内。')
      const info = await lstat(actual)
      if (!info.isFile()) return
      total += info.size
      if (total > MAX_PROJECT_SOURCE || info.nlink > 1) throw new Error('工程过大或包含无法导入的文件链接。')
      const content = await readFile(actual, /\.(png|jpe?g|svg|webp|woff2?)$/i.test(path) ? 'base64' : 'utf8')
      files.set(path,content)
      return content
    } catch (error) {
      if (['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return
      if ((error as NodeJS.ErrnoException).code) throw new Error('无法读取 ' + path)
      throw error
    }
  }
  const read:SceneRead = path => {
    if (!isModulePath(path)) return Promise.resolve(undefined)
    if (!pending.has(path)) {
      if (pending.size > 8192) throw new Error('工程依赖过多。')
      pending.set(path,readLocal(path))
    }
    return pending.get(path)!
  }
  let entry = ''
  for (const name of ['src/index','index','src/Scene','Scene','src/Composition','Composition','src/main','main']) {
    for (const ext of ['.tsx','.ts','.jsx','.js','.mjs']) {
      if (await read(name+ext) !== undefined) { entry = name+ext; break }
    }
    if (entry) break
  }
  if (!entry) throw new Error('请选择含有 src/index.ts、index.tsx 或 Scene.tsx 的动画工程文件夹。')
  const compiled = await bundleScene({entry, files:[]}, undefined,read)
  if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.message ?? '动画工程无法编译。')
  for (const [path,source] of files) {
    if (path.startsWith('node_modules/') || !/\.[cm]?[jt]sx?$/.test(path)) continue
    for (const match of source.matchAll(/\bstaticFile\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const asset = match[1]!.replace(/^\//,'')
      if (!/\.(png|jpe?g|svg|webp|woff2?)$/i.test(asset) || await read('public/'+asset) === undefined)
        throw new Error('请通过素材库添加此素材或检查 public 文件夹中的文件 ' + asset.slice(0,120))
    }
  }
  const project: SceneProject = {entry,files:[...files].map(([path,source])=>({path,source}))}
  return {project, javascript:compiled.javascript}
}

export async function inspectSceneDirectory(directory: string) {
  const {project,javascript} = await readSceneDirectory(directory)
  const base = createAnimationContent(basename(directory), 'blank', ()=>'')
  const content = withRemotionScene(base,packSceneProject(project))
  const window = await AnimationRenderWindow.open(content,javascript,[],undefined,true)
  try {
    const raw = await window.compositions()
    if (typeof raw !== 'string') throw new Error('无法识别动画合成。')
    const rows = JSON.parse(raw)
    if (!Array.isArray(rows) || rows.length > 128) throw new Error('无法识别动画合成。')
    const options = rows.map(({id,width,height,fps,frameCount}) => {
      if (typeof id !== 'string' || !/^[a-z0-9-]{1,180}$/i.test(id)) throw new Error('无效的动画合成名称。')
      parseAnimationContent({...base,width,height,fps,frameCount})
      return {id,width,height,fps,frameCount}
    })
    return {project, title:base.title, options}
  } finally { await window.dispose() }
}

export async function pickSceneDirectory() {
  const {dialog} = await import('electron')
  const selection = await dialog.showOpenDialog({title:'导入 Remotion 工程',properties:['openDirectory']})
  if (!selection.canceled && selection.filePaths[0]) return inspectSceneDirectory(selection.filePaths[0])
  return undefined
}
