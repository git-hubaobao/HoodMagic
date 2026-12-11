import { describe, expect, it } from 'vitest'
import { videoEditorCopy } from './videoEditor'

describe('video-editor field feedback copy', () => {
  it('covers the same short, non-empty keys in both languages', () => {
    const zh = videoEditorCopy('zh')
    const en = videoEditorCopy('en')
    expect(Object.keys(zh)).toEqual(Object.keys(en))
    for (const copy of [zh, en]) {
      expect(Object.values(copy).every((value) => value.trim().length > 0)).toBe(true)
      expect(Object.values(copy).join(' ')).not.toMatch(
        /主素材已绑定|Primary source bound|不会自动切换厂商|Providers are never switched/,
      )
    }
  })

  it('keeps choosing a model, having no models, and checking an uncertain task distinct', () => {
    expect(videoEditorCopy('zh')).toMatchObject({
      chooseModel: '选择编辑模型',
      noEditingModels: '暂无可用的编辑模型。',
      checkTaskStatus: '请先在原聊天检查任务状态。',
    })
    expect(videoEditorCopy('en')).toMatchObject({
      chooseModel: 'Choose editing model',
      noEditingModels: 'No editing models are available.',
      checkTaskStatus: 'Check the task status in the original Chat first.',
    })
  })
})
