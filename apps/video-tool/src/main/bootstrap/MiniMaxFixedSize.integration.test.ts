import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateMiniMaxImage } from '@hoodmagic/provider-adapters'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { freezeImageOutputContractForPersistence, imageOutputWarnings } from '../images/imageOutputContract'

const temporaryRoot = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))

describe('MiniMax fixed-pixel protocol to Main artifact integration', () => {
  it.each(['image-01', 'configured-image-alias'])(
    'persists exact 1024x576 for %s under documented field precedence',
    async (model) => {
      await mkdir(temporaryRoot, { recursive: true })
      const directory = await mkdtemp(join(temporaryRoot, 'minimax-fixed-size-'))
      try {
        const fetch = vi.fn(async (_input, init) => {
          const body = JSON.parse(String(init?.body))
          expect(body).not.toHaveProperty('aspect_ratio')
          expect(body).toMatchObject({ model, width: 1024, height: 576 })
          // A server implementing the documented precedence would ignore explicit pixels
          // if the old conflicting aspect_ratio field was still present.
          const width = body.aspect_ratio ? 1280 : body.width
          const height = body.aspect_ratio ? 720 : body.height
          const png = await sharp({ create: { width, height, channels: 4, background: '#2468ac' } })
            .png()
            .toBuffer()
          return new Response(
            JSON.stringify({ base_resp: { status_code: 0 }, data: { image_base64: [png.toString('base64')] } }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        })
        const result = await generateMiniMaxImage(
          {
            provider: { baseUrl: 'https://minimax.example.test', apiKey: 'synthetic-only' },
            model,
            prompt: 'local fixture',
            size: '1024x576',
            n: 1,
            responseFormat: 'b64_json',
          },
          { fetch },
        )
        expect(result.requestSummary).toMatchObject({ size: '1024x576', httpStatus: 200 })
        const b64Json = result.images[0]?.b64Json
        if (!b64Json) throw new Error('Expected generated base64 fixture')
        const contract = freezeImageOutputContractForPersistence({ request: { size: '1024x576' } } as never)
        const store = new ImageArtifactStore({ directory })
        const artifact = await store.persist('minimax-task', 0, { b64Json }, contract)
        expect(artifact).toMatchObject({ width: 1024, height: 576, mimeType: 'image/png' })
        const files = await readdir(directory)
        expect(files).toHaveLength(1)
        const file = files[0]
        if (!file) throw new Error('Expected persisted image file')
        expect(await sharp(await readFile(join(directory, file))).metadata()).toMatchObject({
          width: 1024,
          height: 576,
        })
        expect(fetch).toHaveBeenCalledTimes(1)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it('saves a safe ratio-default result unchanged and reports its request deviation without retry', async () => {
    await mkdir(temporaryRoot, { recursive: true })
    const directory = await mkdtemp(join(temporaryRoot, 'minimax-fixed-reject-'))
    try {
      const png = await sharp({ create: { width: 1280, height: 720, channels: 4, background: '#2468ac' } })
        .png()
        .toBuffer()
      const fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({ base_resp: { status_code: 0 }, data: { image_base64: [png.toString('base64')] } }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
      )
      const result = await generateMiniMaxImage(
        {
          provider: { baseUrl: 'https://minimax.example.test', apiKey: 'synthetic-only' },
          model: 'image-01',
          prompt: 'fixture',
          size: '1024x576',
        },
        { fetch },
      )
      const b64Json = result.images[0]?.b64Json
      if (!b64Json) throw new Error('Expected generated base64 fixture')
      const contract = freezeImageOutputContractForPersistence({ request: { size: '1024x576' } } as never)
      const artifact = await new ImageArtifactStore({ directory }).persist('minimax-task', 0, { b64Json }, contract)
      expect(artifact).toMatchObject({ width: 1280, height: 720, mimeType: 'image/png' })
      expect(await readFile(artifact.filePath)).toEqual(png)
      expect(imageOutputWarnings(contract, artifact, 0)).toEqual([
        expect.objectContaining({
          code: 'image_output_size_mismatch',
          outputIndex: 0,
          outputSize: { expectedWidth: 1024, expectedHeight: 576, actualWidth: 1280, actualHeight: 720 },
        }),
      ])
      expect(await readdir(directory)).toHaveLength(1)
      expect(fetch).toHaveBeenCalledTimes(1)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
