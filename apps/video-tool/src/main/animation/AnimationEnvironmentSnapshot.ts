import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { AnimationEnvironmentSnapshot } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'

const require = createRequire(import.meta.url)
export const ANIMATION_SYSTEM_FONTS = [
  { family: 'Arial', fileName: 'arial.ttf' },
  { family: 'Microsoft YaHei', fileName: 'msyh.ttc' },
] as const
export type AnimationEnvironmentFacts = Omit<AnimationEnvironmentSnapshot, 'fingerprint' | 'capturedAt'>
/** The timestamp describes capture; it must not make identical environments
 * appear different across render jobs or application restarts. */
export function freezeAnimationEnvironment(facts: AnimationEnvironmentFacts, capturedAt = new Date().toISOString()): AnimationEnvironmentSnapshot {
  return { ...facts, fingerprint: workbenchFingerprint(facts), capturedAt }
}
async function encoderVersion(executable: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(executable, ['-version'], { shell: false, windowsHide: true, timeout: 10000, maxBuffer: 65536, encoding: 'utf8' }, (error, stdout) => {
      const firstLine = stdout.split(/\r?\n/u)[0]?.trim()
      if (error || !firstLine?.startsWith('ffmpeg version ')) reject(new AnimationError('animation_environment_encoder_unverified', 'The bundled FFmpeg version could not be verified.'))
      else resolve(firstLine)
    })
  })
}
/** Only fixed bundled components and the two supported Windows font files are
 * inspected. There is no shell, PATH lookup, download or global configuration. */
export async function captureAnimationEnvironment(): Promise<AnimationEnvironmentSnapshot> {
  try {
    const compiler = require('typescript') as { version: string }, encoder = require('@ffmpeg-installer/win32-x64/package.json') as { version: string }
    if (compiler.version !== '5.8.3' || encoder.version !== '4.1.0' || process.versions.electron !== '41.2.1' || !process.versions.chrome || process.platform !== 'win32' || process.arch !== 'x64') throw new AnimationError('animation_environment_version_unsupported', 'Use the verified Windows HoodMagic package with its fixed TypeScript, Electron and FFmpeg components.')
    const executable = bundledVideoTranscoder()
    const [binary, version, fonts] = await Promise.all([
      readFile(executable), encoderVersion(executable),
      Promise.all(ANIMATION_SYSTEM_FONTS.map(async font => ({ ...font, source: 'Windows system font' as const, sha256: createHash('sha256').update(await readFile(join(process.env.WINDIR || 'C:/Windows', 'Fonts', font.fileName))).digest('hex') }))),
    ])
    return freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: compiler.version }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: process.versions.electron, chromium: process.versions.chrome, platform: process.platform, arch: process.arch }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: encoder.version, version, sha256: createHash('sha256').update(binary).digest('hex') }, fonts, libraries: [{ name: 'Canvas2D', version: 'Chromium ' + process.versions.chrome }, { name: 'AnimationContext', version: '1' }] })
  } catch (error) {
    if (error instanceof AnimationError) throw error
    throw new AnimationError('animation_environment_snapshot_unavailable', 'The verified animation components or supported Windows fonts are missing. Check the animation environment before rendering.')
  }
}
