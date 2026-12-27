import { describe, expect, it } from 'vitest'
import { creativeToolReviewSummary, safeCreativeReviewTitle } from './CreativeToolReviewSummary'

describe('safe actionable tool review summaries', () => {
  it('identifies the exact requested kind and allowed short title without copying its prompt', () => {
    const summary = creativeToolReviewSummary('project_create_task', { kind: 'canvas', title: '产品灵感', prompt: 'private unbounded tool payload' })
    expect(summary.zh).toBe('创建画板「产品灵感」。'); expect(summary.en).toBe('Create a Canvas “产品灵感”.')
    expect(JSON.stringify(summary)).not.toContain('private')
    expect(creativeToolReviewSummary('project_document',{title:'文案成果',text:'private prompt'}).zh).toBe('保存创作文档「文案成果」。')
  })
  it('uses the authoritative target title and operation count for an existing Canvas', () => {
    const summary = creativeToolReviewSummary('canvas_apply', { title: 'model guessed name', operations: [{ type: 'add_nodes', nodes: [] }, { type: 'add_edges', edges: [] }] }, { targetTitle: '真实画板' })
    expect(summary.zh).toBe('修改画板工作流「真实画板」（2 项编辑）。'); expect(summary.en).toContain('2 edits')
    expect(JSON.stringify(summary)).not.toContain('model guessed name')
  })
  it('describes media submissions and source version restore as separate business actions', () => {
    expect(creativeToolReviewSummary('storyboard_generate', {}, { targetTitle: '分镜一', mayCharge: true }).zh).toContain('提交分镜单元格生成「分镜一」')
    expect(creativeToolReviewSummary('animation_restore', {}, { targetTitle: '片头' }).zh).toContain('恢复动画源版本「片头」')
    expect(creativeToolReviewSummary('animation_restore', {}, { targetTitle: '片头' }).en).not.toContain('recycle')
  })
  it('omits local paths, URLs, credentials and unbounded titles from review projections', () => {
    for (const title of ['C:\\private\\work.txt', 'https://private.invalid/token', 'Bearer secret', 'apiKey abc', 'sk-1234567890123456', 'a'.repeat(201)]) expect(safeCreativeReviewTitle(title)).toBeUndefined()
    expect(safeCreativeReviewTitle(' Normal\nTitle ')).toBe('Normal Title')
    expect(creativeToolReviewSummary('project_create_task', { kind: 'canvas', title: 'C:\\private\\work.txt' }).zh).toBe('创建画板。')
  })
  it('distinguishes placing, replacing, painting and erasing without including arbitrary layer data', () => {
    const target = { targetTitle: '海报' }
    expect(creativeToolReviewSummary('photocraft_import', { mode: 'place' }, target).zh).toContain('新图层')
    expect(creativeToolReviewSummary('photocraft_import', {}, target).zh).toContain('替换')
    const edit = { type: 'stroke', layer: 0, text: 'sensitive text' }
    const review = (erase: boolean) => creativeToolReviewSummary('photocraft_edit', { expectedRevision: 4, edit: { ...edit, erase } }, target)
    expect(review(false).zh).toBe('海报 · v4 · 画笔绘制 #0')
    expect(review(true).en).toBe('海报 · v4 · Erase #0')
    expect(JSON.stringify(review(true))).not.toContain('sensitive text')
  })
})
