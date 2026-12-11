import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateImageWithImage2 } from '@hoodmagic/provider-adapters'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { ImageArtifactStore } from './imageArtifactStore'
import type { ImageOutputContract } from './imageOutputContract'

const temporaryRoot = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))

describe('image2 decoded output format integration', () => {
  it.each(['jpeg', 'webp'] as const)(
    'saves genuine %s or differing PNG bytes without coercion',
    async (outputFormat) => {
      for (const actualFormat of [outputFormat, 'png'] as const) {
        await mkdir(temporaryRoot, { recursive: true })
        const directory = await mkdtemp(join(temporaryRoot, 'image-format-'))
        try {
          const bytes = await sharp({ create: { width: 1536, height: 2048, channels: 4, background: '#2468ac' } })
            .toFormat(actualFormat)
            .toBuffer()
          const fetch = vi.fn(async (_input, init) => {
            expect(JSON.parse(String(init?.body))).toMatchObject({ size: '1536x2048', output_format: outputFormat })
            return new Response(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          })
          const result = await generateImageWithImage2(
            {
              provider: { baseUrl: 'https://image.example.test', apiKey: 'synthetic-only' },
              model: 'gpt-image-2',
              prompt: 'fixture',
              size: '1536x2048',
              outputFormat,
            },
            { fetch },
          )
          const b64Json = result.images[0]?.b64Json
          if (!b64Json) throw new Error('Expected base64 fixture')
          const contract: ImageOutputContract = {
            kind: 'fixed',
            mode: 'generation',
            expected: { width: 1536, height: 2048 },
            expectedFormat: outputFormat,
          }
          const persisted = new ImageArtifactStore({ directory }).persist('format-task', 0, { b64Json }, contract)
          const artifact = await persisted
          expect(artifact).toMatchObject({ width: 1536, height: 2048, mimeType: `image/${actualFormat}` })
          expect(await readFile(artifact.filePath)).toEqual(bytes)
          expect(await readdir(directory)).toHaveLength(1)
          expect(fetch).toHaveBeenCalledTimes(1)
        } finally {
          await rm(directory, { recursive: true, force: true })
        }
      }
    },
  )
})
