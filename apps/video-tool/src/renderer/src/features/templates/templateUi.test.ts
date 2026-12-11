import { describe, expect, it } from 'vitest'
import { TemplateSaveStageError, templateError, templateMutationRejected } from './templateUi'

describe('safe purge rejection and recovery messages', () => {
  it.each(['template_operation_in_progress', 'template_not_in_trash', 'template_missing', 'template_purged', 'operation_conflict'])('recognizes %s as known rejection, not a lost reply', code => {
    expect(templateMutationRejected({ code })).toBe(true)
  })
  it('explains a busy operation without exposing a raw error and does not infer missing means success', () => {
    expect(templateError({ code: 'template_operation_in_progress', message: 'PRIVATE' }, 'zh')).toContain('未完成操作')
    expect(templateError({ code: 'template_missing' }, 'en')).not.toContain('deleted successfully')
    expect(templateMutationRejected({ code: 'template_operation_failed' })).toBe(false)
    expect(templateError({ message: 'PRIVATE' }, 'en')).not.toContain('PRIVATE')
  })
  it('explains an undecodable original with a safe rebind action in both languages', () => {
    const error = { code: 'project_source_media_invalid', message: 'PRIVATE C:/user/original.mp4' }
    expect(templateError(error, 'zh')).toContain('重新绑定')
    expect(templateError(error, 'en')).toContain('Rebind a readable original')
    expect(templateError(error, 'zh')).not.toContain('PRIVATE')
    expect(templateError(error, 'en')).not.toContain('PRIVATE')
  })
})

describe('processed timeline template failures', () => {
  it('explains fixed-only outputs and distinguishes them from portable project capture', () => {
    expect(templateError({ code: 'sequence_output_template_fixed_only' }, 'zh')).toContain('只能作为固定素材')
    expect(templateError({ code: 'sequence_output_template_fixed_only' }, 'en')).toContain('can only be used as fixed media')
    expect(templateError({ code: 'project_sequence_output_not_portable' }, 'en')).toContain('Select the timeline')
  })
  it('shows the exact slot requirements and identifies the missing fixed original', () => {
    const original = `${'a'.repeat(64)}.mp4`
    expect(templateError({ code: 'template_original_missing', message: `The fixed original ${original} is missing or has changed.` }, 'en')).toContain(original)
    expect(templateError({ code: 'sequence_recipe_audio_track_missing', message: 'Main video requires audio track 2.' }, 'zh')).toContain('「Main video」槽位的源视频缺少所需音轨 2')
    expect(templateError(new TemplateSaveStageError('query', 'sequence_recipe_trim_out_of_range', 'Main video requires 5000 ms. The source has 3000 ms.'), 'en')).toContain('“Main video” requires at least 5000 ms; the source has only 3000 ms')
    expect(templateError({ code: 'template_original_missing', message: 'PRIVATE C:/user/original.mp4' }, 'en')).not.toContain('PRIVATE')
  })
})
