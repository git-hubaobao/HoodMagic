import { describe, expect, it } from 'vitest'
import type { StoryboardCell, StoryboardCellVersion, StoryboardMediaSlot } from '../../../../shared/workbench/storyboardContracts'
import { storyboardVersionAdoptionOperation } from './storyboardVersionAdoption'

const slot = (slotId: string, selectedVersionId: string, order = 0): StoryboardMediaSlot => ({ slotId, selectedVersionId, order, role: 'reference_image', includedInVideoInput: true })
const cell = (slots: readonly StoryboardMediaSlot[]): StoryboardCell => ({ bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell',
  revision: 1, valueRevision: 1, draftRevision: 1, draft: { prompt: 'Retained draft', parameters: {}, contextSelections: [], mediaSelections: [] }, value: { kind: 'media', slots } })
const candidate = (versionId = 'candidate'): StoryboardCellVersion => ({ versionId, cellId: 'cell', origin: 'generation', createdAt: '2026-10-23T00:00:00Z',
  mediaSource: { contentId: versionId + '.png', mediaKind: 'image', name: versionId, availability: 'available' } })
const snapshot = (slots: readonly StoryboardMediaSlot[]): StoryboardCellVersion => ({ versionId: 'snapshot', cellId: 'cell', origin: 'restore', createdAt: '2026-10-22T00:00:00Z', value: { kind: 'media', slots } })
const base = { kind: 'adoptCellVersion', cellId: 'cell', versionId: 'candidate' }

describe('Storyboard history adoption without a visible material-slot selector', () => {
  it('reuses the sole compatible current slot', () => {
    expect(storyboardVersionAdoptionOperation(cell([slot('current-slot', 'old')]), candidate(), [])).toEqual({ ...base, slotId: 'current-slot' })
  })
  it('finds the original stable slot from an unchanged historical value snapshot', () => {
    const current = cell([slot('unrelated-slot', 'other', 20), slot('original-slot', 'newer', 10)])
    const original = snapshot([slot('original-slot', 'candidate'), slot('unrelated-slot', 'other')]), versions = [candidate(), original]
    const before = structuredClone({ current, versions })
    expect(storyboardVersionAdoptionOperation(current, versions[0]!, versions)).toEqual({ ...base, slotId: 'original-slot' })
    expect({ current, versions }).toEqual(before)
  })
  it('preserves multiple current originals when the candidate has no unique original slot', () => {
    expect(storyboardVersionAdoptionOperation(cell([slot('a', 'one'), slot('b', 'two')]), candidate(), [])).toEqual(base)
  })
  it('does not replace the remaining unrelated slot when the original slot was removed', () => {
    expect(storyboardVersionAdoptionOperation(cell([slot('other', 'two')]), candidate(), [snapshot([slot('removed-original', 'candidate')])])).toEqual(base)
  })
  it('appends when a candidate belonged to two original slots and the target is ambiguous', () => {
    expect(storyboardVersionAdoptionOperation(cell([slot('a', 'one'), slot('b', 'two')]), candidate(), [snapshot([slot('a', 'candidate'), slot('b', 'candidate')])])).toEqual(base)
  })
  it('does not replace an audio original with an image candidate', () => {
    expect(storyboardVersionAdoptionOperation(cell([{ ...slot('audio', 'audio-old'), role: 'reference_audio' }]), candidate(), [])).toEqual(base)
  })
  it('keeps an already adopted version attached to its existing slot', () => {
    expect(storyboardVersionAdoptionOperation(cell([slot('a', 'one'), slot('selected', 'candidate')]), candidate(), [])).toEqual({ ...base, slotId: 'selected' })
  })
  it('adopts a whole historical multi-material value by exact version identity', () => {
    const version = { ...snapshot([slot('old-a', 'one'), slot('old-b', 'two')]), versionId: 'candidate' }
    expect(storyboardVersionAdoptionOperation(cell([slot('current', 'three')]), version, [version])).toEqual(base)
  })
  it('keeps text and motion text adoption independent from media slots', () => {
    const target: StoryboardCell = { ...cell([slot('motion-image', 'old')]), value: { kind: 'motion', text: 'New current motion', slots: [slot('motion-image', 'old')] } }
    const version: StoryboardCellVersion = { versionId: 'candidate', cellId: 'cell', origin: 'generation', createdAt: '', text: 'Historical motion' }
    expect(storyboardVersionAdoptionOperation(target, version, [version])).toEqual(base)
    expect(target.value).toEqual({ kind: 'motion', text: 'New current motion', slots: [slot('motion-image', 'old')] })
  })
  it('does not reuse another cell historical slot', () => {
    const foreign = { ...snapshot([slot('a', 'candidate')]), cellId: 'other-cell' }
    expect(storyboardVersionAdoptionOperation(cell([slot('a', 'one'), slot('b', 'two')]), candidate(), [foreign])).toEqual(base)
  })
  it('rejects a candidate owned by a different stable cell', () => {
    expect(() => storyboardVersionAdoptionOperation(cell([]), { ...candidate(), cellId: 'other-cell' }, [])).toThrow('storyboard_version_missing')
  })
})
