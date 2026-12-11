import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { describe, it, expect, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { VideoDocumentService } from './VideoDocumentService'
import { prepareVideoAttachments } from '../features/generation/video/VideoOperationAttachments'
import type { VideoGenerationRequest } from '@hoodmagic/video-core'

async function setup(extension = '.txt', bytes = Buffer.from('视频参考说明')) {
  const root = resolve('../../tmp/advanced-documents')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'case-'))
  const source = join(dir, `selected${extension}`)
  await writeFile(source, bytes)
  const options = {
    directory: join(dir, 'managed'),
    dialog: { showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [source] })) },
    readData: async () => createDefaultVideoToolData(),
    storage: {
      uploadFile: vi.fn(async () => ({
        vendor: 'aliyun-oss' as const,
        bucket: 'test',
        url: 'https://media.example.test/reference' + extension,
        publicUrl: 'https://media.example.test/reference' + extension,
        size: bytes.length,
        key: 'reference' + extension,
        mimeType: 'text/plain',
      })),
    },
  }
  return { options, service: new VideoDocumentService(options), source }
}
const request: VideoGenerationRequest = {
  provider: 'bailian',
  model: 'wan3.0-video',
  modelConfigId: 'wan-model',
  mode: 'reference',
  prompt: '按文档制作',
  content: [],
  ratio: '16:9',
  resolution: '720p',
  duration: 5,
  generateAudio: false,
}
describe('Wan document/link Main preparation', () => {
  it('imports independently from images, restores identity, then resolves into the production attachment preparer', async () => {
    const { options, service, source } = await setup()
    const result = await service.import()
    expect(result.document).toMatchObject({ name: 'selected.txt' })
    expect(JSON.stringify(result)).not.toContain(source)
    await writeFile(source, 'the original user file may change after import')
    const restarted = new VideoDocumentService(options)
    const prepared = await prepareVideoAttachments(
      { ...request, attachments: [{ kind: 'document_asset', assetId: result.document!.assetId }] },
      'original-connection',
      restarted.resolve,
    )
    expect(prepared.providerAttachments).toEqual([{ type: 'file', url: 'https://media.example.test/reference.txt' }])
    expect(options.storage.uploadFile.mock.calls).toHaveLength(1)
    expect(prepared.attachments).toEqual([{ kind: 'document_asset', assetId: result.document!.assetId }])
  })
  it('accepts public link without upload, rejects file/link combination and forged native attachments', async () => {
    const { service, options } = await setup()
    expect(
      (
        await prepareVideoAttachments(
          { ...request, attachments: [{ kind: 'web_link', url: 'https://example.com/story' }] },
          'connection',
          service.resolve,
        )
      ).providerAttachments,
    ).toEqual([{ type: 'link', url: 'https://example.com/story' }])
    await expect(
      prepareVideoAttachments(
        {
          ...request,
          attachments: [
            { kind: 'web_link', url: 'https://example.com' },
            { kind: 'document_asset', assetId: 'x' },
          ],
        },
        'connection',
        service.resolve,
      ),
    ).rejects.toThrow()
    await expect(
      prepareVideoAttachments(
        { ...request, providerAttachments: [{ type: 'file', url: 'https://example.com/forged.pdf' }] },
        'connection',
        service.resolve,
      ),
    ).rejects.toThrow()
    await expect(
      service.resolve({
        attachments: [{ kind: 'web_link', url: 'http://127.0.0.1/private' }],
        modelConfigId: 'wan',
        providerConnectionId: 'connection',
      }),
    ).rejects.toThrow()
    expect(options.storage.uploadFile).not.toHaveBeenCalled()
  })
  it('verifies actual PDF page count before import/upload', async () => {
    const pdf = await PDFDocument.create()
    for (let n = 0; n < 51; n++) pdf.addPage()
    const { service, options } = await setup('.pdf', Buffer.from(await pdf.save()))
    await expect(service.import()).rejects.toThrow('50')
    expect(options.storage.uploadFile).not.toHaveBeenCalled()
  })
  it('rejects changed managed bytes after restart', async () => {
    const { service, options } = await setup()
    const result = await service.import()
    await writeFile(join(options.directory, `${result.document!.assetId}.txt`), 'tampered')
    await expect(
      new VideoDocumentService(options).resolve({
        attachments: [{ kind: 'document_asset', assetId: result.document!.assetId }],
        modelConfigId: 'wan',
        providerConnectionId: 'connection',
      }),
    ).rejects.toThrow('变化')
    expect(options.storage.uploadFile).not.toHaveBeenCalled()
  })
})
