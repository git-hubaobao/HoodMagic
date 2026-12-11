import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService, type EditProjectAsset } from './EditProjectService'

const ffmpeg = (args: string[]) => promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-v', 'error', ...args], {
  windowsHide: true, encoding: 'buffer', maxBuffer: 2_000_000,
})

describe.skipIf(process.platform !== 'win32')('independent project: Windows local media export', () => {
  it('exports the frozen reordered and trimmed revision, with real mixed audio, and cannot overwrite an existing file', async () => {
    const temp = resolve('../../tmp'), output = resolve('../../output')
    await Promise.all([mkdir(temp, { recursive: true }), mkdir(output, { recursive: true })])
    const directory = await mkdtemp(join(temp, 'edit-project-media-'))
    const results = await mkdtemp(join(output, 'edit-project-media-'))
    const inputs = new Map<string, { path: string; asset: EditProjectAsset }>()
    for (const [id, color, hz] of [['red', 'red', 440], ['blue', 'blue', 880]] as const) {
      const path = join(directory, `${id}.mp4`)
      await ffmpeg(['-f', 'lavfi', '-i', `color=${color}:s=64x36:r=20:d=1`, '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`,
        '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', path])
      inputs.set(id, { path, asset: { kind: 'video', source: { nodeId: `source-${id}`, assetId: id, durationMs: 1000,
        contentHash: createHash('sha256').update(await readFile(path)).digest('hex') } } })
    }
    const service = new EditProjectService(directory, new WorkflowRepository({ dataDirectory: directory }), undefined, async id => inputs.get(id)!.asset)
    const project = await service.create({ operationId: 'new-film', name: 'Local fixture' })
    const edit = async (request: Parameters<typeof service.apply>[0]) => (await service.apply(request)).project
    const base = { editProjectId: project.id }
    const first = await edit({ ...base, operationId: 'first', expectedRevision: 0, type: 'appendAsset', assetId: 'red' })
    const second = await edit({ ...base, operationId: 'second', expectedRevision: first.revision, type: 'appendAsset', assetId: 'blue' })
    const [red, blue] = second.sequence.tracks[0]!.clips
    const reordered = await edit({ ...base, operationId: 'reordered', expectedRevision: second.revision, type: 'reorder', clipIds: [blue!.id, red!.id] })
    const trimmed = await edit({ ...base, operationId: 'trimmed', expectedRevision: reordered.revision, type: 'patch', edits: [{ clipId: red!.id, inMs: 500 }] })
    const destination = join(results, 'video.mp4')
    const media = new EditProjectMedia(service, join(directory, 'render'), async (_project, source) => {
      const input = inputs.get(source.assetId)
      if (source.contentHash === input?.asset.source.contentHash) return { filePath: input.path, url: `hoodmagic-test://original/${source.assetId}` }
      return undefined
    }, async () => destination)
    expect(await media.playback({ ...base, expectedRevision: trimmed.revision })).toEqual({ sources: [
      { clipId: blue!.id, url: 'hoodmagic-test://original/blue' }, { clipId: red!.id, url: 'hoodmagic-test://original/red' },
    ] })
    const exportRequest = { ...base, expectedRevision: trimmed.revision, width: 64, height: 36, frameRate: { numerator: 20, denominator: 1 } }
    await expect(media.export({ ...exportRequest, expectedRevision: second.revision })).rejects.toThrow('revision_conflict')
    expect(await media.export(exportRequest)).toEqual({ cancelled: false, revision: trimmed.revision, fileName: 'video.mp4' })
    expect(inspectMp4Video(await readFile(destination))).toMatchObject({ frameCount: 30, durationSeconds: 1.5, hasAudio: true })
    const { stdout: pixels } = await ffmpeg(['-i', destination, '-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
    const center = (frame: number) => pixels.subarray(frame * 64 * 36 * 3 + (18 * 64 + 32) * 3)
    expect(center(0)[2]).toBeGreaterThan(200)
    expect(center(23)[0]).toBeGreaterThan(200)
    const { stdout: pcm } = await ffmpeg(['-i', destination, '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', 'pipe:1'])
    const energy = (from: number, hz: number) => {
      let real = 0, imaginary = 0
      for (let i = 0; i < 2400; i += 1) {
        const value = pcm.readInt16LE((from + i) * 2), angle = (i * 2 * Math.PI * hz) / 48_000
        real += value * Math.cos(angle); imaginary += value * Math.sin(angle)
      }
      return Math.hypot(real, imaginary)
    }
    expect(energy(12_000, 880)).toBeGreaterThan(10 * energy(12_000, 440))
    expect(energy(54_000, 440)).toBeGreaterThan(10 * energy(54_000, 880))
    const existing = join(results, 'keep-existing.mp4')
    await writeFile(existing, 'user bytes')
    const noOverwrite = new EditProjectMedia(service, join(directory, 'render'), async (_project, source) => ({ filePath: inputs.get(source.assetId)!.path }), async () => existing)
    await expect(noOverwrite.export(exportRequest)).rejects.toThrow()
    expect(await readFile(existing, 'utf8')).toBe('user bytes')
  }, 30_000)
})
