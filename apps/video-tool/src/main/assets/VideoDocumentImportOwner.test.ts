import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { VideoDocumentService } from './VideoDocumentService'

function fixture() {
  const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }))
  const service = new VideoDocumentService({
    directory: 'tmp/document-owner-no-writes',
    dialog: { showOpenDialog },
    readData: vi.fn(),
    storage: { uploadFile: vi.fn() },
  })
  return { service, showOpenDialog }
}

describe('Main-only document picker owner', () => {
  it('uses the caller child as native owner while keeping exact single-document file filters', async () => {
    const f = fixture()
    const owner = { webContents: { id: 20 } } as BrowserWindow
    await expect(f.service.import(owner)).resolves.toEqual({ cancelled: true })
    expect(f.showOpenDialog).toHaveBeenCalledExactlyOnceWith(owner, {
      title: '选择视频操作参考文件',
      properties: ['openFile'],
      filters: [{ name: '文档（PDF 最多 50 页）', extensions: ['pdf', 'txt', 'md'] }],
    })
  })

  it('keeps the existing Canvas/default native import invocation unchanged', async () => {
    const f = fixture()
    await expect(f.service.import()).resolves.toEqual({ cancelled: true })
    expect(f.showOpenDialog).toHaveBeenCalledExactlyOnceWith({
      title: '选择视频操作参考文件',
      properties: ['openFile'],
      filters: [{ name: '文档（PDF 最多 50 页）', extensions: ['pdf', 'txt', 'md'] }],
    })
  })
})
