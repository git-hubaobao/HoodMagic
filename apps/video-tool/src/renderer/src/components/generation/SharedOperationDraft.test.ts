import { describe, expect, it } from 'vitest'
import {
  cloneOperationDraft,
  mergeOperationDraftSnapshot,
  replaceOperationSource,
  replaceVideoOperationSourcePrompt,
  type SharedOperationDraft,
} from './SharedOperationDraft'
import { isVideoDurationValid } from './VideoDurationPicker'

const draft: SharedOperationDraft = {
  prompt: 'Edit',
  modelConfigId: 'm',
  duration: 5,
  resolution: '720p',
  outputFormat: 'mov',
  direction: 'forward',
  source: { kind: 'asset', assetId: 'old' },
  referenceAssetIds: ['new', 'reference'],
  editRange: { startSeconds: 1, endSeconds: 3 },
  annotationDocument: { id: 'doc', version: 1, sourceRevision: 'old-content' },
  attachments: [{ kind: 'web_link', url: 'https://example.com' }],
}

describe('host-owned operation draft values', () => {
  it('invalidates old temporal bindings and deduplicates a replacement primary source without changing the original', () => {
    const next = replaceOperationSource(draft, { kind: 'asset', assetId: 'new' })
    expect(next.editRange).toBeUndefined()
    expect(next.annotationDocument).toBeUndefined()
    expect(draft.annotationDocument?.id).toBe('doc')
    expect(next.referenceAssetIds).toEqual(['reference'])
    expect(next.outputFormat).toBe('mov')
    expect(draft.editRange).toEqual({ startSeconds: 1, endSeconds: 3 })
  })
  it('copies arrays and nested attachments before a cancelled editing transaction', () => {
    const copy = cloneOperationDraft(draft)
    copy.referenceAssetIds!.push('extra')
    copy.attachments!.splice(0, 1)
    expect(draft.referenceAssetIds).toEqual(['new', 'reference'])
    expect(draft.attachments).toHaveLength(1)
  })
  it('merges only actual local field changes and preserves a remote atomic prompt snapshot', () => {
    const local = { ...cloneOperationDraft(draft), watermark: true }
    delete local.editRange
    const remote = {
      ...cloneOperationDraft(draft),
      modelConfigId: 'new-model',
      duration: 9,
      prompt: 'remote full prompt',
      annotationPrompt: { schemaVersion: 1 as const, bindings: [] },
      annotationDocument: { ...draft.annotationDocument!, version: 2 },
      attachments: [{ kind: 'web_link' as const, url: 'https://example.com/new' }],
    }
    const merged = mergeOperationDraftSnapshot(draft, local, remote)
    expect(merged).toMatchObject({
      modelConfigId: 'new-model',
      duration: 9,
      watermark: true,
      prompt: remote.prompt,
      annotationPrompt: remote.annotationPrompt,
      annotationDocument: remote.annotationDocument,
      attachments: remote.attachments,
    })
    expect(merged).not.toHaveProperty('editRange')
    merged.attachments!.splice(0, 1)
    expect(remote.attachments).toHaveLength(1)
  })
  it('keeps an actual local prompt edit with its bindings and document as a group', () => {
    const local = { ...draft, prompt: 'local text' }
    const remote = { ...draft, duration: 9, annotationDocument: { ...draft.annotationDocument!, version: 2 } }
    const merged = mergeOperationDraftSnapshot(draft, local, remote)
    expect(merged.prompt).toBe('local text')
    expect(merged.annotationDocument).toEqual(draft.annotationDocument)
    expect(merged.duration).toBe(9)
  })
  it('drops only old frame references when replacing a source and preserves surrounding free text', () => {
    const binding = {
      bindingId: 'annotation-a',
      entryId: 'entry-a',
      frameId: 'frame-a',
      sourceRevision: 'old',
      timestamp: 1,
    }
    const annotated = {
      ...draft,
      prompt: '前文{{hoodmagic:material-ref:annotation-a}}后文',
      annotationPrompt: { schemaVersion: 1 as const, bindings: [binding] },
    }
    const next = replaceOperationSource(annotated, { kind: 'asset', assetId: 'new' })
    expect(next.prompt).toBe('前文后文')
    expect(next).not.toHaveProperty('annotationPrompt')
    expect(annotated.annotationPrompt.bindings).toEqual([binding])
  })
  it('replaces an imported source archive by value identity before restoring newer edits', () => {
    const source = { kind: 'asset' as const, assetId: 'imported-A' }
    const current = {
      generationMode: 'edit' as const,
      primarySource: source,
      prompt: 'New A edits',
      videoOperationSourceDrafts: {
        'old-key-before-portable-remap': { generationMode: 'edit' as const, primarySource: source, prompt: 'Old A' },
      },
    }
    const switched = replaceVideoOperationSourcePrompt(current, { kind: 'asset', assetId: 'B' })
    const restored = replaceVideoOperationSourcePrompt(switched, source)
    expect(restored.prompt).toBe('New A edits')
    expect(
      Object.values(restored.videoOperationSourceDrafts).filter(
        (draft) => draft.primarySource?.assetId === 'imported-A',
      ),
    ).toHaveLength(1)
  })
  it('validates duration against model bounds, step, and actual automatic support', () => {
    const capabilities = { durationMin: 4, durationMax: 15, durationStep: 1, allowSmartDuration: false }
    expect([4, 5, 15].every((duration) => isVideoDurationValid(duration, capabilities))).toBe(true)
    expect([-1, 3, 16, 180, 4.5, Number.NaN].every((duration) => !isVideoDurationValid(duration, capabilities))).toBe(
      true,
    )
    expect(isVideoDurationValid(-1, { ...capabilities, allowSmartDuration: true })).toBe(true)
    expect(isVideoDurationValid(-1, capabilities, true)).toBe(true)
  })
})
