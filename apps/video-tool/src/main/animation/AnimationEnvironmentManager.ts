import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { AnimationEnvironment, AnimationEnvironmentComponent, AnimationEnvironmentLog, AnimationEnvironmentManagement, AnimationEnvironmentManagementResult } from '../../shared/animation/contracts'
import { animationIdentity, AnimationError } from '../../shared/animation/model'
import { ANIMATION_MAX_DIMENSION, ANIMATION_MAX_SECONDS } from '../../shared/animation/limits'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { compileAnimation } from './AnimationCompiler'
import { runAnimationFfmpeg } from './AnimationAudio'
import { captureAnimationEnvironment } from './AnimationEnvironmentSnapshot'

const require = createRequire(import.meta.url)
type Cache = Readonly<{ compiles: number; previews: number }>
export async function inspectAnimationEnvironment(cache: Cache): Promise<AnimationEnvironment> {
  const components: AnimationEnvironmentComponent[] = []
  let compiler = 'TypeScript 5.8.3', compilerAvailable = false
  try {
    const actual = require('typescript') as { version: string }; compiler = `TypeScript ${actual.version}`
    if (actual.version !== '5.8.3') components.push({ id: 'compiler', status: 'unsupported', version: actual.version, message: 'The supported bundled compiler is TypeScript 5.8.3. Reinstall a verified HoodMagic package.' })
    else { const probe = await compileAnimation('function render(context: AnimationContext) { context.ctx.fillRect(0, 0, 1, 1); }'); compilerAvailable = probe.ok; components.push({ id: 'compiler', status: probe.ok ? 'available' : 'failed', version: actual.version, message: probe.ok ? 'The bundled compiler completed an isolated compilation probe.' : 'The bundled compiler could not compile its built-in probe.' }) }
  } catch { components.push({ id: 'compiler', status: 'missing', message: 'The supported bundled compiler is unavailable. Reinstall a verified HoodMagic package.' }) }
  const rendererAvailable = process.versions.electron === '41.2.1' && Boolean(process.versions.chrome)
  components.push({ id: 'renderer', status: rendererAvailable ? 'available' : process.versions.electron ? 'unsupported' : 'missing', ...(process.versions.chrome ? { version: `Electron ${process.versions.electron}/Chromium ${process.versions.chrome}` } : {}), message: rendererAvailable ? 'The application is running its fixed Electron 41.2.1 Chromium Canvas2D renderer.' : 'Run the verified Electron 41.2.1 HoodMagic package to use its isolated Canvas2D renderer.' })
  let encoderAvailable = false
  try { const actual = require('@ffmpeg-installer/win32-x64/package.json') as { version: string }; await access(bundledVideoTranscoder()); await runAnimationFfmpeg(['-version'], undefined, bundledVideoTranscoder(), 10000); encoderAvailable = actual.version === '4.1.0'; components.push({ id: 'encoder', status: encoderAvailable ? 'available' : 'unsupported', version: actual.version, message: encoderAvailable ? 'The fixed bundled FFmpeg 4.1.0 package completed its executable probe; no system PATH dependency is used.' : 'Reinstall the verified HoodMagic package with FFmpeg package 4.1.0.' }) }
  catch { components.push({ id: 'encoder', status: 'failed', message: 'The bundled FFmpeg encoder is unavailable or damaged. Reinstall a verified HoodMagic package.' }) }
  const fonts: string[] = []
  for (const [id, name, filename] of [['font_arial', 'Arial', 'arial.ttf'], ['font_yahei', 'Microsoft YaHei', 'msyh.ttc']] as const) {
    let available = false
    if (process.platform === 'win32') { try { await access(join(process.env.WINDIR || 'C:/Windows', 'Fonts', filename)); available = true } catch { /* A missing system font is reported rather than assumed. */ } }
    if (available) fonts.push(name)
    components.push({ id, status: available ? 'available' : 'missing', message: available ? `${name} is installed; render admission records the system font file SHA-256.` : `${name} is unavailable. Restore this Windows font before rendering a reproducible snapshot.` })
  }
  let snapshot: AnimationEnvironment['snapshot']
  if (compilerAvailable && rendererAvailable && encoderAvailable && fonts.length === 2) { try { snapshot = await captureAnimationEnvironment() } catch { /* A readable, verified fingerprint is required before claiming readiness. */ } }
  const available = Boolean(snapshot)
  return { compiler, renderer: `Electron ${process.versions.electron ?? 'unavailable'}/Chromium ${process.versions.chrome ?? 'unavailable'}/Canvas2D`, encoder: snapshot?.encoder.version ?? 'bundled FFmpeg/libx264/AAC', fonts, libraries: ['Canvas2D', 'HoodMagic AnimationContext v1'], components, ...(snapshot ? { snapshot } : {}), cache, maxDimension: ANIMATION_MAX_DIMENSION, maxSeconds: ANIMATION_MAX_SECONDS, available, ...(available ? {} : { error: 'animation_environment_reinstall_required' }) }
}

/** Maintenance never installs packages, invokes a shell, changes global state,
 * deletes originals or edits project/source/render records. A missing bundled
 * dependency cannot be repaired by pretending its cache was the dependency. */
export class AnimationEnvironmentManager {
  readonly runId = `animation-environment-${randomUUID()}`
  private readonly entries: AnimationEnvironmentLog[] = []
  private readonly operations = new Map<string, AnimationEnvironmentManagementResult>()
  private initialized: Promise<void> | undefined
  private logTail = Promise.resolve()
  constructor(private readonly options: Readonly<{ directory: string; cache: () => Cache; clear: () => Cache; activeRenders: () => number; inspect?: (cache: Cache) => Promise<AnimationEnvironment> }>) {}
  private inspect(): Promise<AnimationEnvironment> { return (this.options.inspect ?? inspectAnimationEnvironment)(this.options.cache()) }
  async check(): Promise<AnimationEnvironment> {
    const environment = await this.inspect()
    await this.record('check', environment.available ? 'passed' : 'failed', environment.available ? 'animation_environment_ready' : 'animation_environment_reinstall_required', { available: environment.available, components: environment.components.length })
    return environment
  }
  async manage(input: AnimationEnvironmentManagement): Promise<AnimationEnvironmentManagementResult> {
    const operationId = animationIdentity(input.operationId)
    if (!['repair', 'clear_cache'].includes(input.action)) throw new AnimationError('animation_environment_action_invalid', 'Choose a supported environment maintenance action.')
    const prior = this.operations.get(operationId)
    if (prior) { if (prior.action !== input.action) throw new AnimationError('animation_operation_conflict', 'This operation identity already belongs to another environment action.'); return prior }
    const active = this.options.activeRenders()
    if (active) { const environment = await this.inspect(); const result = { operationId, action: input.action, status: 'blocked' as const, code: 'animation_environment_render_active', environment, removed: { compiles: 0, previews: 0 } }; await this.record(input.action, 'blocked', result.code, { activeRenders: active }); return result }
    const removed = this.options.clear(), environment = await this.inspect()
    const status = input.action === 'repair' && !environment.available ? 'blocked' as const : 'passed' as const
    const code = status === 'blocked' ? 'animation_environment_reinstall_required' : input.action === 'repair' ? 'animation_environment_cache_rebuilt_and_verified' : 'animation_environment_cache_cleared'
    const result = { operationId, action: input.action, status, code, environment, removed }
    this.operations.set(operationId, result)
    if (this.operations.size > 100) this.operations.delete(this.operations.keys().next().value!)
    await this.record(input.action, status, code, { removedCompiles: removed.compiles, removedPreviews: removed.previews, available: environment.available })
    return result
  }
  async logs(): Promise<readonly AnimationEnvironmentLog[]> { await this.load(); await this.logTail; return [...this.entries] }
  async record(action: string, status: AnimationEnvironmentLog['status'], code: string, details: AnimationEnvironmentLog['details']): Promise<void> {
    await this.load()
    this.entries.push({ id: `animation-log-${randomUUID()}`, runId: this.runId, createdAt: new Date().toISOString(), action, status, code, details })
    if (this.entries.length > 200) this.entries.splice(0, this.entries.length - 200)
    const snapshot = JSON.stringify(this.entries, null, 2), target = join(this.options.directory, 'environment-log.json'), temporary = `${target}.${this.runId}.tmp`
    this.logTail = this.logTail.catch(() => {}).then(async () => { await mkdir(this.options.directory, { recursive: true }); await writeFile(temporary, snapshot); await rename(temporary, target) })
    try { await this.logTail } catch { throw new AnimationError('animation_environment_log_write_failed', 'The animation environment log could not be saved.') }
  }
  private load(): Promise<void> {
    this.initialized ??= (async () => { try { const value: unknown = JSON.parse(await readFile(join(this.options.directory, 'environment-log.json'), 'utf8')); if (!Array.isArray(value)) return; for (const row of value.slice(-200)) { if (row && typeof row === 'object' && typeof row.id === 'string' && typeof row.runId === 'string' && typeof row.code === 'string' && ['passed', 'blocked', 'failed'].includes(row.status)) this.entries.push(row as AnimationEnvironmentLog) } } catch { /* A fresh profile has no environment log. */ } })()
    return this.initialized
  }
}
