import { randomUUID, createHash } from 'node:crypto'
import { constants, createReadStream, type Stats } from 'node:fs'
import { copyFile, lstat, mkdir, open, realpath, rename, rm, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import type {
  StoryboardApi,
  StoryboardCell,
  StoryboardColumn,
  StoryboardMediaSource,
} from '../../../shared/workbench/storyboardContracts'
import { storyboardFixedColumns } from '../../../shared/workbench/storyboardLayout'
import {
  storyboardIdentity,
  storyboardRecord,
  StoryboardInputError,
} from '../../../shared/workbench/storyboardValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { pathInside } from '../projects/ProjectContainerPaths'

const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const optionalStat = async (path: string): Promise<Stats | undefined> => {
  try {
    return await lstat(path)
  } catch (error) {
    if (absent(error)) return undefined
    throw error
  }
}
const signature = (info?: Stats) =>
  info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'absent'
const safeName = (name: string) =>
  (
    name
      .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_')
      .replace(/[ .]+$/u, '')
      .slice(0, 100) || 'Storyboard'
  ).replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/iu, '_$1')
const mediaFolders = { image: '图片', audio: '音频', video: '视频' } as const
const relativeLink = (...parts: string[]) => parts.map(encodeURIComponent).join('/')

async function verifyExportedFile(path: string, original: Adopted) {
  const digest = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    digest.update(chunk)
    size += chunk.length
  }
  if (size !== original.sizeBytes || digest.digest('hex') !== original.sha256)
    throw new StoryboardInputError('storyboard_original_changed', '导出时原件发生变化，请确认素材后重试。')
}
const completeCodePointEnd = (value: string, limit: number) => {
  const end = Math.min(value.length, limit)
  const before = value.charCodeAt(end - 1), after = value.charCodeAt(end)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff ? end - 1 : end
}
const scalar = (cell: StoryboardCell | undefined): string | number | boolean => {
  const value = cell?.value
  if (!value || value.kind === 'empty') return ''
  if (value.kind === 'text' || value.kind === 'motion') return value.text
  if (value.kind === 'scalar') return value.value ?? ''
  if (value.kind === 'inherited') return value.value.mode === 'value' ? (value.value.value ?? '') : ''
  return ''
}
const list = (input: unknown): readonly string[] | undefined => {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length > 10_000 || new Set(input).size !== input.length)
    throw new StoryboardInputError('storyboard_input_invalid', 'Choose unique document identities.')
  return input.map(storyboardIdentity)
}
type Adopted = Readonly<{
  source: StoryboardMediaSource
  missing: boolean
  filePath?: string
  sha256?: string
  sizeBytes?: number
}>

/** Main-only export of a saved document and adopted originals. No renderer paths,
 * remote downloads, drafts or generation history enter the workbook. */
export class StoryboardExcelExportService {
  constructor(
    private readonly store: WorkbenchStorePort,
    private readonly library: WorkbenchLibraryService,
  ) {}

  readonly export: StoryboardApi['exportStoryboardExcel'] = async (request) => {
    storyboardRecord(request, ['bookId', 'rowIds', 'columnOrder'])
    const bookId = storyboardIdentity(request.bookId),
      rowIds = list(request.rowIds),
      columnOrder = list(request.columnOrder)
    if (rowIds && !rowIds.length)
      throw new StoryboardInputError('storyboard_input_invalid', 'Select at least one shot.')
    await this.library.initialize()
    const document = await this.store.workbench({ type: 'getStoryboardBook', input: { bookId } })
    if (document.book.deletedAt)
      throw new StoryboardInputError('storyboard_target_deleted', 'Restore the storyboard before exporting.')
    const liveRows = document.rows.filter((row) => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
    if (rowIds?.some((id) => !liveRows.some((row) => row.rowId === id)))
      throw new StoryboardInputError('storyboard_target_deleted', 'A selected shot is unavailable.')
    const rows = rowIds ? rowIds.map((id) => liveRows.find((row) => row.rowId === id)!) : liveRows
    const liveColumns = storyboardFixedColumns(document.columns)
    if (columnOrder?.some((id) => !liveColumns.some((column) => column.columnId === id)))
      throw new StoryboardInputError('storyboard_input_invalid', 'A selected column is unavailable.')
    const columns = [
      ...(columnOrder ?? []).map((id) => liveColumns.find((column) => column.columnId === id)!),
      ...liveColumns.filter((column) => !columnOrder?.includes(column.columnId)),
    ]
    const selected = await this.library.dependencies.dialog.showSaveDialog({
      defaultPath: safeName(document.book.title) + '.xlsx',
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
    })
    if (selected.canceled || !selected.filePath) return { status: 'cancelled' }
    if (!isAbsolute(selected.filePath) || /[\u0000-\u001f]/u.test(selected.filePath))
      throw new StoryboardInputError(
        'storyboard_export_target_invalid',
        'Choose a workbook destination using the file picker.',
      )
    const requested = /\.xlsx$/iu.test(selected.filePath) ? selected.filePath : selected.filePath + '.xlsx'
    const parent = await realpath(dirname(requested)),
      destination = join(parent, basename(requested))
    const protectedRoot = await realpath(this.library.dependencies.dataDirectory).catch((error) => {
      if (absent(error)) return resolve(this.library.dependencies.dataDirectory)
      throw error
    })
    if (pathInside(protectedRoot, destination))
      throw new StoryboardInputError(
        'storyboard_export_target_invalid',
        'Save the workbook outside the application data directory.',
      )
    const previous = await optionalStat(destination)
    if (previous && (!previous.isFile() || previous.isSymbolicLink()))
      throw new StoryboardInputError('storyboard_export_target_invalid', 'Choose a regular workbook file.')
    const staging = join(parent, '.hoodmagic-excel-' + randomUUID() + '.part')
    const stagedMedia = staging + '-media',
      mediaBase = safeName(basename(destination, extname(destination))) + '_素材'
    let mediaName = mediaBase,
      mediaPublished = false,
      mediaCreated = false,
      completed = false
    for (let index = 2; await optionalStat(join(parent, mediaName)); index++) mediaName = mediaBase + '_' + index
    const warnings: string[] = [],
      workbook = new ExcelJS.Workbook()
    workbook.creator = 'HoodMagic'
    workbook.title = document.book.title
    workbook.created = new Date()
    const sheet = workbook.addWorksheet('分镜本', {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 1, showGridLines: true }],
    })
    sheet.columns = [
      { header: '镜头', key: 'shot', width: 14 },
      ...columns.map((column) => ({
        header: column.title,
        key: column.columnId,
        width: column.kind === 'image' ? 36 : column.binding.kind === 'parameter' ? 16 : 36,
      })),
    ]
    sheet.getRow(1).height = 25
    const audio = workbook.addWorksheet('音频素材', { views: [{ state: 'frozen', ySplit: 1 }] })
    audio.columns = [
      { header: '镜头', width: 14 },
      { header: '列', width: 22 },
      { header: '顺序', width: 10 },
      { header: '文件名', width: 42 },
      { header: '时长（秒）', width: 16 },
      { header: '相对文件链接', width: 55 },
    ]
    const video = workbook.addWorksheet('视频素材', { views: [{ state: 'frozen', ySplit: 1 }] })
    video.columns = audio.columns.map(column => ({ header: column.header ?? '', width: column.width ?? 16 }))
    const image = workbook.addWorksheet('图片素材', { views: [{ state: 'frozen', ySplit: 1 }] })
    image.columns = video.columns.map(column => ({ header: column.header ?? '', width: column.width ?? 16 }))
    const mediaSheets = { image, audio, video }
    const longText = workbook.addWorksheet('长文本')
    longText.columns = [
      { header: '镜头', width: 14 },
      { header: '列', width: 22 },
      { header: '分段', width: 10 },
      { header: '完整内容（按分段连接）', width: 90 },
    ]
    const cells = new Map(document.cells.map((cell) => [cell.rowId + '\0' + cell.columnId, cell]))
    const originals = new Map<string, Adopted>(),
      mediaFiles = new Map<string, string>(),
      usedNames = new Set<string>()
    const text = (value: string, shot: string, column: StoryboardColumn) => {
      if (value.length <= 32767) return value
      let ordinal = 1, preview = ''
      for (let offset = 0; offset < value.length;) {
        // Excel limits UTF-16 units; never encode half of a surrogate pair into a separate XML cell.
        const end = completeCodePointEnd(value, offset + 32000), part = value.slice(offset, end)
        if (ordinal === 1) preview = part
        longText.addRow([shot, column.title, ordinal++, part])
        offset = end
      }
      warnings.push(`镜头 ${shot} / ${column.title} 超出 Excel 单格上限，完整内容保存在「长文本」工作表。`)
      return preview + '\n[完整内容见「长文本」工作表]'
    }
    const adopted = async (cell: StoryboardCell, column: StoryboardColumn, shot: string): Promise<Adopted[]> => {
      if (cell.value.kind !== 'media' && cell.value.kind !== 'motion') return []
      const result: Adopted[] = []
      for (const slot of [...cell.value.slots].sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId))) {
        if (!slot.selectedVersionId) continue
        const version = await this.store.workbench({
          type: 'getStoryboardVersion',
          input: { versionId: slot.selectedVersionId },
        })
        if (!version || version.versionId !== slot.selectedVersionId || version.cellId !== cell.cellId || !version.mediaSource) {
          warnings.push(`镜头 ${shot} / ${column.title} 采用的素材版本缺失：${slot.slotId}`)
          continue
        }
        const source = version.mediaSource
        if (source.mediaKind !== (column.kind === 'motion' ? 'video' : column.kind)) {
          warnings.push(`镜头 ${shot} / ${column.title} 原件类型不符：${source.name}`)
          continue
        }
        let original = originals.get(source.contentId)
        if (!original) {
          try {
            const managed = await this.library.managed.resolve(source.contentId)
            original = {
              source,
              missing: false,
              filePath: managed.filePath,
              sha256: managed.content.sha256,
              sizeBytes: managed.content.sizeBytes,
            }
          } catch (error) {
            if (!['ENOENT', 'content_missing'].includes((error as { code?: string }).code ?? '')) throw error
            original = { source, missing: true }
          }
          originals.set(source.contentId, original)
        }
        if (original.missing) warnings.push(`镜头 ${shot} / ${column.title} 原件缺失：${source.name}`)
        result.push({ ...original, source })
      }
      return result
    }
    try {
      for (const row of rows) {
        const output = sheet.addRow([
          row.shotNumber,
          ...columns.map((column) => {
            const value = scalar(cells.get(row.rowId + '\0' + column.columnId))
            return typeof value === 'string' ? text(value, row.shotNumber, column) : value
          }),
        ])
        output.getCell(1).numFmt = '@'
        output.height = 66
        for (let index = 0; index < columns.length; index++) {
          const column = columns[index]!,
            target = output.getCell(index + 2),
            cell = cells.get(row.rowId + '\0' + column.columnId)
          if (
            column.binding.kind === 'parameter' &&
            column.binding.parameterKey === 'durationSeconds' &&
            typeof target.value === 'number'
          )
            target.numFmt = '0" 秒"'
          if (!cell) continue
          const media = await adopted(cell, column, row.shotNumber)
          if (!media.length) continue
          const labels: string[] = []
          let firstMediaLink: string | undefined
          for (const [order, item] of media.entries()) {
            const source = item.source
            if (item.missing || !item.filePath) {
              labels.push(source.name + ' [原件缺失]')
              continue
            }
            const kind = source.mediaKind
            const folder = mediaFolders[kind]
            const identity = kind + '/' + source.contentId
            let name = mediaFiles.get(identity)
            if (!name) {
              if (!mediaCreated) {
                await mkdir(stagedMedia)
                mediaCreated = true
              }
              const originalName = safeName(source.name)
              const extension = extname(originalName) || extname(safeName(source.contentId))
              const stem = basename(originalName, extname(originalName))
              name = stem + extension
              for (let duplicate = 2; usedNames.has(folder + '/' + name.toLowerCase()); duplicate++)
                name = stem + '_' + duplicate + extension
              usedNames.add(folder + '/' + name.toLowerCase())
              await mkdir(join(stagedMedia, folder), { recursive: true })
              const copied = join(stagedMedia, folder, name)
              await copyFile(item.filePath, copied, constants.COPYFILE_EXCL)
              await verifyExportedFile(copied, item)
              mediaFiles.set(identity, name)
            }
            labels.push(sourceDurationLabel(name, source.durationMs))
            const link = relativeLink(mediaName, folder, name)
            firstMediaLink ??= link
            mediaSheets[kind].addRow([
              row.shotNumber,
              column.title,
              order + 1,
              source.name,
              source.durationMs === undefined ? '' : source.durationMs / 1000,
              { text: [mediaName, folder, name].join('/'), hyperlink: link },
            ])
          }
          // The motion text may already have continuations. Keep those independent of media labels.
          const content = [target.value, ...labels].filter(Boolean).join('\n')
          const label = content.length > 32767
            ? [target.value, '完整素材见对应素材工作表'].filter(Boolean).join('\n')
            : content
          const display = label.length > 32767 ? String(target.value) : label
          target.value = firstMediaLink ? { text: display, hyperlink: firstMediaLink } : display
        }
      }
      for (const page of Object.values(mediaSheets)) if (page.rowCount === 1) workbook.removeWorksheet(page.id)
      if (longText.rowCount === 1) workbook.removeWorksheet(longText.id)
      for (const page of workbook.worksheets)
        page.eachRow((row) =>
          row.eachCell({ includeEmpty: true }, (cell) => {
            cell.alignment = { vertical: 'top', wrapText: true }
            cell.border = {
              top: { style: 'thin', color: { argb: 'FFD5D5D5' } },
              left: { style: 'thin', color: { argb: 'FFD5D5D5' } },
              bottom: { style: 'thin', color: { argb: 'FFD5D5D5' } },
              right: { style: 'thin', color: { argb: 'FFD5D5D5' } },
            }
            if (row.number === 1) {
              cell.font = { bold: true }
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9F0EB' } }
            }
          }),
        )
      await workbook.xlsx.writeFile(staging)
      const handle = await open(staging, 'r+')
      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
      if (signature(previous) !== signature(await optionalStat(destination)))
        throw new StoryboardInputError(
          'storyboard_export_target_changed',
          'The workbook destination changed during export.',
        )
      if (mediaCreated) {
        if (await optionalStat(join(parent, mediaName)))
          throw new StoryboardInputError(
            'storyboard_export_target_changed',
            'The media destination changed during export.',
          )
        await rename(stagedMedia, join(parent, mediaName))
        mediaCreated = false
        mediaPublished = true
      }
      await rename(staging, destination)
      completed = true
      return {
        status: 'exported',
        filePath: destination,
        ...(mediaPublished ? { mediaDirectoryPath: join(parent, mediaName) } : {}),
        warnings,
        rowCount: rows.length,
        columnCount: columns.length + 1,
      }
    } finally {
      if (!completed)
        await unlink(staging).catch((error) => {
          if (!absent(error)) throw error
        })
      if (mediaCreated) await rm(stagedMedia, { recursive: true, force: true })
      if (mediaPublished && !completed) await rm(join(parent, mediaName), { recursive: true, force: true })
    }
  }
}
const sourceDurationLabel = (name: string, durationMs: number | undefined) =>
  durationMs === undefined ? name : name + ' · ' + Number((durationMs / 1000).toFixed(3)) + ' s'
