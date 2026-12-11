import { describe, expect, it } from 'vitest'
import * as core from './index'

const revision = 'a'.repeat(64)
const frame = (id: string, timestamp: number, description: string) => ({
  entryId: id,
  description,
  objects: [],
  frame: {
    id: `frame-${id}`,
    sourceRevision: revision,
    timestamp,
    requestedTimestamp: timestamp,
    width: 640,
    height: 480,
    durationSeconds: 10,
    previewUrl: 'local-preview',
  },
})
const document: core.VideoAnnotationDocument = {
  schemaVersion: 2,
  reference: { id: 'document', version: 1, sourceRevision: revision },
  source: { kind: 'asset', assetId: 'source' },
  keyframes: [frame('late', 7, '描述修改内容'), frame('early', 2, 'keep\nall text')],
}

describe('single video annotation prompt contract', () => {
  it('migrates legacy descriptions in saved order and preserves every authored character exactly once', () => {
    const migrated = core.migrateVideoAnnotationPrompt(' overall\ntext ', document, undefined, 'temporary text')
    expect(migrated.prompt).toBe(
      '{{hoodmagic:material-ref:annotation-late}}描述修改内容\n{{hoodmagic:material-ref:annotation-early}}keep\nall text\n overall\ntext \ntemporary text',
    )
    expect(migrated.annotationPrompt.bindings.map((binding) => binding.entryId)).toEqual(['late', 'early'])
    expect(
      core.migrateVideoAnnotationPrompt(migrated.prompt, document, migrated.annotationPrompt, 'temporary text'),
    ).toEqual(migrated)
  })
  it('supports annotation markers with the shared stable material parser', () => {
    expect(core.encodeWorkflowMaterialMention('annotation-late')).toBe('{{hoodmagic:material-ref:annotation-late}}')
    expect(core.parseWorkflowMaterialMentions('before {{hoodmagic:material-ref:annotation-late}} after')).toMatchObject(
      [
        { type: 'text', text: 'before ' },
        { type: 'material', bindingId: 'annotation-late' },
        { type: 'text', text: ' after' },
      ],
    )
  })
  it('strictly validates prompt schema and binding identity without accepting renderer image URLs', () => {
    const binding = {
      bindingId: 'annotation-late',
      entryId: 'late',
      frameId: 'frame-late',
      sourceRevision: revision,
      timestamp: 7,
    }
    expect(
      core.parseVideoOperationParameters({ annotationPrompt: { schemaVersion: 1, bindings: [binding] } }),
    ).toMatchObject({
      annotationPrompt: { schemaVersion: 1, bindings: [binding] },
    })
    expect(
      core.parseVideoOperationParameters({ annotationPrompt: { schemaVersion: 99, bindings: [] } }),
    ).toBeUndefined()
    expect(
      core.parseVideoOperationParameters({
        annotationPrompt: { schemaVersion: 1, bindings: [{ ...binding, url: 'https://untrusted' }] },
      }),
    ).toBeUndefined()
  })
  it('handles empty drafts, free temporary prose and explicit new documents without recompiling legacy fields', () => {
    expect(core.migrateVideoAnnotationPrompt('', undefined)).toEqual({
      prompt: '',
      annotationPrompt: { schemaVersion: 1, bindings: [] },
    })
    expect(core.migrateVideoAnnotationPrompt('text', undefined, undefined, '描述修改内容')).toMatchObject({
      prompt: 'text\n描述修改内容',
    })
    expect(core.migrateVideoAnnotationPrompt('text', { ...document, schemaVersion: 3 })).toMatchObject({
      prompt: 'text',
      annotationPrompt: { bindings: [] },
    })
    const duplicateTime = {
      ...document,
      keyframes: [frame('first', 2, ''), frame('second', 2, 'same time, different image')],
    }
    expect(core.migrateVideoAnnotationPrompt('', duplicateTime).annotationPrompt.bindings).toHaveLength(2)
  })
  it('rebinds copied frame IDs by stable entry/time while preserving the original prompt positions', () => {
    const initial = core.migrateVideoAnnotationPrompt('text', document)
    const copy = {
      ...document,
      keyframes: document.keyframes.map((item) => ({ ...item, frame: { ...item.frame, id: `copy-${item.frame.id}` } })),
    }
    expect(
      core.rebindVideoAnnotationPrompt(initial.annotationPrompt, copy).bindings.map((binding) => binding.frameId),
    ).toEqual(['copy-frame-late', 'copy-frame-early'])
    expect(() => core.rebindVideoAnnotationPrompt(initial.annotationPrompt, { ...copy, keyframes: [] })).toThrow(
      'unavailable',
    )
  })
})
