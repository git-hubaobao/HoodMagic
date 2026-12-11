import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bundledVideoTranscoder, resolveVideoPreview } from './videoPreviewProxy'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { createManagedMediaArtifactResolver } from '../media/registerManagedMediaArtifactProtocol'

describe('bundled MOV preview and original identity', () => {
  it('rejects a redirected preview directory before conversion or cache reuse', async () => {
    const root = resolve('../../tmp/advanced-preview')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'junction-')),
      outside = await mkdtemp(join(root, 'outside-')),
      path = join(dir, 'original.mov')
    await writeFile(path, 'original')
    await symlink(outside, join(dir, 'previews'), 'junction')
    await expect(resolveVideoPreview({ filePath: path, mimeType: 'video/quicktime' })).rejects.toThrow(
      'video_preview_directory_invalid',
    )
  })
  it('converts actual MOV with PCM audio, reuses a restart-safe proxy and leaves original export unchanged', async () => {
    const root = resolve('../../tmp/advanced-preview')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'case-')),
      path = join(dir, 'original.mov')
    await promisify(execFile)(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x240:r=24:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv444p',
        '-c:a',
        'pcm_s16le',
        '-shortest',
        path,
      ],
      { windowsHide: true },
    )
    const hash = () => readFile(path).then((bytes) => createHash('sha256').update(bytes).digest('hex'))
    const before = await hash(),
      original = { filePath: path, mimeType: 'video/quicktime' }
    const [preview, concurrent] = await Promise.all([resolveVideoPreview(original), resolveVideoPreview(original)])
    expect(concurrent).toEqual(preview)
    expect(preview.mimeType).toBe('video/mp4')
    expect(preview.filePath).not.toBe(path)
    const facts = await inspectVideoInputFile(preview.filePath, 'Video')
    expect(facts.width).toBe(320)
    expect(facts.height).toBe(240)
    expect(facts.durationSeconds).toBeCloseTo(1)
    const firstStat = await stat(preview.filePath)
    expect(await resolveVideoPreview(original)).toEqual(preview)
    expect((await stat(preview.filePath)).mtimeMs).toBe(firstStat.mtimeMs)
    const exportResolver = createManagedMediaArtifactResolver({
      resolveVideoArtifact: async () => original,
      resolveFallbackArtifact: async () => undefined,
    })
    expect(await exportResolver('original')).toEqual(original)
    expect(await hash()).toBe(before)
  }, 20000)
  it('does not overwrite an undecodable original and can retry preview locally', async () => {
    const root = resolve('../../tmp/advanced-preview')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'invalid-')),
      path = join(dir, 'bad.mov')
    await writeFile(path, 'invalid MOV')
    await expect(resolveVideoPreview({ filePath: path, mimeType: 'video/quicktime' })).rejects.toThrow(
      'video_preview_failed',
    )
    expect(await readFile(path, 'utf8')).toBe('invalid MOV')
  })
})
