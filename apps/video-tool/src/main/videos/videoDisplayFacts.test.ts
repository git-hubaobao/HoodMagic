import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import { VideoArtifactMaterializer } from '../features/generation/video/VideoArtifactMaterializer'
import { inspectVideoDisplayFacts } from './videoDisplayFacts'
import { bundledVideoTranscoder } from './videoPreviewProxy'

const exec = promisify(execFile)
describe('managed output video display facts', () => {
  it('decodes MP4, MOV rotation, anamorphic pixels and WebM with the bundled Windows decoder', async () => {
    const root = resolve('../../tmp/video-display-facts')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'case-'))
    const original = join(directory, 'portrait.mp4')
    await exec(
      bundledVideoTranscoder(),
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=192x256:r=24:d=0.1', '-c:v', 'libx264', original],
      { windowsHide: true },
    )
    const rotated = join(directory, 'rotated.mov')
    await exec(
      bundledVideoTranscoder(),
      ['-v', 'error', '-i', original, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', rotated],
      { windowsHide: true },
    )
    const anamorphic = join(directory, 'anamorphic.mp4')
    await exec(
      bundledVideoTranscoder(),
      ['-v', 'error', '-i', original, '-vf', 'setsar=2/1', '-c:v', 'libx264', anamorphic],
      { windowsHide: true },
    )
    const webm = join(directory, 'square.webm')
    await exec(
      bundledVideoTranscoder(),
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=256x256:r=24:d=0.1', '-c:v', 'libvpx', webm],
      { windowsHide: true },
    )
    const hevc = join(directory, 'hevc.mp4')
    await exec(
      bundledVideoTranscoder(),
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=144x256:r=24:d=0.1',
        '-c:v',
        'libx265',
        '-x265-params',
        'pools=1:frame-threads=1',
        hevc,
      ],
      { windowsHide: true },
    )
    for (const [path, width, height] of [
      [original, 192, 256],
      [rotated, 256, 192],
      [anamorphic, 384, 256],
      [webm, 256, 256],
      [hevc, 144, 256],
    ] as const) {
      const hash = createHash('sha256')
        .update(await readFile(path))
        .digest('hex')
      expect(await inspectVideoDisplayFacts(path, hash)).toEqual({ displayWidth: width, displayHeight: height })
      const cache = join(directory, 'display-facts-v1', `${hash}.json`)
      const first = await stat(cache)
      expect(await inspectVideoDisplayFacts(path, hash)).toEqual({ displayWidth: width, displayHeight: height })
      expect((await stat(cache)).mtimeMs).toBe(first.mtimeMs)
      vi.resetModules()
      const restarted = await import('./videoDisplayFacts')
      expect(await restarted.inspectVideoDisplayFacts(path, hash)).toEqual({
        displayWidth: width,
        displayHeight: height,
      })
      expect((await stat(cache)).mtimeMs).toBe(first.mtimeMs)
      expect(
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ).toBe(hash)
    }
    const materializer = new VideoArtifactMaterializer({
      directory,
      resultStore: {
        persist: async (id) => {
          const filePath = join(directory, `${id}.mp4`)
          await copyFile(original, filePath)
          return { filePath, fileUrl: `hoodmagic-media://artifact/${id}` }
        },
      },
    })
    const createdAt = '2026-09-22T00:00:00.000Z'
    const run = createAcceptedGenerationRun(
      {
        type: 'start_generation',
        commandId: 'display-command',
        workflowId: 'display-workflow',
        nodeId: 'display-node',
        mediaKind: 'video',
        inputSnapshot: { prompt: 'fixture', references: [] },
        configurationSnapshot: {},
        submittedBy: 'user',
        expectedNodeRevision: 0,
      },
      1,
      { clock: { now: () => createdAt }, ids: { nextId: () => 'display-run' } },
    )
    const artifact = await materializer.materialize({
      artifactId: 'display-artifact',
      run,
      outputUrl: 'https://fixture.example.test/video.mp4',
      createdAt,
    })
    expect(artifact.metadata).toMatchObject({
      displayWidth: 192,
      displayHeight: 256,
      videoInputMediaFacts: { width: 192, height: 256 },
    })
    const historic = { ...artifact, metadata: {} }
    const restartedMaterializer = new VideoArtifactMaterializer({ directory })
    const recovered = await restartedMaterializer.projectDisplayFacts(historic)
    expect(recovered.metadata).toMatchObject({ displayWidth: 192, displayHeight: 256, mediaFactsState: 'ready', videoInputMediaFacts: { durationSeconds: expect.any(Number) } })
    expect(historic.metadata).toEqual({})
    expect(recovered.contentIdentity).toBe(artifact.contentIdentity)
    expect(recovered.locator).toEqual(artifact.locator)
    const invalid = join(directory, 'broken.mp4')
    await writeFile(invalid, 'not video')
    expect(await inspectVideoDisplayFacts(invalid, 'a'.repeat(64))).toBeUndefined()
    expect(await readFile(invalid, 'utf8')).toBe('not video')
  }, 30000)
})
