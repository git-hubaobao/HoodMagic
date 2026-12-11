import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { ImageArtifactStore } from './imageArtifactStore'
import { MAX_IMAGE_DECODED_PIXELS, validateImageBinary } from './validateImageBinary'

it('measures current local decode, trusted reuse, fresh read and persistence without network', async () => {
  const root = fileURLToPath(new URL('../../../../../', import.meta.url))
  const temporaryRoot = join(root, 'tmp')
  const output = join(root, 'output', 'image-parameter-control-optimization')
  await mkdir(temporaryRoot, { recursive: true })
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'image-processing-performance-'))
  const records: Record<string, unknown>[] = []
  expect(MAX_IMAGE_DECODED_PIXELS).toBe(20_000_000)
  for (const [name, width, height] of [
    ['2K', 1536, 2048],
    ['4K-square', 2160, 2160],
    ['4K-landscape', 3840, 2160],
    ['decoded-pixel-safety-boundary', 5000, 4000],
  ] as const) {
    const bytes = await sharp({ create: { width, height, channels: 3, background: '#123456' } })
      .png()
      .toBuffer()
    const start = performance.now()
    const validated = await validateImageBinary(bytes)
    const decoded = performance.now()
    const reused = await validateImageBinary(validated.bytes)
    const cached = performance.now()
    expect(reused.bytes).toBe(validated.bytes)
    const fresh = await validateImageBinary(Buffer.from(bytes))
    const reread = performance.now()
    expect(fresh.bytes).not.toBe(validated.bytes)
    const artifact = await new ImageArtifactStore({ directory }).persist(name, 0, { b64Json: bytes.toString('base64') })
    const persisted = performance.now()
    expect(await readFile(artifact.filePath)).toEqual(bytes)
    records.push({
      name,
      width,
      height,
      bytes: bytes.byteLength,
      decodeMs: decoded - start,
      trustedIdentityReuseMs: cached - decoded,
      freshBytesDecodeMs: reread - cached,
      decodeAndPersistenceMs: persisted - reread,
      networkWaitMs: 0,
      result: 'Passed',
    })
  }
  const start = performance.now()
  await expect(validateImageBinary(Buffer.from('corrupt image bytes'))).rejects.toMatchObject({
    code: 'invalid_image_binary',
  })
  records.push({ name: 'corrupt', rejectionMs: performance.now() - start, result: 'Passed', networkWaitMs: 0 })
  const oversized = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()
  await expect(validateImageBinary(oversized)).rejects.toMatchObject({ code: 'image_pixel_limit_exceeded' })
  await writeFile(
    join(output, 'image-processing-performance.json'),
    JSON.stringify(
      {
        measuredAt: new Date().toISOString(),
        source: 'local synthetic images',
        scope:
          'Current implementation only; no pre-change timing baseline. Timings are observations, not guarantees. decodeAndPersistenceMs includes full decode and durable file write; network absent.',
        reuseBoundary:
          'Same Main-owned Uint8Array identity with unchanged SHA-256. New reads and mutations decode again; byte, pixel and MIME limits still apply.',
        records,
      },
      null,
      2,
    ),
  )
}, 30000)
