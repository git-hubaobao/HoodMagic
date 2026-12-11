import { describe, expect, it } from 'vitest'
import type { StoryboardCell, StoryboardCellValue, StoryboardCellVersion } from '../../../../shared/workbench/storyboardContracts'
import { storyboardCellHistoryItems } from './storyboardHistoryProjection'

const cell: StoryboardCell = {
  bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell', revision: 1, valueRevision: 1, draftRevision: 1,
  value: { kind: 'empty' }, draft: { prompt: 'Keep draft', parameters: {}, contextSelections: [], mediaSelections: [] },
}
const text = (versionId: string, patch: Partial<StoryboardCellVersion> = {}): StoryboardCellVersion => ({
  versionId, cellId: cell.cellId, origin: 'generation', createdAt: '2026-10-23T00:00:00Z', text: 'Saved original',
  sourceRunId: 'run-' + versionId, sourceArtifactId: 'artifact-' + versionId, frozenInputId: 'input-' + versionId, ...patch,
})
const snapshot = (versionId: string, value: StoryboardCellValue, patch: Partial<StoryboardCellVersion> = {}): StoryboardCellVersion => ({
  versionId, cellId: cell.cellId, origin: 'restore', createdAt: '2026-10-23T00:01:00Z', value, ...patch,
})
const media = (versionId: string, patch: Partial<StoryboardCellVersion> = {}): StoryboardCellVersion => ({
  versionId, cellId: cell.cellId, origin: 'import', createdAt: '2026-10-23T00:00:00Z',
  mediaSource: { contentId: 'same-shared-bytes', mediaKind: 'image', name: versionId, availability: 'available' }, ...patch,
})
const slot = (selectedVersionId: string) => ({ slotId: 'stable-slot', selectedVersionId, role: 'reference_image' as const, order: 0, includedInVideoInput: true })
const ids = (versions: readonly StoryboardCellVersion[], owner = cell) => storyboardCellHistoryItems(owner, versions).map(item => item.version.versionId)

describe('Storyboard history content projection', () => {
  it.each<StoryboardCellValue>([
    { kind: 'empty' }, { kind: 'text', text: ' \n\t' }, { kind: 'media', slots: [] },
    { kind: 'media', slots: [slot('candidate')] }, { kind: 'motion', text: '', slots: [slot('candidate')] },
    { kind: 'scalar', value: null }, { kind: 'inherited', value: { mode: 'inherit' } },
  ])('does not fabricate a card for the noncontent value %j', value => {
    expect(ids([snapshot('body-snapshot', value)])).toEqual([])
  })

  it('omits blank text and foreign cells but preserves complete nonempty historical values', () => {
    const versions = [text('blank', { text: '\t\n' }), text('foreign', { cellId: 'other' }),
      snapshot('manual', { kind: 'text', text: '  Exact spacing\n完整正文  ' }, { origin: 'manual' }),
      snapshot('zero', { kind: 'scalar', value: 0 }), snapshot('false', { kind: 'scalar', value: false })]
    const result = storyboardCellHistoryItems(cell, versions)
    expect(result.map(item => [item.version.versionId, item.text])).toEqual([
      ['manual', '  Exact spacing\n完整正文  '], ['zero', '0'], ['false', 'false'],
    ])
  })

  it('shows the adopted image original once while retaining its slot-only snapshot and source identities', () => {
    const original = media('original'), body = snapshot('body', { kind: 'media', slots: [slot(original.versionId)] })
    const versions = Object.freeze([body, original]), before = JSON.stringify(versions)
    const result = storyboardCellHistoryItems({ ...cell, value: body.value!, currentValueVersionId: body.versionId }, versions)
    expect(result).toEqual([{ version: original, text: '', adopted: true }])
    expect(JSON.stringify(versions)).toBe(before)
    expect(result[0]!.version).toBe(original)
  })

  it('shows a generated text artifact once after multiple real adoption snapshots', () => {
    const original = text('original'), provenance = { sourceRunId: original.sourceRunId!, frozenInputId: original.frozenInputId! }
    const first = snapshot('first-body', { kind: 'text', text: original.text! }, provenance)
    const second = snapshot('second-body', { kind: 'text', text: original.text! }, provenance)
    const result = storyboardCellHistoryItems({ ...cell, value: second.value!, currentValueVersionId: second.versionId }, [second, first, original])
    expect(result).toEqual([{ version: original, text: original.text, adopted: true }])
  })

  it('supports old text-to-motion snapshots without changing media slots or the candidate identity', () => {
    const original = text('original'), body = snapshot('legacy', { kind: 'motion', text: original.text!, slots: [slot('video')] }, { sourceRunId: original.sourceRunId! })
    const result = storyboardCellHistoryItems({ ...cell, value: body.value!, currentValueVersionId: body.versionId }, [body, original])
    expect(result).toEqual([{ version: original, text: original.text, adopted: true }])
    expect(body.value).toMatchObject({ slots: [{ selectedVersionId: 'video' }] })
  })

  it('does not merge equal text from separate generations, manual edits or missing provenance', () => {
    const a = text('a'), b = text('b'), manual = snapshot('manual', { kind: 'text', text: a.text! }, { origin: 'manual' })
    const unknown = snapshot('unknown', { kind: 'text', text: a.text! })
    expect(ids([a, b, manual, unknown])).toEqual(['a', 'b', 'manual', 'unknown'])
  })

  it('does not merge mismatched input identities or text edited after adoption', () => {
    const original = text('original')
    const wrongInput = snapshot('wrong-input', { kind: 'text', text: original.text! }, { sourceRunId: original.sourceRunId!, frozenInputId: 'different-input' })
    const changedText = snapshot('changed-text', { kind: 'text', text: original.text! + ' new edit' }, { sourceRunId: original.sourceRunId! })
    expect(ids([wrongInput, changedText, original])).toEqual(['wrong-input', 'changed-text', 'original'])
  })

  it('keeps an ambiguous multi-artifact snapshot until exact artifact provenance resolves it', () => {
    const a = text('a', { sourceRunId: 'same-run' }), b = text('b', { sourceRunId: 'same-run' })
    const ambiguous = snapshot('ambiguous', { kind: 'text', text: a.text! }, { sourceRunId: 'same-run' })
    expect(ids([ambiguous, a, b])).toEqual(['ambiguous', 'a', 'b'])
    expect(ids([{ ...ambiguous, sourceArtifactId: a.sourceArtifactId! }, a, b])).toEqual(['a', 'b'])
  })

  it('retains repeated import events that share original bytes, names and timestamps', () => {
    const a = media('upload-one'), b = media('upload-two')
    expect(ids([a, b])).toEqual(['upload-one', 'upload-two'])
  })

  it('merges old aliases only for the same exact run, artifact and original and maps the adopted alias', () => {
    const a = media('a', { sourceRunId: 'run', sourceArtifactId: 'artifact' })
    const alias = { ...a, versionId: 'old-alias', mediaSource: { ...a.mediaSource!, sourceRunId: 'run', sourceArtifactId: 'artifact' } }
    const owner = { ...cell, value: { kind: 'media' as const, slots: [slot(alias.versionId)] } }
    const result = storyboardCellHistoryItems(owner, [a, alias])
    expect(result).toEqual([{ version: a, text: '', adopted: true }])
    expect(ids([a, { ...alias, mediaSource: { ...alias.mediaSource, contentId: 'different-original' } }])).toEqual(['a', 'old-alias'])
  })

  it('retains actual missing and pending originals with their identity for a disabled action and explanation', () => {
    const missing = media('missing'), pending = media('pending')
    expect(ids([{ ...missing, mediaSource: { ...missing.mediaSource!, availability: 'missing' } },
      { ...pending, mediaSource: { ...pending.mediaSource!, availability: 'pending' } }])).toEqual(['missing', 'pending'])
  })

  it('prefers the available representative of a proven legacy alias without losing the selected alias', () => {
    const available = media('available', { sourceRunId: 'run', sourceArtifactId: 'artifact' })
    const missing = { ...available, versionId: 'missing-alias', mediaSource: { ...available.mediaSource!, availability: 'missing' as const } }
    const owner = { ...cell, value: { kind: 'media' as const, slots: [slot(missing.versionId)] } }
    expect(storyboardCellHistoryItems(owner, [missing, available])).toEqual([{ version: available, text: '', adopted: true }])
  })

  it('does not mark a stale persisted text selection as adopted after the user starts editing it', () => {
    const original = text('original')
    const result = storyboardCellHistoryItems({ ...cell, currentValueVersionId: original.versionId, value: { kind: 'text', text: 'New local edit' } }, [original])
    expect(result[0]!.adopted).toBe(false)
  })
})
