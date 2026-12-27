/** One source snapshot keeps dependencies, edits, undo, and render hashes atomic. */
const prefix = '// @remotion\n// @hoodmagic-project-v1\n'
export const MAX_PROJECT_SOURCE = 8 * 1024 * 1024
export type SceneFile = Readonly<{ path: string; source: string }>
export type SceneProject = Readonly<{ entry: string; files: readonly SceneFile[]; composition?: string }>
export const isSceneProject = (source: string) => source.startsWith(prefix)
export const isModulePath = (path: string) => typeof path === 'string' && path.length <= 256 &&
  /^[\p{L}\p{N}_@+ .~/-]+\.(?:[cm]?[jt]sx?|json|css|svg|png|jpeg|jpg|webp|woff2?)$/iu.test(path) &&
  path.split('/').every(part => part && !part.startsWith('.') && !/[ .]$/.test(part) && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
export const isDependency = (path: string) => path.startsWith('node_modules/') || path.startsWith('public/') || /\.(svg|png|jpeg|jpg|webp|woff2?)$/i.test(path)

export function sceneProject(value: SceneProject): SceneProject {
  if (!value || !Array.isArray(value.files) || !value.files.length || value.files.length > 1024 ||
      !isModulePath(value.entry) || isDependency(value.entry) || !/\.[cm]?[jt]sx?$/i.test(value.entry) ||
      value.composition !== undefined && (typeof value.composition !== 'string' || !/^[a-z0-9-]{1,180}$/i.test(value.composition))) {
    throw new Error('无效的动画工程入口或合成名称。')
  }
  const seen = new Set<string>()
  let length = 0
  const files = value.files.map(file => {
    if (!file || !isModulePath(file.path) || seen.has(file.path) || typeof file.source !== 'string' ||
        (length += file.source.length) > MAX_PROJECT_SOURCE) throw new Error('请检查动画文件的路径、大小和重名。')
    seen.add(file.path)
    return { path: file.path, source: file.source }
  })
  if (!seen.has(value.entry)) throw new Error('没有找到动画入口文件。')
  return { entry: value.entry, files, ...(value.composition ? { composition: value.composition } : {}) }
}
export function packSceneProject(project: SceneProject) {
  const source = prefix + JSON.stringify(sceneProject(project))
  if (source.length > MAX_PROJECT_SOURCE) throw new Error('动画源码超过 8 MB，请精简工程或使用素材库。')
  return source
}
export function unpackSceneProject(source: string): SceneProject | undefined {
  if (!isSceneProject(source)) return
  if (source.length > MAX_PROJECT_SOURCE) throw new Error('动画工程太大。')
  return sceneProject(JSON.parse(source.slice(prefix.length)))
}

export function patchSceneFiles(source: string, edits: readonly SceneFile[], entry?: string, composition?: string) {
  const project = unpackSceneProject(source)
  const files = new Map(project?.files.map(file => [file.path, file.source]))
  const seen = new Set<string>()
  for (const file of edits) {
    if (!isModulePath(file.path) || isDependency(file.path) || seen.has(file.path)) throw new Error('请选择工程内的源码文件。')
    seen.add(file.path)
    files.set(file.path, file.source)
  }
  const selected = composition ?? project?.composition
  return packSceneProject({ entry: entry ?? project?.entry ?? edits[0]!.path,
    files: Array.from(files, ([path, source]) => ({ path, source })), ...(selected ? { composition: selected } : {}) })
}
