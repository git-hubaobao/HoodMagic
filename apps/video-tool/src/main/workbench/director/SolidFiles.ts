import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import type { DirectorApi, SolidMesh } from '../../../shared/workbench/director'

export class SolidDiagnostic extends Error {}
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const formats = ['', 'glb', 'stl', 'obj', 'step', '3mf', 'svg', 'png']
const maxBytes = 16 * 1024 * 1024
type Result = { colors: Uint32Array; result: ArrayBuffer; report: string }
let active = 0

async function calculate(source: string | undefined, format: number, files?: SolidFiles) {
  if (typeof source !== 'string' || !source.trim() || source.length > 65536 || format < 0)
    throw new SolidDiagnostic('请检查建模格式，表达式限 65536 字符。')
  if (active >= 2) throw new SolidDiagnostic('正在计算其他模型，请稍后重试。')
  active++
  try {
    const assets = files ? await files.resolve(source) : []
    const [bytes, workerCode] = await Promise.all(['solid.wasm', 'solid-worker.mjs'].map(file => readFile(join(dirname(fileURLToPath(import.meta.url)), file))))
    // Read the packaged worker through Electron's ASAR-aware fs, never from the project.
    const worker = new Worker(new URL('data:text/javascript;base64,' + workerCode!.toString('base64')), {
      workerData: { bytes, source, assets, format }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 128 }
    })
    return await new Promise<Result>((resolve, reject) => {
      const timer = setTimeout(() => reject(new SolidDiagnostic('计算超时，请降低分段数或阵列数量。')), 20000)
      worker.once('exit', () => { clearTimeout(timer); reject(new SolidDiagnostic('建模任务已终止。')) })
      worker.once('error', reject)
      worker.once('message', (message: Result & {error?: string}) => {
        if (message.error) reject(new SolidDiagnostic(message.error))
        else resolve(message)
      })
    }).finally(() => worker.terminate())
  } finally { active-- }
}

export async function runProgram(source: string | undefined, files?: SolidFiles): Promise<SolidMesh> {
  const { result, report, colors } = await calculate(source, 0, files)
  const positions = new Float32Array(result)
  if (!positions.length || positions.length % 9) throw new SolidDiagnostic('请生成至少一个有效曲面。')
  let floor = Infinity
  for (let i = 1; i < positions.length; i += 3) floor = Math.min(floor, positions[i]!)
  for (let i = 1; i < positions.length; i += 3) positions[i] = positions[i]! - floor
  if (positions.some(n => !Number.isFinite(n) || Math.abs(n) > 100))
    throw new SolidDiagnostic('模型超出导演台的 100 米范围，请调整单位或缩放。')
  return { triangles: Array.from(positions), source: source!, version: 'hoodmagic-solid/2',
    sha256: hash(new Uint8Array(result)), diagnostics: report, ...(colors.length ? {colors:Array.from(colors)} : {}) }
}

export class SolidFiles {
  private readonly folder: string
  constructor(directory: string) { this.folder = join(directory, 'solid-assets') }
  async pick() {
    const { dialog } = await import('electron')
    const choice = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{name: '3D', extensions: ['glb','obj','stl']}] })
    const path = choice.filePaths[0]
    if (!path || choice.canceled) return null
    const suffix = extname(path).toLowerCase()
    if (!['.glb','.obj','.stl'].includes(suffix) || (await stat(path)).size > maxBytes)
      throw new SolidDiagnostic('请选择不超过 16 MB 的 GLB、OBJ 或 STL。')
    const bytes = await readFile(path)
    if (bytes.length > maxBytes) throw new SolidDiagnostic('文件过大。')
    const token = hash(bytes) + suffix
    await mkdir(this.folder, {recursive: true})
    await writeFile(join(this.folder, token), bytes, {flag:'wx'}).catch(error => {
      if (error.code !== 'EEXIST') throw error
    })
    return token
  }

  async resolve(source: string) {
    const names = new Set(source.match(/\b[a-f0-9]{64}\.(?:glb|obj|stl)\b/g))
    if (names.size > 32) throw new SolidDiagnostic('每个模型最多引用 32 个素材。')
    const assets: [string, Buffer][] = []
    let total = 0
    for (const name of names) {
      const file = join(this.folder, name)
      const info = await stat(file).catch(() => null)
      if (!info || (total += info.size) > maxBytes * 2) throw new SolidDiagnostic('素材缺失或合计超过 32 MB。')
      const bytes = await readFile(file)
      if (hash(bytes) !== name.slice(0,64)) throw new SolidDiagnostic('素材内容已更改，请重新导入。')
      assets.push([name, bytes])
    }
    return assets
  }

  async export(request: Parameters<DirectorApi['exportSolid']>[0]) {
    const { format, source } = request
    const index = formats.indexOf(format)
    if (index < 1) throw new SolidDiagnostic('请选择导出格式。')
    const { result } = await calculate(source, index, this)
    const { dialog } = await import('electron')
    const choice = await dialog.showSaveDialog({ defaultPath: 'Model.' + format,
      filters: [{name: format.toUpperCase(), extensions: [format]}] })
    if (choice.canceled || !choice.filePath) return false
    if (extname(choice.filePath).toLowerCase() !== '.' + format) throw new SolidDiagnostic('请保留对应的文件扩展名。')
    await writeFile(choice.filePath, new Uint8Array(result))
    return true
  }
}
