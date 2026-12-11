import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import { ImageArtifactStore } from './imageArtifactStore'
import { freezeImageOutputContract } from './imageOutputContract'

const projectTemporaryRoot = fileURLToPath(new URL('../../../../../tmp/', import.meta.url))

type ImageOutputFixtureDimensions = Readonly<{
  width: number
  height: number
}>

const requestedPortrait2k: ImageOutputFixtureDimensions = Object.freeze({ width: 1536, height: 2048 })
const returnedLandscapeMismatch: ImageOutputFixtureDimensions = Object.freeze({ width: 1536, height: 1024 })
const returnedPortraitInsufficient: ImageOutputFixtureDimensions = Object.freeze({ width: 768, height: 1024 })

const createDecodablePngFixture = async ({ width, height }: ImageOutputFixtureDimensions): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 14, g: 70, b: 105, alpha: 1 },
    },
  })
    .png()
    .toBuffer()

const createTemporaryArtifactDirectory = async (): Promise<string> => {
  await mkdir(projectTemporaryRoot, { recursive: true })
  return mkdtemp(join(projectTemporaryRoot, 'image-output-contract-regression-'))
}

describe('image output contract regression fixture', () => {
  it('reproduces the old success path for a complete but wrongly sized provider PNG', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const png = await createDecodablePngFixture(returnedLandscapeMismatch)
      const store = new ImageArtifactStore({ directory })

      const artifact = await store.persist('image-task-portrait-2k', 0, {
        b64Json: png.toString('base64'),
      })

      expect(artifact).toMatchObject({
        width: 1536,
        height: 1024,
        mimeType: 'image/png',
        source: 'provider_base64',
      })
      expect(await readdir(directory)).toHaveLength(1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it.each([
    ['a landscape result', returnedLandscapeMismatch],
    ['a same-ratio result with insufficient pixels', returnedPortraitInsufficient],
  ] as const)('saves original bytes of %s for a requested 1536x2048 output', async (_name, actual) => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const png = await createDecodablePngFixture(actual)
      const store = new ImageArtifactStore({ directory })
      const fixedPortraitContract = freezeImageOutputContract({
        request: {
          size: '1536x2048',
          editMode: undefined,
        },
      } as never)

      const error = await store
        .persist('image-task-portrait-2k', 0, { b64Json: png.toString('base64') }, fixedPortraitContract)
        .catch((value) => value)

      expect(error).toMatchObject(actual)
      expect(await readFile(error.filePath)).toEqual(png)
      expect(await readdir(directory)).toHaveLength(1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('saves a decoded provider URL response with actual dimensions', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const png = await createDecodablePngFixture(returnedLandscapeMismatch)
      const download = vi.fn(async () => ({
        bytes: png,
        finalUrl: 'https://provider.example.test/private-result.png',
      }))
      const store = new ImageArtifactStore({ directory, download })
      const fixedPortraitContract = freezeImageOutputContract({
        request: {
          size: '1536x2048',
          editMode: undefined,
        },
      } as never)

      const error = await store
        .persist(
          'image-task-portrait-2k',
          0,
          { url: 'https://provider.example.test/private-result.png' },
          fixedPortraitContract,
        )
        .catch((value) => value)

      expect(download).toHaveBeenCalledWith('https://provider.example.test/private-result.png', {
        maxBytes: 50 * 1024 * 1024,
      })
      expect(error).toMatchObject(returnedLandscapeMismatch)
      expect(await readFile(error.filePath)).toEqual(png)
      expect(JSON.stringify(error)).not.toContain('provider.example.test')
      expect(await readdir(directory)).toHaveLength(1)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  it('accepts an exactly sized decoded PNG', async () => {
    const directory = await createTemporaryArtifactDirectory()
    try {
      const png = await createDecodablePngFixture(requestedPortrait2k)
      const store = new ImageArtifactStore({ directory })
      const fixedPortraitContract = freezeImageOutputContract({
        request: {
          size: '1536x2048',
          editMode: undefined,
        },
      } as never)

      await expect(
        store.persist('image-task-portrait-2k', 0, { b64Json: png.toString('base64') }, fixedPortraitContract),
      ).resolves.toMatchObject({
        width: 1536,
        height: 2048,
      })
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})
