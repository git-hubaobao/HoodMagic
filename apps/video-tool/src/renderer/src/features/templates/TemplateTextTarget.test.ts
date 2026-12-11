import { describe, expect, it, vi } from 'vitest'
import { TemplateTextTarget, TemplateTextTargetError, type TemplateTextOwner } from './TemplateTextTarget'

const chat: TemplateTextOwner = { kind: 'chat', workspaceItemId: 'chat-A', field: 'imagePrompt' }
describe('captured text-only template targets', () => {
  it('inserts literal Unicode and variables at the captured selection without changing surrounding text', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, '前缀 [replace] 后缀', set)
    const captured = target.capture('图片提示词', { start: 3, end: 12 })
    captured.apply('你好 {{subject}}\n世界', 'insert')
    expect(set).toHaveBeenCalledExactlyOnceWith('前缀 你好 {{subject}}\n世界 后缀')
    expect(captured.originalText).toBe('前缀 [replace] 后缀')
  })
  it('replaces only the selected field and accepts no model or reference mutation', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'Old prompt', set)
    target.capture('Prompt').apply('New prompt', 'replace')
    expect(set).toHaveBeenCalledExactlyOnceWith('New prompt')
  })
  it('rejects a stale capture after the user edits a new draft', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'A', set); const capture = target.capture('Prompt')
    target.update(chat, 'B', set)
    expect(() => capture.apply('Template', 'replace')).toThrow(TemplateTextTargetError)
    expect(set).not.toHaveBeenCalled()
  })
  it.each([
    { kind: 'chat', workspaceItemId: 'chat-B', field: 'imagePrompt' },
    { kind: 'chat', workspaceItemId: 'chat-A', field: 'videoPrompt' },
    { kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: 'workflow-A', nodeId: 'node-A', field: 'prompt' },
  ] as const)('does not write into a different owner or field: %j', (owner) => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'Same value', set); const capture = target.capture('Prompt')
    target.update(owner, 'Same value', set)
    expect(() => capture.apply('Template', 'replace')).toThrow(TemplateTextTargetError)
    expect(set).not.toHaveBeenCalled()
  })
  it('rejects closed and reopened targets, even when the text and owner match again', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'A', set); const capture = target.capture('Prompt')
    target.close(); target.activate(); target.update(chat, 'A', set)
    expect(() => capture.apply('Template', 'insert')).toThrow(TemplateTextTargetError)
    expect(set).not.toHaveBeenCalled()
  })
  it('tracks explicit A-B-A edits that React might batch into the original visible value', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'A', set); const capture = target.capture('Prompt')
    target.invalidate(); target.update(chat, 'A', set)
    expect(() => capture.apply('Template', 'replace')).toThrow(TemplateTextTargetError)
  })
  it('consumes a capture before calling the editor, so duplicate clicks cannot apply twice', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    target.update(chat, 'Start', set); const capture = target.capture('Prompt')
    capture.apply('+', 'insert')
    expect(() => capture.apply('+', 'insert')).toThrow(TemplateTextTargetError)
    expect(set).toHaveBeenCalledExactlyOnceWith('Start+')
  })
  it('rejects invalid selections and unsupported application modes', () => {
    const target = new TemplateTextTarget(); target.update(chat, 'ABC', vi.fn())
    for (const selection of [{ start: -1, end: 0 }, { start: 0, end: 4 }, { start: 2, end: 1 }, { start: 0.5, end: 1 }]) expect(() => target.capture('Prompt', selection)).toThrow()
    expect(() => target.capture('Prompt').apply('Text', 'model' as never)).toThrow(TypeError)
  })
  it('binds Storyboard templates to the original stable cell and lyric field', () => {
    const target = new TemplateTextTarget(), set = vi.fn()
    const owner = { kind: 'storyboard' as const, bookId: 'book', rowId: 'row', columnId: 'audio', cellId: 'cell', field: 'audio:music:lyrics' }
    target.update(owner, 'First verse', set)
    target.capture('Lyrics').apply('New verse', 'replace')
    expect(set).toHaveBeenCalledExactlyOnceWith('New verse')
    for (const changed of [{ ...owner, cellId: 'other-cell' }, { ...owner, bookId: 'other-book' }, { ...owner, field: 'audio:prompt' }]) {
      target.update(owner, 'Same value', set)
      const capture = target.capture('Lyrics')
      target.update(changed, 'Same value', set)
      expect(() => capture.apply('Late verse', 'replace')).toThrow(TemplateTextTargetError)
    }
    expect(set).toHaveBeenCalledTimes(1)
  })
})
