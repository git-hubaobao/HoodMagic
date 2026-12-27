import { describe, expect, it, vi } from 'vitest'
import type { PromptMaterialMentionDialect } from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { storyboardMentionBindingId, storyboardMentionMarker } from '../../../shared/workbench/storyboardMentions'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'

function fixture(dialect: PromptMaterialMentionDialect = 'seedance_at_material') {
  const draft = emptyStoryboardDraft()
  const document: StoryboardDocument = {
    book: { bookId: 'book', title: 'Book', schemaVersion: 1, revision: 1, structureRevision: 1, defaultsRevision: 1,
      defaults: { configuration: { modelConfigId: 'local-model', mode: 'reference', durationSeconds: 5, generateAudio: false, seed: 0 } },
      globalContext: '', createdAt: 'now', updatedAt: 'now' },
    rows: [{ rowId: 'row', bookId: 'book', orderKey: 0, shotNumber: '1', title: 'Shot', revision: 1 }],
    columns: [
      { columnId: 'text', bookId: 'book', title: 'Prompt', kind: 'text', binding: { kind: 'prompt', role: 'storyboard_video', semanticOrder: 0 }, revision: 1, options: [], generationDefaults: draft },
      ...['one', 'two'].map((id, i) => ({ columnId: id, bookId: 'book', title: 'Image ' + id, kind: 'image' as const, binding: { kind: 'reference' as const, role: 'reference_image' as const, semanticOrder: 10 + i }, revision: 1, options: [], generationDefaults: draft })),
    ],
    cells: [
      { cellId: 'text-cell', bookId: 'book', rowId: 'row', columnId: 'text', value: { kind: 'text', text: 'Use ' + storyboardMentionMarker('two-slot') + ' beside ' + storyboardMentionMarker('one-slot') + '. 图片 1 is literal.' }, valueRevision: 1, draft, draftRevision: 1, revision: 1 },
      ...['one', 'two'].map(id => ({ cellId: id + '-cell', bookId: 'book', rowId: 'row', columnId: id,
        value: { kind: 'media' as const, slots: [{ slotId: id + '-slot', selectedVersionId: id + '-version', role: 'reference_image' as const, order: 0, includedInVideoInput: true }] },
        valueRevision: 1, draft, draftRevision: 1, revision: 1 })),
    ],
  }
  const original = (contentId: string) => ({ contentId, mediaKind: 'image' as const, sha256: (contentId === 'one' ? 'a' : 'b').repeat(64), mimeType: 'image/png', sizeBytes: 8, width: 64, height: 64 })
  const resolveOriginal = vi.fn(async (contentId: string) => original(contentId))
  const getVersion = vi.fn(async (versionId: string) => {
    const id = versionId.split('-')[0]!
    return { versionId, cellId: id + '-cell', origin: 'import' as const, createdAt: 'now',
      mediaSource: { contentId: id, mediaKind: 'image' as const, name: id, availability: 'available' as const } }
  })
  const validateModel = vi.fn(async () => ({ capabilityVersion: 'current/1', mentionDialect: dialect, diagnostics: [] as { code: string; message: string; severity: 'error' }[] }))
  return { document, resolveOriginal, getVersion, validateModel, compiler: new StoryboardShotCompiler({ getVersion, resolveOriginal, validateModel }) }
}
describe('Storyboard stable mentions and imported frozen model rebind', () => {
  it('binds stable slots, not display names, column order or literal image numbers', async () => {
    const f = fixture(), compiled = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    expect(compiled.preview.prompt).toBe('Use @图片2 beside @图片1. 图片 1 is literal.')
    expect(compiled.mentions).toMatchObject([
      { bindingId: storyboardMentionBindingId('one-slot'), ordinal: 1, contentHash: 'a'.repeat(64) },
      { bindingId: storyboardMentionBindingId('two-slot'), ordinal: 2, contentHash: 'b'.repeat(64) },
    ])
    const reordered = await f.compiler.compile({ ...f.document, columns: [...f.document.columns].reverse().map(c => ({ ...c, title: 'renamed' })) }, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    expect(reordered.preview.semanticHash).toBe(compiled.preview.semanticHash)
    expect(reordered.mentions).toEqual(compiled.mentions)
  })
  it.each(['unsupported', 'ordered_audio_mentions'] as const)('fails closed for incompatible dialect %s', async dialect => {
    const f = fixture(dialect), result = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    expect(result.preview.state).toBe('incompatible')
    expect(result.preview.diagnostics.some(d => d.code.startsWith('material_mention_'))).toBe(true)
  })
  it.each([storyboardMentionMarker('missing-slot'), '{{hoodmagic:asset:one}}', '{{hoodmagic:material-ref:%ZZ}}'])('rejects missing, legacy and malformed markers: %s', async text => {
    const f = fixture(), result = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 }, prompt: { mode: 'replace', text } })
    expect(result.preview.state).toBe('incompatible')
  })
  it('rebinds only the model and re-compiles original structured text in the current dialect', async () => {
    const f = fixture(), frozen = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } }), before = structuredClone(frozen)
    f.getVersion.mockRejectedValue(Error('must not read changed live cells'))
    f.validateModel.mockResolvedValue({ capabilityVersion: 'current/2', mentionDialect: 'bailian_material', diagnostics: [] })
    const { modelConfigId: _oldModel, ...configuration } = frozen.preview.configuration
    const rebound = await f.compiler.rebindFrozen({ ...frozen, capabilityVersion: 'forged-old', preview: { ...frozen.preview, state: 'ready', configuration } }, 'current-local')
    expect(rebound.preview.prompt).toBe('Use 图2 beside 图1. 图片 1 is literal.')
    expect(rebound.preview.configuration).toMatchObject({ modelConfigId: 'current-local', durationSeconds: 5, generateAudio: false, seed: 0 })
    expect(rebound.promptSource).toBe(frozen.promptSource)
    expect(rebound.references).toEqual(frozen.references)
    expect(rebound.acceptedRevisions).toEqual(frozen.acceptedRevisions)
    expect(rebound.capabilityVersion).toBe('current/2')
    expect(frozen).toEqual(before)
    expect(f.getVersion).toHaveBeenCalledTimes(2)
  })
  it('does not trust imported readiness or capability claims', async () => {
    const f = fixture(), frozen = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    f.validateModel.mockResolvedValue({ capabilityVersion: 'unavailable', mentionDialect: 'unsupported', diagnostics: [{ code: 'storyboard_model_unavailable', message: 'Unavailable', severity: 'error' }] })
    expect((await f.compiler.rebindFrozen(frozen, 'gone')).preview.state).toBe('incompatible')
  })
  it.each(['sha256', 'mimeType', 'sizeBytes', 'width', 'height'] as const)('rejects changed original %s', async key => {
    const f = fixture(), frozen = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    f.resolveOriginal.mockImplementation(async contentId => ({ ...frozen.references.find(r => r.original.contentId === contentId)!.original, [key]: key === 'sha256' ? 'c'.repeat(64) : key === 'mimeType' ? 'video/mp4' : 9 }) as never)
    await expect(f.compiler.rebindFrozen(frozen, 'local')).rejects.toMatchObject({ code: 'storyboard_original_unavailable' })
  })
  it('rejects missing originals and frozen role/hash/identity tampering', async () => {
    const f = fixture(), frozen = await f.compiler.compile(f.document, 'row', { configuration: { modelConfigId: 'local-model', durationSeconds: 5, generateAudio: false, seed: 0 } })
    f.resolveOriginal.mockResolvedValue(undefined as never)
    await expect(f.compiler.rebindFrozen(frozen, 'local')).rejects.toMatchObject({ code: 'storyboard_original_unavailable' })
    await expect(f.compiler.rebindFrozen({ ...frozen, references: [{ ...frozen.references[0], role: 'postproduction' }] }, 'local')).rejects.toMatchObject({ code: 'storyboard_snapshot_mismatch' })
  })
})
