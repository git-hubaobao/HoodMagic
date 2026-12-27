import { describe, expect, it } from 'vitest'
import { emptyStoryboardDraft, storyboardBaseColumns } from '../../../shared/workbench/storyboardDefaults'
import { storyboardColumnCategory, type StoryboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardCellValue, StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { compileStoryboardVideoPrompt, compileStoryboardVisualPrompt, storyboardAssetRole } from './StoryboardPromptCompiler'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'

function fixture(blank = false): StoryboardDocument {
  const draft = { ...emptyStoryboardDraft(), prompt: 'UNADOPTED' }
  const book = { bookId: 'book', title: 'Book', schemaVersion: 1 as const, revision: 1, structureRevision: 1,
    defaultsRevision: 1, defaults: { configuration: {} }, globalContext: blank ? '' : '水墨', createdAt: 'now', updatedAt: 'now' }
  const columns = storyboardBaseColumns().map((column, i) => ({ ...column, title: '改名', columnId: 'col-' + i,
    bookId: book.bookId, revision: 1, generationDefaults: draft })).reverse()
  const rows = ['previous', 'selected'].map((rowId, orderKey) => ({ bookId: book.bookId, rowId, orderKey,
    revision: 1, title: '', shotNumber: orderKey ? '01' : '02' })).reverse()
  const value = (category: StoryboardColumnCategory, rowId: string): StoryboardCellValue => {
    if (blank) return { kind: 'empty' }
    if (rowId === 'previous') return category === 'storyboard_video_prompt' ? { kind: 'text', text: '雨停' } : { kind: 'empty' }
    const role = storyboardAssetRole(category)
    if (role) {
      const slots = [{ role, includedInVideoInput: true, slotId: category + '-slot', selectedVersionId: category + '-version', order: 0 }]
      return category === 'camera_motion' ? { kind: 'motion', slots, text: '横移' } : { kind: 'media', slots }
    }
    if (category === 'duration') return { kind: 'scalar', value: 5 }
    if (category === 'aspect_ratio') return { kind: 'scalar', value: '16:9' }
    if (category === 'resolution') return { kind: 'scalar', value: '1080P' }
    if (category === 'shot_size') return { kind: 'scalar', value: '远景' }
    return { kind: 'text', text: category }
  }
  const cells = rows.flatMap(row => columns.map(column => ({
    bookId: book.bookId, rowId: row.rowId, columnId: column.columnId, cellId: row.rowId + column.columnId,
    value: value(storyboardColumnCategory(column)!, row.rowId), draft, revision: 1, valueRevision: 1, draftRevision: 1,
  })))
  return { book, rows, columns, cells }
}

describe('fixed storyboard prompt sources', () => {
  it('separates static composition, sound, dialogue and stable asset IDs', () => {
    const { segments, assets } = compileStoryboardVisualPrompt(fixture(), 'selected')
    expect(segments.map(segment => segment.role)).toEqual(['composition','composition','visual','camera','sound','dialogue','additional','style'])
    expect(segments[0]!.text).toContain('远景')
    expect(segments[1]!.text).toContain('scene_prompt，lighting_mood')
    expect(segments[2]!.text).toContain('subject_prompt')
    expect(segments.slice(0, 4).map(segment => segment.text).join('')).not.toMatch(/sound_description|dialogue/)
    expect(segments[4]!.text).toContain('sound_description')
    expect(segments[5]!.text).toContain('dialogue')
    expect(segments[6]!.text).toContain('subject_reference-slot')
    expect(segments[7]!.text).toContain('水墨')
    expect(assets.map(asset => asset.role)).toEqual(['reference_image','subject','scene','reference_audio','reference_video'])
  })

  it('uses the manual predecessor, orders seven sections and omits drafts and the old target', () => {
    const { segments, assets, previousRowId } = compileStoryboardVideoPrompt(fixture(), 'selected')
    expect(segments.map(segment => segment.text.split('：')[0])).toEqual(['出场角色','背景场景','参考图使用规则','前一镜描述','当前镜分镜描述','输出约束','视觉风格与约束'])
    expect(previousRowId).toBe('previous')
    expect(segments[3]!.text).toContain('雨停')
    expect(segments[4]!.text).toContain('横移')
    expect(segments[5]!.text).toContain('时长5秒')
    expect(assets).toHaveLength(6)
    expect(JSON.stringify(segments)).not.toMatch(/UNADOPTED|storyboard_video_prompt/)
  })

  it('skips blank segments without fabricating a prior shot or asset', () => {
    expect(compileStoryboardVisualPrompt(fixture(true), 'previous').segments).toEqual([])
    const plan = compileStoryboardVideoPrompt(fixture(true), 'previous')
    expect(plan.previousRowId).toBeNull()
    expect(plan.segments.map(segment => segment.role)).toEqual(['additional'])
    expect(plan.assets).toHaveLength(0)
  })

  it('keeps diagnostics scoped to the affected cell and source annotations out of Canvas', async () => {
    const compiler = new StoryboardShotCompiler({ getVersion: async () => undefined, resolveOriginal: async () => undefined,
      validateModel: async () => ({ capabilityVersion: 'fixture', diagnostics: [] }) })
    const document = fixture()
    const canvas = await compiler.compileStoryboardCanvasInput(document, 'selected')
    const preview = await compiler.previewShot(document, 'selected')
    expect(canvas.preview.prompt).toBe('storyboard_video_prompt')
    expect(preview.prompt).toBe(canvas.preview.prompt)
    expect(preview.segments).toHaveLength(8)
    expect(preview.configuration.resolution).toBe('1080P')
    expect(preview.diagnostics.map(item => item.code)).toEqual(expect.arrayContaining(['storyboard_parameter_invalid','storyboard_reference_missing']))
    expect(JSON.stringify(canvas)).not.toMatch(/UNADOPTED|横移|雨停|水墨/)
    expect(canvas.references).toHaveLength(0)
  })
})
