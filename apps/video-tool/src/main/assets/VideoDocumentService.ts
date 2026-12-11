import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import type { BrowserWindow, Dialog, OpenDialogOptions } from 'electron'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import type { VideoToolData } from '@hoodmagic/storage'
import type { ObjectStorageService } from '../services/objectStorage/objectStorageService'
import type { VideoAttachmentResolver } from '../features/generation/video/VideoOperationAttachments'
import { safeVideoGenerationTransportUrl } from '../features/generation/video/VideoGenerationReferenceTransport'
import { publishPreparedProjectFile } from '../workbench/projects/PreparedProjectFiles'

const maxBytes = 100 * 1024 * 1024
const extensions = new Set(['.pdf', '.txt', '.md'])
const validId = (value: string) => /^[a-f0-9-]{36}$/u.test(value)
type DocumentRecord = { assetId: string; name: string; extension: string; contentHash: string; size: number }
export class VideoDocumentService {
  constructor(
    private readonly options: {
      directory: string
      dialog: Pick<Dialog, 'showOpenDialog'>
      readData(): Promise<VideoToolData>
      storage: Pick<ObjectStorageService, 'uploadFile'>
    },
  ) {}
  async import(owner?: BrowserWindow): Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }> {
    const options: OpenDialogOptions = {
      title: '选择视频操作参考文件',
      properties: ['openFile'],
      filters: [{ name: '文档（PDF 最多 50 页）', extensions: ['pdf', 'txt', 'md'] }],
    }
    const selected = owner
      ? await this.options.dialog.showOpenDialog(owner, options)
      : await this.options.dialog.showOpenDialog(options)
    if (selected.canceled || !selected.filePaths[0]) return { cancelled: true }
    const path = selected.filePaths[0],
      extension = extname(path).toLowerCase()
    if (!extensions.has(extension)) throw new Error('当前已接入 PDF、TXT 和 Markdown 文件。')
    const bytes = await readBoundedRegularFile(path, maxBytes)
    await this.validate(bytes, extension)
    const record: DocumentRecord = {
      assetId: randomUUID(),
      name: basename(path),
      extension,
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    }
    await mkdir(this.options.directory, { recursive: true })
    await writeFile(join(this.options.directory, `${record.assetId}${extension}`), bytes, { flag: 'wx' })
    await writeFile(join(this.options.directory, `${record.assetId}.json`), JSON.stringify(record), { flag: 'wx' })
    return { cancelled: false, document: { assetId: record.assetId, name: record.name } }
  }
  /** Main-only archive access. The native file identity is resolved and verified, never supplied by Renderer. */
  async original(assetId: string): Promise<{ record: DocumentRecord; filePath: string }> {
    if (!validId(assetId)) throw new Error('文件附件不可用。')
    const raw = JSON.parse((await readBoundedRegularFile(join(this.options.directory, `${assetId}.json`), 16_384)).toString('utf8')) as DocumentRecord
    if (raw.assetId !== assetId || !extensions.has(raw.extension) || !/^[a-f0-9]{64}$/u.test(raw.contentHash) || typeof raw.name !== 'string' || !Number.isSafeInteger(raw.size) || raw.size < 1 || raw.size > maxBytes) throw new Error('文件附件不可用。')
    const filePath = join(this.options.directory, `${assetId}${raw.extension}`), bytes = await readBoundedRegularFile(filePath, maxBytes)
    if (bytes.length !== raw.size || createHash('sha256').update(bytes).digest('hex') !== raw.contentHash) throw new Error('文件附件已变化，请重新导入。')
    await this.validate(bytes, raw.extension)
    return { record: raw, filePath }
  }
  /** Installs an already-inspected original under a newly allocated document identity. */
  async installOriginal(input: { assetId: string; name: string; extension: string; contentHash: string; filePath: string }): Promise<void> {
    if (!validId(input.assetId) || !extensions.has(input.extension) || !/^[a-f0-9]{64}$/u.test(input.contentHash)) throw new Error('导入文档的身份无效。')
    const bytes = await readBoundedRegularFile(input.filePath, maxBytes)
    if (createHash('sha256').update(bytes).digest('hex') !== input.contentHash) throw new Error('导入文档的校验值不匹配。')
    await this.validate(bytes, input.extension)
    const record: DocumentRecord = { assetId: input.assetId, name: basename(input.name).slice(0, 240), extension: input.extension, contentHash: input.contentHash, size: bytes.length }
    await publishPreparedProjectFile(this.options.directory, join(this.options.directory, `${record.assetId}${record.extension}`), { bytes })
    await publishPreparedProjectFile(this.options.directory, join(this.options.directory, `${record.assetId}.json`), { bytes: Buffer.from(JSON.stringify(record)) })
  }
  readonly resolve: VideoAttachmentResolver = async ({ attachments, signal }) => {
    if (attachments.length !== 1 || signal?.aborted) throw new Error('只能使用一个文件或网页附件。')
    const attachment = attachments[0]!
    if (attachment.kind === 'web_link') {
      const url = safeVideoGenerationTransportUrl(attachment.url)
      if (!url) throw new Error('请填写无需登录的公开网页地址。')
      return [{ type: 'link', url }]
    }
    if (!validId(attachment.assetId)) throw new Error('文件附件不可用。')
    const raw = JSON.parse(
      await readFile(join(this.options.directory, `${attachment.assetId}.json`), 'utf8'),
    ) as DocumentRecord
    if (
      raw.assetId !== attachment.assetId ||
      !extensions.has(raw.extension) ||
      !/^[a-f0-9]{64}$/u.test(raw.contentHash)
    )
      throw new Error('文件附件不可用。')
    const path = join(this.options.directory, `${raw.assetId}${raw.extension}`)
    const bytes = await readBoundedRegularFile(path, maxBytes)
    if (bytes.length !== raw.size || createHash('sha256').update(bytes).digest('hex') !== raw.contentHash)
      throw new Error('文件附件已变化，请重新导入。')
    await this.validate(bytes, raw.extension)
    const data = await this.options.readData()
    const uploaded = await this.options.storage.uploadFile(
      {
        filePath: path,
        fileName: `${raw.assetId}${raw.extension}`,
        mimeType: raw.extension === '.pdf' ? 'application/pdf' : 'text/plain',
        size: raw.size,
        contentHash: raw.contentHash,
        objectKey: `video-documents/${raw.contentHash}${raw.extension}`,
        ...(signal ? { signal } : {}),
      },
      { ...data.settings.objectStorage },
    )
    const url = safeVideoGenerationTransportUrl(uploaded.publicUrl)
    if (!url || signal?.aborted) throw new Error('文件附件上传未完成。')
    return [{ type: 'file', url }]
  }
  private async validate(bytes: Buffer, extension: string): Promise<void> {
    if (!bytes.length) throw new Error('文件不能为空。')
    if (extension === '.pdf') {
      const document = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false })
      if (document.getPageCount() < 1 || document.getPageCount() > 50) throw new Error('PDF 文件最多支持 50 页。')
    } else {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        throw new Error('文本附件需要 UTF-8 编码。')
      }
    }
  }
}
