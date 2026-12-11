import { describe, expect, it } from 'vitest'
import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardShotPreview } from '../../../../../shared/workbench/storyboardContracts'
import { projectStoryboardVideoNode, storyboardVideoControlPatch } from './storyboardVideoProjection'

const node = (): WorkflowVideoGenerationNode => ({
  id: 'video', type: 'video_generation', position: { x: 0, y: 0 },
  data: { label: 'Video', prompt: 'Old local text', modelConfigId: 'chosen-model', generationMode: 'reference',
    ratio: '16:9', resolution: '720p', duration: 5, generateAudio: false, enableWebSearch: false,
    watermark: false, returnLastFrame: false, seed: 17, storyboardInput: { overrides: {} } },
})
const preview = (contextPrompt = 'Context one\n\nContext two'): StoryboardShotPreview => ({
  bookId: 'book', rowId: 'row', state: 'ready', prompt: `Row description\n\nCamera movement\n\n${contextPrompt}`,
  contextPrompt, segments: [], configuration: { modelConfigId: 'row-model', mode: 'reference', aspectRatio: '9:16', resolution: '1080p', durationSeconds: 8, generateAudio: true },
  references: [], diagnostics: [], contextToken: 'token', semanticHash: 'hash',
})

describe('connected storyboard prompt and parameter projection', () => {
  it('does not display a dormant local seed when the effective row has no seed', () => {
    expect(projectStoryboardVideoNode(node(), preview()).data).not.toHaveProperty('seed')
  })

  it('removes an explicitly cleared seed while preserving a meaningful zero', () => {
    const target = node()
    target.data.storyboardInput = { overrides: { configuration: { seed: null } } }
    expect(projectStoryboardVideoNode(target, { ...preview(), configuration: { ...preview().configuration, seed: 0 } }).data).not.toHaveProperty('seed')
    target.data.storyboardInput = { overrides: { configuration: { seed: 0 } } }
    expect(projectStoryboardVideoNode(target, preview()).data.seed).toBe(0)
  })

  it('keeps connected text after an existing replacement prompt in the displayed value', () => {
    const target = node()
    target.data.storyboardInput = { overrides: { prompt: { mode: 'replace', text: 'Edited row base' } } }
    expect(projectStoryboardVideoNode(target, preview()).data.prompt).toBe('Edited row base\n\nContext one\n\nContext two')
  })

  it('saves only edited target text while preserving connected context exactly once', () => {
    const target = node(), source = preview(), edited = 'Edited row base\n\n' + source.contextPrompt
    const patch = storyboardVideoControlPatch(target, { prompt: edited }, source)
    expect(patch.storyboardInput?.overrides.prompt).toEqual({ mode: 'replace', text: 'Edited row base' })
    const saved = { ...target, data: { ...target.data, ...patch } }
    expect(projectStoryboardVideoNode(saved, source).data.prompt).toBe(edited)
    expect(projectStoryboardVideoNode(saved, preview('New upstream context')).data.prompt).toBe('Edited row base\n\nNew upstream context')
  })

  it('keeps a newly typed replacement base while appending the current connection', () => {
    const target = node(), source = preview()
    const patch = storyboardVideoControlPatch(target, { prompt: 'Fresh base' }, source)
    expect(projectStoryboardVideoNode({ ...target, data: { ...target.data, ...patch } }, source).data.prompt).toBe('Fresh base\n\nContext one\n\nContext two')
    expect(target.data.prompt).toBe('Old local text')
  })

  it('does not duplicate the unchanged connected context when an edit touches the displayed suffix', () => {
    const target = node(), source = preview()
    const edited = source.prompt.replace('Context one', 'Context one edited in the target')
    const patch = storyboardVideoControlPatch(target, { prompt: edited }, source)
    const projected = projectStoryboardVideoNode({ ...target, data: { ...target.data, ...patch } }, source)
    expect(projected.data.prompt?.match(/Context two/g)).toHaveLength(1)
    expect(source.contextPrompt).toBe('Context one\n\nContext two')
  })

  it('preserves a paste across row and context text without appending the same context again', () => {
    const target = node(), source = preview()
    const edited = 'Row description\n\nCamera changed\n\nContext one edited\n\nContext two'
    const patch = storyboardVideoControlPatch(target, { prompt: edited }, source)
    expect(patch.storyboardInput?.overrides.prompt).toEqual({
      mode: 'replace', text: edited, contextEdit: { sourceText: source.contextPrompt, text: '' },
    })
    const saved = { ...target, data: { ...target.data, ...patch } }
    expect(projectStoryboardVideoNode(saved, source).data.prompt).toBe(edited)
    const next = storyboardVideoControlPatch(saved, { prompt: edited.replace('Camera changed', 'Camera revised') }, source)
    expect(projectStoryboardVideoNode({ ...saved, data: { ...saved.data, ...next } }, source).data.prompt)
      .toBe(edited.replace('Camera changed', 'Camera revised'))
  })
})
