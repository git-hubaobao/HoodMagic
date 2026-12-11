import { createHash } from 'node:crypto'
import { readFile, readdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createThirdPartyImageReferenceUpload } from './ThirdPartyImageReferenceUpload'

const directory = resolve(process.cwd(), '../../tmp/third-party-image-reference-test')
const config: ObjectStorageConfig = { enabled: true, vendor: 'aliyun-oss', authMode: 'sts', credentialRefreshBeforeExpireSeconds: 300, region: 'oss-cn-beijing', endpoint: 'oss-cn-beijing.aliyuncs.com', bucket: 'fixture', keyPrefix: 'fixtures', publicDomain: 'https://cdn.example.com', generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false }
const references = ['first', 'second'].map(value => ({ source: 'staged_file' as const, referenceId: value, name: 'private.png', mimeType: 'image/png', bytes: Buffer.from(value), size: value.length }))
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })
describe('Main third-party image references through existing public object storage', () => {
  it('uploads verified bytes in reference order and removes transient local copies', async () => {
    const contents: string[] = []
    const storage = { headObject: vi.fn(async () => ({ exists: false })), uploadFile: vi.fn(async input => {
      contents.push((await readFile(input.filePath)).toString())
      return { vendor: config.vendor, bucket: config.bucket, key: input.objectKey, publicUrl: `https://cdn.example.com/${input.objectKey}`, url: '', size: input.size, mimeType: input.mimeType }
    }) }
    const urls = await createThirdPartyImageReferenceUpload({ directory: () => directory, config: async () => config, storage })(references)
    expect(contents).toEqual(['first', 'second'])
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain(createHash('sha256').update('first').digest('hex'))
    expect(await readdir(directory)).toEqual([])
    expect(JSON.stringify(storage.uploadFile.mock.calls)).not.toContain('private.png')
  })
  it('reuses matching objects, refuses identity mismatch, and never switches storage connections', async () => {
    const headObject = vi.fn(async () => ({ exists: true, size: 5, contentHash: createHash('sha256').update('first').digest('hex') }))
    const uploadFile = vi.fn()
    const upload = createThirdPartyImageReferenceUpload({ directory: () => directory, config: async () => config, storage: { headObject, uploadFile } })
    expect(await upload([references[0]!])).toHaveLength(1)
    await expect(upload([references[1]!])).rejects.toMatchObject({ code: 'image_reference_content_invalid' })
    expect(uploadFile).not.toHaveBeenCalled()
  })
  it('blocks missing object storage before any network or generation submission', async () => {
    const storage = { headObject: vi.fn(), uploadFile: vi.fn() }
    await expect(createThirdPartyImageReferenceUpload({ directory: () => directory, config: async () => ({ ...config, enabled: false }), storage })(references)).rejects.toMatchObject({ code: 'image_reference_storage_unavailable' })
    expect(storage.headObject).not.toHaveBeenCalled()
    expect(storage.uploadFile).not.toHaveBeenCalled()
  })
})
