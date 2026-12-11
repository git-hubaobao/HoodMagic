import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { ProviderChainObjectStorage } from './ProviderChainObjectStorage'
describe('isolated package storage dependency', () => {
  it('checks actual local bytes, rejects real storage and cannot read outside its isolated root', async () => {
    const root = resolve('../../tmp/advanced-chain-storage')
    await mkdir(root, { recursive: true })
    const dir = await mkdtemp(join(root, 'case-'))
    const file = join(dir, 'video.mp4')
    await writeFile(file, 'synthetic')
    const storage = new ProviderChainObjectStorage(dir, join(dir, 'wire.jsonl'))
    const config = {
      ...createDefaultVideoToolData().settings.objectStorage,
      publicDomain: 'https://storage.provider-chain.invalid',
      bucket: 'synthetic',
    }
    const input = { filePath: file, fileName: 'video.mp4', mimeType: 'video/mp4', size: 9 }
    const result = await storage.uploadFile(input, config)
    expect(result.publicUrl).toContain('storage.provider-chain.invalid')
    expect(await storage.headObject(result.key)).toMatchObject({ exists: true, size: 9 })
    await expect(storage.uploadFile(input, { ...config, publicDomain: 'https://real.example.com' })).rejects.toThrow(
      'real_target_forbidden',
    )
    await expect(storage.uploadFile({ ...input, filePath: resolve(dir, '../outside.mp4') }, config)).rejects.toThrow(
      'isolated_file',
    )
    await expect(storage.uploadFile({ ...input, size: 8 }, config)).rejects.toThrow('bytes_changed')
  })
})
