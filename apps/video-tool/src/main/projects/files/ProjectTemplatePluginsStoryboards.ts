import type { PortableStoryboardBook, PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import type { StoryboardCellDraft, StoryboardCellValue } from '../../../shared/workbench/storyboardContracts'
import { sanitizePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'

// A cell's editable prompt and references to other cells/slots are structure.
// Uploaded documents, selected library items, native receipts, alternate audio
// drafts and supplier registrations are not transferable input authority.
function draft(d: StoryboardCellDraft, where: string, missing: string[]): StoryboardCellDraft {
  const references = d.references?.filter(({ source }, index) => {
    if (source.kind === 'storyboard_media' || source.kind === 'storyboard_context') return true
    missing.push(`${where}/参考${index + 1}/${source.kind === 'document' ? '文档' : source.mediaKind}`)
    return false
  })
  const { officialRegistrations, voiceId, transcriptionModelConfigId, ...parameters } = d.parameters
  if (Array.isArray(officialRegistrations)) officialRegistrations.forEach((_, i) => missing.push(`${where}/登记素材/${i + 1}`))
  const { videoInputReceipt, elements, ...imageOptions } = d.imageAdvancedOptions ?? {}
  if (videoInputReceipt) missing.push(`${where}/视频输入`)
  elements?.forEach((_, i) => missing.push(`${where}/图像元素/${i + 1}`))
  const audio = d.audioContent && { lyrics: d.audioContent.lyrics, instrumental: d.audioContent.instrumental,
    musicInputMode: d.audioContent.musicInputMode, ...(d.audioContent.speechInstruction && { speechInstruction: d.audioContent.speechInstruction }) }
  return { prompt: d.prompt, parameters, contextSelections: d.contextSelections, mediaSelections: d.mediaSelections,
    ...(d.mode !== undefined && { mode: d.mode }), ...(references?.length && { references }),
    ...(Object.keys(imageOptions).length && { imageAdvancedOptions: imageOptions }),
    ...(audio && { audioContent: audio }) }
}

function bookStructure({ document, versions }: PortableStoryboardBook, at: string, missing: string[], index: number, owners: Map<string, string>): PortableStoryboardBook {
  const { book } = document, path = `分镜/${index + 1}`
  owners.set(book.bookId, path)
  const rows = document.rows.filter(r => !r.deletedAt).map(r => ({ ...r, revision: 1 }))
  const columns = document.columns.filter(c => !c.deletedAt).map((c, i) => ({ ...c, revision: 1,
    generationDefaults: draft(c.generationDefaults, `${path}/列/${i + 1}/默认值`, missing) }))
  const activeRows = new Map(rows.map((r, i) => [r.rowId, i + 1])), activeColumns = new Map(columns.map((c, i) => [c.columnId, i + 1]))
  columns.forEach((c, i) => owners.set(c.columnId, `${path}/列/${i + 1}/默认值`))
  const history = new Map(versions.map(v => [v.versionId, v]))
  const cells = document.cells.filter(c => activeRows.has(c.rowId) && activeColumns.has(c.columnId)).map(c => {
    const { bookId, columnId, rowId, cellId, currentValueVersionId, value } = c
    const where = `${path}/行/${activeRows.get(rowId)}/列/${activeColumns.get(columnId)}`
    owners.set(cellId, where)
    const version = currentValueVersionId && history.get(currentValueVersionId)
    const output = version && (version.origin !== 'manual' || version.sourceRunId || version.sourceArtifactId || version.frozenInputId)
    let projected: StoryboardCellValue = output ? { kind: 'empty' } : value
    if (value.kind === 'media' || value.kind === 'motion') {
      const slots = value.slots.map(({ selectedVersionId, ...slot }, i) => {
        missing.push(`${where}/槽位/${i + 1}/${slot.role}`)
        return slot
      })
      projected = value.kind === 'media' ? { kind: 'media', slots } : { kind: 'motion', slots, text: output ? '' : value.text }
    }
    return { bookId, columnId, rowId, cellId, value: projected, draft: draft(c.draft, where, missing),
      revision: 0, valueRevision: 0, draftRevision: 0 }
  })
  return { versions: [], snapshots: [], document: { rows, columns, cells, book: { ...book, revision: 1, structureRevision: 1,
    defaultsRevision: 1, createdAt: at, updatedAt: at } } }
}

export function templateStoryboards(input: PortableStoryboardDocument, at: string, missing: string[]): PortableStoryboardDocument {
  const owners = new Map<string, string>()
  const books = input.books.map((book, i) => bookStructure(book, at, missing, i, owners))
  const fields = new Map([['draft.model', '单元格'], ['textModelConfigId', '文本'], ['imageModelConfigId', '图片'], ['audioModelConfigId', '音频'], ['videoModel', '视频']])
  for (const hint of input.bindingHints ?? []) {
    if (!fields.has(hint.field)) throw new Error('不能安全投影未知的分镜模型绑定。')
    const where = owners.get(hint.ownerId)
    if (where) missing.push(`${where}/模型/${fields.get(hint.field)}`)
  }
  // Re-run native closure validation after removing deleted rows/columns. A
  // retained selection pointing into trash must fail rather than bind elsewhere.
  return sanitizePortableStoryboard({ version: 1, scope: 'history', contents: [], bindingHints: [], books })
}
