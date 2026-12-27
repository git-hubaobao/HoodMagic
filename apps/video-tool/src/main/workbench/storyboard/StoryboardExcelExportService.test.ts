import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type {
  StoryboardDocument,
  StoryboardCellVersion,
  StoryboardColumn,
  StoryboardCell,
} from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { StoryboardExcelExportService } from './StoryboardExcelExportService'

const evidence = resolve(process.cwd(), '../../output/storyboard-core/excel')
async function fixture() {
  await mkdir(evidence, { recursive: true })
  const root = await mkdtemp(join(evidence, 'case-')),
    data = join(root, 'private')
  await mkdir(data)
  const image = await sharp({ create: { width: 180, height: 90, channels: 3, background: '#6b967a' } })
      .png()
      .toBuffer(),
    sound = Buffer.from('verified local audio fixture')
  const files = new Map<string, { filePath: string; content: { id: string; sha256: string; sizeBytes: number } }>()
  for (const [id, bytes] of [
    ['image.png', image],
    ['sound.wav', sound],
  ] as const) {
    const path = join(data, id)
    await writeFile(path, bytes)
    files.set(id, {
      filePath: path,
      content: { id, sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length },
    })
  }
  const columns: StoryboardColumn[] = [
    { columnId: 'text', kind: 'text', binding: { kind: 'prompt', role: 'visual', semanticOrder: 100 } },
    { columnId: 'image', kind: 'image', binding: { kind: 'reference', role: 'reference_image', semanticOrder: 100 } },
    { columnId: 'audio', kind: 'audio', binding: { kind: 'reference', role: 'reference_audio', semanticOrder: 300 } },
    { columnId: 'duration', kind: 'parameter', binding: { kind: 'parameter', parameterKey: 'durationSeconds' } },
    { columnId: 'compat', kind: 'select', binding: { kind: 'record_only' } },
    { columnId: 'model', kind: 'model', binding: { kind: 'parameter', parameterKey: 'modelConfigId' } },
  ].map((value) => ({
    ...value,
    bookId: 'book',
    title: {
      text: '画面描述',
      image: '分镜画面',
      audio: '音频参考',
      duration: '时长',
      compat: '旧分类',
      model: '旧模型',
    }[value.columnId]!,
    revision: 1,
    options: [],
    generationDefaults: emptyStoryboardDraft(),
  })) as StoryboardColumn[]
  const versions: StoryboardCellVersion[] = [
    {
      versionId: 'image-v',
      cellId: 'image-c',
      mediaSource: { contentId: 'image.png', mediaKind: 'image', name: '示意.png', availability: 'available' },
    },
    {
      versionId: 'audio-v',
      cellId: 'audio-c',
      mediaSource: {
        contentId: 'sound.wav',
        mediaKind: 'audio',
        name: '声音.wav',
        availability: 'available',
        durationMs: 2125,
      },
    },
    {
      versionId: 'audio-missing',
      cellId: 'audio-c',
      mediaSource: { contentId: 'missing.wav', mediaKind: 'audio', name: '缺失声音.wav', availability: 'missing' },
    },
  ].map((value) => ({ ...value, origin: 'import', createdAt: 'now' })) as StoryboardCellVersion[]
  const cells: StoryboardCell[] = [
    { cellId: 'text-c', columnId: 'text', value: { kind: 'text', text: '=不是公式\n完整中文和第二行' } },
    {
      cellId: 'image-c',
      columnId: 'image',
      value: {
        kind: 'media',
        slots: [
          { slotId: 'i2', selectedVersionId: 'image-v', role: 'reference_image', order: 1, includedInVideoInput: true },
          { slotId: 'i1', selectedVersionId: 'image-v', role: 'reference_image', order: 0, includedInVideoInput: true },
        ],
      },
    },
    {
      cellId: 'audio-c',
      columnId: 'audio',
      value: {
        kind: 'media',
        slots: [
          { slotId: 'a1', selectedVersionId: 'audio-v', role: 'reference_audio', order: 0, includedInVideoInput: true },
          {
            slotId: 'a2',
            selectedVersionId: 'audio-missing',
            role: 'reference_audio',
            order: 1,
            includedInVideoInput: false,
          },
        ],
      },
    },
    { cellId: 'duration-c', columnId: 'duration', value: { kind: 'scalar', value: 30 } },
    { cellId: 'compat-c', columnId: 'compat', value: { kind: 'scalar', value: '旧值保留' } },
  ].map((value) => ({
    ...value,
    bookId: 'book',
    rowId: 'row',
    valueRevision: 1,
    draftRevision: 1,
    revision: 1,
    draft: emptyStoryboardDraft(),
  })) as StoryboardCell[]
  const document: StoryboardDocument = {
    book: {
      bookId: 'book',
      title: '导出检查',
      schemaVersion: 1,
      revision: 1,
      structureRevision: 1,
      defaultsRevision: 1,
      defaults: { configuration: {} },
      globalContext: '',
      createdAt: 'now',
      updatedAt: 'now',
    },
    columns,
    cells,
    rows: [{ rowId: 'row', bookId: 'book', shotNumber: '001', title: '镜头', orderKey: 0, revision: 1 }],
  }
  const destination = join(root, '导出检查.xlsx')
  const save = vi.fn(async () => ({ canceled: false, filePath: destination }))
  const library = {
    initialize: async () => {},
    dependencies: { dataDirectory: data, dialog: { showSaveDialog: save } },
    managed: {
      resolve: vi.fn(async (id: string) => {
        const file = files.get(id)
        if (!file) throw Object.assign(Error('missing'), { code: 'content_missing' })
        return file
      }),
    },
  }
  const store = {
    workbench: vi.fn(async (call: { type: string; input: { versionId?: string } }) =>
      call.type === 'getStoryboardBook'
        ? document
        : versions.find((version) => version.versionId === call.input.versionId),
    ),
  }
  const service = new StoryboardExcelExportService(store as never, library as never)
  return { root, data, files, versions, document, service, destination, save, library }
}
describe('Storyboard native Excel export', () => {
  it('retains camera text and copies adopted motion videos with movable relative links', async () => {
    const f = await fixture(), bytes = Buffer.from('verified camera original'), filePath = join(f.data, 'camera.mp4')
    await writeFile(filePath, bytes)
    f.files.set('camera.mp4', { filePath, content: { id: 'camera.mp4', sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length } })
    const camera: StoryboardColumn = { ...f.document.columns[0]!, columnId: 'camera', title: '运镜', kind: 'motion', binding: { kind: 'prompt', role: 'camera', semanticOrder: 400 } }
    const document = f.document as unknown as { columns: StoryboardColumn[]; cells: StoryboardCell[] }
    document.columns.push(camera)
    document.cells.push({ ...document.cells[0]!, columnId: 'camera', cellId: 'camera-c', value: { kind: 'motion', text: '镜头环绕主体', slots: [{ slotId: 'camera-slot', selectedVersionId: 'camera-v', role: 'reference_video', order: 0, includedInVideoInput: true }] } })
    f.versions.push({ versionId: 'camera-v', cellId: 'camera-c', origin: 'import', createdAt: 'now', mediaSource: { contentId: 'camera.mp4', mediaKind: 'video', name: '运镜.mp4', durationMs: 4500, availability: 'available' } })
    const result = await f.service.export({ bookId: 'book' })
    if (result.status !== 'exported') throw Error('Unexpected cancellation')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(result.filePath)
    const main = workbook.getWorksheet('分镜本')!, sheet = workbook.getWorksheet('视频素材')!
    const header = main.getRow(1).values as string[], cameraIndex = header.indexOf('运镜')
    const body = main.getRow(2).getCell(cameraIndex).value as ExcelJS.CellHyperlinkValue
    expect(body.text).toContain('镜头环绕主体')
    expect(body.text).toContain('运镜.mp4')
    expect(sheet.getCell('E2').value).toBe(4.5)
    const link = (sheet.getCell('F2').value as ExcelJS.CellHyperlinkValue).hyperlink
    expect(link).toBe(body.hyperlink)
    expect(decodeURIComponent(link)).toContain('/视频/运镜.mp4')
    expect(link).not.toMatch(/^[a-z]+:|^\//iu)
    const moved = join(f.root, 'camera-moved')
    await mkdir(moved)
    await rename(result.filePath, join(moved, '运镜.xlsx'))
    await rename(result.mediaDirectoryPath!, join(moved, result.mediaDirectoryPath!.split(/[\\/]/u).at(-1)!))
    expect(await readFile(join(moved, decodeURIComponent(link)))).toEqual(bytes)
  })
  it('writes an actual workbook with complete strings, numeric seconds, movable image and audio links without embedded bytes', async () => {
    const f = await fixture(),
      result = await f.service.export({ bookId: 'book', columnOrder: ['audio', 'text', 'image', 'duration'] })
    expect(result.status).toBe('exported')
    if (result.status !== 'exported') return
    expect(result.warnings).toContain('镜头 001 / 音频参考 原件缺失：缺失声音.wav')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(result.filePath)
    const sheet = workbook.getWorksheet('分镜本')!
    expect(sheet.getCell('A2').value).toBe('001')
    expect(sheet.getCell('C2').value).toBe('=不是公式\n完整中文和第二行')
    expect(sheet.getCell('E2').value).toBe(30)
    expect(sheet.getCell('E2').numFmt).toBe('0" 秒"')
    expect(sheet.columnCount).toBe(5)
    expect(JSON.stringify(sheet.getSheetValues())).not.toContain('旧值保留')
    expect(sheet.getImages()).toHaveLength(0)
    expect(workbook.model.media?.length ?? 0).toBe(0)
    const images = workbook.getWorksheet('图片素材')!
    expect(images.rowCount).toBe(3)
    const picture = (images.getCell('F2').value as ExcelJS.CellHyperlinkValue).hyperlink
    expect(images.getCell('F3').value).toEqual(images.getCell('F2').value)
    expect(sheet.getCell('D2').value).toMatchObject({ hyperlink: picture })
    expect(decodeURIComponent(picture)).toContain('/图片/示意.png')
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 1 })
    const audio = workbook.getWorksheet('音频素材')!
    expect(audio.getCell('E2').value).toBe(2.125)
    const hyperlink = (audio.getCell('F2').value as ExcelJS.CellHyperlinkValue).hyperlink
    expect(hyperlink).not.toMatch(/^[a-z]+:|^\//iu)
    const moved = join(f.root, 'moved')
    await mkdir(moved)
    await rename(result.filePath, join(moved, '导出检查.xlsx'))
    await rename(result.mediaDirectoryPath!, join(moved, result.mediaDirectoryPath!.split(/[\\/]/u).at(-1)!))
    expect(decodeURIComponent(hyperlink)).toContain('/音频/声音.wav')
    expect(await readFile(join(moved, decodeURIComponent(picture)))).toEqual(await readFile(f.files.get('image.png')!.filePath))
    expect(await readFile(join(moved, decodeURIComponent(hyperlink)), 'utf8')).toBe('verified local audio fixture')
    expect((await readFile(join(moved, '导出检查.xlsx'))).subarray(0, 2).toString()).toBe('PK')
  })
  it('exports the full manual order or an explicit selection without drafts or inactive versions', async () => {
    const f = await fixture()
    const base = f.document.cells[0]!
    const row = { ...f.document.rows[0]!, rowId: 'selected', shotNumber: '01', orderKey: -1 }
    const body: StoryboardCell = {
      ...base, rowId: row.rowId, cellId: 'selected-text',
      value: { kind: 'text', text: '当前正文' },
      draft: { ...emptyStoryboardDraft(), prompt: '私有草稿' },
    }
    Object.assign(f.document, { rows: [...f.document.rows, row], cells: [...f.document.cells, body] })
    f.versions.push({ cellId: body.cellId, versionId: 'unused', text: '未采用结果', origin: 'manual', createdAt: 'now' })
    for (const selected of [true, false]) {
      const result = await f.service.export({ bookId: 'book', columnOrder: ['duration'], ...(selected ? { rowIds: ['selected'] } : {}) })
      if (result.status !== 'exported') throw Error('unexpected cancellation')
      const book = new ExcelJS.Workbook()
      await book.xlsx.readFile(result.filePath)
      const sheet = book.getWorksheet('分镜本')!
      expect(sheet.rowCount).toBe(selected ? 2 : 3)
      expect(sheet.getCell('A2').value).toBe('01')
      expect(sheet.getCell('C2').value).toBe('当前正文')
      expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/私有草稿|未采用结果/)
      if (selected) {
        expect(result.mediaDirectoryPath).toBeUndefined()
        expect(f.library.managed.resolve).not.toHaveBeenCalled()
      } else expect(sheet.getCell('A3').value).toBe('001')
    }
  })
  it('cleans staged media when the source hash no longer matches', async () => {
    const f = await fixture()
    await writeFile(f.destination, 'old')
    await writeFile(f.files.get('image.png')!.filePath, 'changed')
    await expect(f.service.export({ bookId: 'book' })).rejects.toMatchObject({ code: 'storyboard_original_changed' })
    expect(await readFile(f.destination, 'utf8')).toBe('old')
    expect((await readdir(f.root)).sort()).toEqual(['private', '导出检查.xlsx'])
  })
  it('returns a clear cancellation without publishing files', async () => {
    const f = await fixture()
    f.save.mockResolvedValue({ canceled: true, filePath: f.destination })
    expect(await f.service.export({ bookId: 'book' })).toEqual({ status: 'cancelled' })
    expect(await readdir(f.root)).toEqual(['private'])
  })
  it('rejects forged identities and protected paths, retaining previous files', async () => {
    const f = await fixture()
    await writeFile(f.destination, 'previous workbook')
    await expect(f.service.export({ bookId: 'book', rowIds: ['foreign'] })).rejects.toMatchObject({
      code: 'storyboard_target_deleted',
    })
    f.save.mockResolvedValue({ canceled: false, filePath: join(f.data, 'unsafe.xlsx') })
    await expect(f.service.export({ bookId: 'book' })).rejects.toMatchObject({
      code: 'storyboard_export_target_invalid',
    })
    expect(await readFile(f.destination, 'utf8')).toBe('previous workbook')
  })
  it('deduplicates an existing adjacent folder without replacing user assets', async () => {
    const f = await fixture()
    const existing = join(f.root, '导出检查_素材')
    await mkdir(existing)
    await writeFile(join(existing, 'keep.txt'), 'keep')
    const result = await f.service.export({ bookId: 'book', rowIds: ['row'] })
    expect(result.status === 'exported' && result.mediaDirectoryPath).toBe(join(f.root, '导出检查_素材_2'))
    expect(await readFile(join(existing, 'keep.txt'), 'utf8')).toBe('keep')
  })
  it('cleans partial publication and keeps an existing workbook after an original read failure', async () => {
    const f = await fixture()
    await writeFile(f.destination, 'previous workbook')
    f.library.managed.resolve.mockRejectedValue(Object.assign(Error('disk unavailable'), { code: 'EACCES' }))
    await expect(f.service.export({ bookId: 'book' })).rejects.toMatchObject({ code: 'EACCES' })
    expect(await readFile(f.destination, 'utf8')).toBe('previous workbook')
    expect((await readdir(f.root)).some((name) => name.startsWith('.hoodmagic'))).toBe(false)
  })
  it('preserves text beyond the Excel cell limit in ordered continuation rows', async () => {
    const f = await fixture(),
      text = '完整长内容\n'.repeat(6000)
    const document = f.document as unknown as { cells: StoryboardCell[] }
    document.cells = document.cells.map((cell) =>
      cell.columnId === 'text' ? { ...cell, value: { kind: 'text', text } } : cell,
    )
    const result = await f.service.export({ bookId: 'book' })
    if (result.status !== 'exported') throw Error('cancelled')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(result.filePath)
    const sheet = workbook.getWorksheet('长文本')!,
      parts: string[] = []
    sheet.eachRow((row, n) => {
      if (n > 1) parts.push(String(row.getCell(4).value))
    })
    expect(parts.join('')).toBe(text)
    expect(result.warnings.some((warning) => warning.includes('单格上限'))).toBe(true)
  })
  it('preserves emoji at continuation boundaries and truncates the sheet preview between complete code points', async () => {
    const f = await fixture(),
      prefix = '景'.repeat(31999),
      text = prefix + '😀' + '海'.repeat(31997) + '🚀' + '尾声🧠'
    const document = f.document as unknown as { cells: StoryboardCell[] }
    document.cells = document.cells.map((cell) =>
      cell.columnId === 'text' ? { ...cell, value: { kind: 'text', text } } : cell,
    )
    const result = await f.service.export({ bookId: 'book' })
    if (result.status !== 'exported') throw Error('cancelled')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(result.filePath)
    const parts: string[] = [], ordinals: number[] = []
    workbook.getWorksheet('长文本')!.eachRow((row, number) => {
      if (number > 1) {
        ordinals.push(Number(row.getCell(3).value))
        parts.push(String(row.getCell(4).value))
      }
    })
    const digest = (value: string) => createHash('sha256').update(value).digest('hex')
    expect(parts.join('')).toHaveLength(text.length)
    expect(digest(parts.join(''))).toBe(digest(text))
    expect(parts[0]).toHaveLength(prefix.length)
    expect(digest(parts[0]!)).toBe(digest(prefix))
    expect(ordinals).toEqual(parts.map((_, index) => index + 1))
    expect(parts.every((part) => part.length <= 32000 && !part.includes('\uFFFD'))).toBe(true)
    const sheet = workbook.getWorksheet('分镜本')!
    expect(sheet.getCell('B2').value).toBe(30)
    expect(digest(String(sheet.getCell('C2').value))).toBe(digest(prefix + '\n[完整内容见「长文本」工作表]'))
  })
})
