import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { dialog } from 'electron'
import { ZipFile } from 'yazl'
import type { DirectorExportRequest, DirectorScene } from '../../../shared/workbench/director'
import { directorKeyframeName } from '../../../shared/workbench/directorTrajectory'
import { DirectorInputError, parseDirectorExportRequest } from '../../../shared/workbench/directorValidation'
import { exportWorkbenchOriginal } from '../library/WorkbenchOriginalExport'
import { freezeDirectorRender } from './DirectorSnapshots'
import type { DirectorRenderExecution } from './DirectorRenderPipeline'

/** Frozen, time-ordered PNG set. The native dialog supplies the destination;
 * the atomic original exporter prevents partial ZIPs and live-data overwrite. */
export async function exportDirectorKeyframeSet(input: Readonly<{
  scene: DirectorScene; request: DirectorExportRequest; render: DirectorRenderExecution
  dataDirectory: string; signal: AbortSignal
  chooseTarget?: (name: string) => Promise<string | undefined>
}>): Promise<{ cancelled: boolean; count: number }> {
  const request = parseDirectorExportRequest(input.request)
  if (request.kind !== 'image' || request.trajectory) throw new DirectorInputError('director_export_spec_invalid', 'Keyframe sets contain clean still images.')
  const base = freezeDirectorRender(input.scene, request)
  const camera = base.scene.cameras.find((item) => item.id === base.cameraId)!
  const keys = camera.keyframes.filter((key) => key.frame >= base.firstFrame && key.frame <= base.lastFrame).sort((a, b) => a.frame - b.frame)
  if (!keys.length) throw new DirectorInputError('director_keyframes_missing', 'This shot has no recorded camera keyframes.')
  const name = 'camera-keyframes-r' + base.sceneRevision + '.zip'
  const target = input.chooseTarget ? await input.chooseTarget(name) : await dialog.showSaveDialog({ title: 'Export camera keyframe PNGs', defaultPath: name, filters: [{ name: 'Keyframe PNG set', extensions: ['zip'] }] }).then((result) => result.canceled ? undefined : result.filePath)
  if (!target) return { cancelled: true, count: 0 }
  input.signal.throwIfAborted()
  const stage = join(input.dataDirectory, 'director-keyframe-stages', randomUUID())
  await mkdir(stage, { recursive: true })
  try {
    const originals: { path: string; name: string; frame: number }[] = []
    for (const key of keys) {
      input.signal.throwIfAborted()
      const directory = join(stage, String(key.frame)); await mkdir(directory)
      const rendered = await input.render({ ...base, imageFrame: key.frame }, directory, input.signal, async () => {})
      originals.push({ path: rendered.originalPath, name: directorKeyframeName(key.frame, base.scene.timeline.fps), frame: key.frame })
    }
    const zip = new ZipFile(), archive = join(stage, 'keyframes.zip')
    const written = pipeline(zip.outputStream, createWriteStream(archive, { flags: 'wx' }), { signal: input.signal })
    for (const original of originals) zip.addFile(original.path, original.name)
    zip.addBuffer(Buffer.from(JSON.stringify({ version: 1, sceneId: base.sceneId, revision: base.sceneRevision, sceneHash: base.sceneHash, shotId: base.shotId, fps: base.scene.timeline.fps, width: base.width, height: base.height, frames: originals.map(({ name, frame }) => ({ name, frame, seconds: frame / base.scene.timeline.fps })) }, null, 2)), 'frames.json')
    zip.end(); await written
    await exportWorkbenchOriginal({ source: { filePath: archive }, targetPath: target, dataDirectory: input.dataDirectory, fetchImpl: fetch, signal: input.signal })
    return { cancelled: false, count: originals.length }
  } finally { await rm(stage, { recursive: true, force: true }) }
}
