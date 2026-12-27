import { createRequire } from 'node:module'
import { join, posix } from 'node:path'
import { builtinModules } from 'node:module'
import type { BuildFailure, Loader } from 'esbuild'
import type { AnimationCompilation } from '../../../shared/animation/contracts'
import { isModulePath, type SceneProject } from '../../../shared/animation/remotionProject'
import { sceneModules } from './SceneModules'

export type SceneRead = (path: string) => Promise<string | undefined>
const formats = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json']
const reserved = new Set([...builtinModules, 'electron'])
const bundled = new Set<string>(sceneModules)

function exportPath(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value
  if (depth >= 5 || !value || typeof value !== 'object') return
  for (const key of ['browser','import','default','require']) {
    const path = exportPath((value as Record<string,unknown>)[key], depth+1)
    if (path) return path
  }
}

// The disk reader is injected only by the native folder picker. Reopening a snapshot
// always uses its exact virtual files, even if an identically named package is installed.
async function resolveModule(request: string, importer: string, read: SceneRead) {
  const find = async (base: string) => {
    for (const name of [base, base + '/index']) {
      for (const ext of formats) {
        const file = name + ext
        if (isModulePath(file) && await read(file) !== undefined) return file
      }
    }
    return undefined
  }
  if (/^\.{1,2}\//.test(request)) {
    const path = posix.join(posix.dirname(importer), request)
    return await find(path) ?? (/\.js$/.test(path) ? find(path.slice(0,-3)) : undefined)
  }
  const match = /^((?:@[\w-]+\/)?[\w.-]+)(?:\/(.+))?$/.exec(request)
  if (!match || reserved.has(match[1]!) || request.split('/').some(part => part.startsWith('.'))) return
  const [, name, subpath] = match
  const base = 'node_modules/' + name
  const manifest = await read(base + '/package.json')
  if (manifest) {
    const pkg = JSON.parse(manifest)
    const mapped = exportPath(subpath ? pkg.exports?.['./' + subpath] : pkg.exports?.['.'] ?? pkg.exports)
    for (const field of [mapped, ...(subpath ? [subpath] : [pkg.browser, pkg.module, pkg.main])]) {
      if (typeof field !== 'string') continue
      const file = posix.join(base, field)
      if (file.startsWith(base + '/')) {
        const hit = await find(file)
        if (hit) return hit
      }
    }
  }
  return find(subpath ? base + '/' + subpath : base)
}

export async function bundleScene(project: SceneProject, signal?: AbortSignal, disk?: SceneRead): Promise<Omit<AnimationCompilation,'sourceHash'>> {
  const files = new Map(project.files.map(file => [file.path, file.source]))
  const read: SceneRead = disk ?? (async path => files.get(path))
  if (process.versions.electron && import.meta.url.includes('/app.asar/')) {
    process.env.ESBUILD_BINARY_PATH = join(process.resourcesPath, 'esbuild.exe')
  }
  const esbuild = createRequire(import.meta.url)('esbuild') as typeof import('esbuild')
  const compiler = 'esbuild ' + esbuild.version
  signal?.throwIfAborted()
  let requests = 0
  const context = await esbuild.context({
    entryPoints: [project.entry], bundle: true, write: false, platform: 'browser', format: 'iife',
    globalName: '__sceneExports', target: 'es2022', jsx: 'automatic', logLevel: 'silent',
    outfile: 'scene.js', define: { 'process.env.NODE_ENV': '"production"' }, tsconfigRaw: {},
    plugins: [{ name: 'scene', setup(build) {
      build.onResolve({filter: /.*/}, async args => {
        if (++requests > 8192 || signal?.aborted) throw new Error('工程依赖过多或编译已取消。')
        if (args.kind === 'entry-point') return { path: project.entry, namespace: 'project' }
        if (bundled.has(args.path)) return { path: args.path, namespace: 'runtime' }
        const path = await resolveModule(args.path, args.importer, read)
        if (!path) return {errors:[{text:'无法加载本地模块 ' + args.path.slice(0,160)}]}
        return { path, namespace: 'project' }
      })
      build.onLoad({filter: /.*/, namespace:'runtime'}, args => ({
        contents: 'module.exports=__hoodBindings.modules[' + JSON.stringify(args.path) + ']',
      }))
      build.onLoad({filter: /.*/, namespace:'project'}, async ({path}) => {
        const text = await read(path)
        if (text === undefined) throw new Error('缺少文件 ' + path)
        const ext = posix.extname(path).slice(1).toLowerCase()
        if (/^(svg|png|jpg|jpeg|webp|woff2?)$/.test(ext)) {
          return {contents: Buffer.from(text,'base64'), loader:'dataurl'}
        }
        const loader: Loader = ext === 'css' || ext === 'json' || ext === 'tsx' ? ext : ext.endsWith('ts') ? 'ts' : 'jsx'
        return {contents:text,loader}
      })
    }}],
  })
  const cancel = () => { void context.cancel() }
  const timer = setTimeout(cancel, 15000)
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    const result = await context.rebuild()
    const js = result.outputFiles.find(file => file.path.endsWith('.js'))!.text
    const css = result.outputFiles.find(file => file.path.endsWith('.css'))?.text
    const style = css ? 'document.head.appendChild(document.createElement("style")).textContent=' + JSON.stringify(css) + ';\n' : ''
    return { ok:true, compiler, diagnostics:[], javascript: style + js + '\nconst Scene = __hoodBindings.selectScene(__sceneExports,' + JSON.stringify(project.composition ?? '') + ');' }
  } catch (error) {
    signal?.throwIfAborted()
    const messages = (error as BuildFailure).errors
    if (!messages?.length) throw error
    return {ok:false,compiler,javascript:'',diagnostics:messages.slice(0,12).map(({location,text})=>({
      line:location?.line || 1, column:(location?.column ?? 0)+1, code:98003,
      message:(location?.file ? location.file.replace(/^project:/,'') + ' · ' : '') + text.slice(0,400),
    }))}
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    await context.dispose()
  }
}
