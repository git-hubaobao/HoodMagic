import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { readCreativeChatImageOriginals } from './CreativeChatImageOriginals'

it('reads historical Chat image originals in candidate order and reports missing or changed originals without generation', async () => {
  const root = resolve('../../tmp/legacy-chat-image-originals')
  await mkdir(root, { recursive: true })
  const profile = await mkdtemp(join(root, 'case-')), directory = join(profile, 'image-artifacts')
  await mkdir(directory)
  const createdAt = '2026-11-10T00:00:00Z'
  const artifacts = await Promise.all([0, 1, 2].map(async (outputIndex): Promise<ImageArtifact> => {
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 100 * outputIndex, g: 10, b: 20 } } }).png().toBuffer()
    const id = 'legacy-' + outputIndex, filePath = join(directory, id + '.png')
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    await writeFile(filePath, bytes, { flag: 'wx' })
    return { id, taskId: 'legacy-image', outputId: id, outputIndex, filePath, fileUrl: pathToFileURL(filePath).href,
      mimeType: 'image/png', width: 2, height: 2, sizeBytes: bytes.length, source: 'provider_url', contentHash,
      contentIdentity: 'sha256:' + contentHash, promotions: [], createdAt }
  }))
  const task: ImageTask = { id: 'legacy-image', type: 'image_generation', status: 'succeeded', createdAt, updatedAt: createdAt,
    request: { providerProfileId: 'offline', modelConfigId: 'archived', upstreamModelSnapshot: 'historical', configurationFingerprint: 'opaque',
      prompt: 'Original', count: 3, size: '2x2', quality: 'auto', outputFormat: 'png', origin: { kind: 'chat', workspaceItemId: 'legacy' } },
    result: { artifactIds: artifacts.map(a => a.id).reverse() } }
  const read = () => readCreativeChatImageOriginals({ getVideoToolDataDir: () => profile,
    lookupImageArtifact: async id => artifacts.find(a => a.id === id) }, task)
  expect((await read()).originals.map(item => item.outputIndex)).toEqual([0, 1, 2])
  await unlink(artifacts[0]!.filePath)
  expect((await read()).originals.map(item => item.outputIndex)).toEqual([1, 2])
  await writeFile(artifacts[1]!.filePath, Buffer.alloc(artifacts[1]!.sizeBytes))
  expect((await read()).originals.map(item => item.outputIndex)).toEqual([2])
  expect(JSON.stringify(await read())).not.toContain('filePath')
  artifacts[2]!.taskId = 'wrong-owner'
  expect(await read()).toEqual({ requestedCount: 3, originals: [] })
})
