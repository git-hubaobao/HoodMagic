import type {
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationSaveRequest,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createVideoAnnotationExternalChange,
  type VideoAnnotationExternalMutation,
} from './videoAnnotationExternalHistory'

const initial: VideoAnnotationDocument = {
  schemaVersion: 2,
  reference: { id: 'doc-1', version: 1, sourceRevision: 'source-v1' },
  source: { kind: 'asset', assetId: 'source' },
  editRange: { startSeconds: 0, endSeconds: 4 },
  keyframes: ['a', 'b'].map((id, index) => ({
    entryId: `entry-${id}`,
    description: `自己的${id}说明`,
    frame: {
      id: `frame-${id}`,
      timestamp: index * 3,
      requestedTimestamp: index * 3,
      width: 360,
      height: 640,
      durationSeconds: 4,
      sourceRevision: 'source-v1',
      previewUrl: `frame-${id}.png`,
    },
    objects: [{ id: `mark-${id}`, type: 'text', text: '旧文字', color: '#ff0000', width: 0.01, points: [] }],
  })),
}

function fixture() {
  let document = structuredClone(initial)
  let expected: VideoAnnotationDocumentRef | undefined = document.reference
  let owner = 'original'
  let fail = false
  const saves: VideoAnnotationSaveRequest[] = []
  const mutate: VideoAnnotationExternalMutation = vi.fn(
    async (edit: Parameters<VideoAnnotationExternalMutation>[0], fallback?: VideoAnnotationDocumentRef) => {
      if (owner !== 'original') throw Error('Annotation target changed')
      if (!expected && !fallback) throw Error('Annotation source unavailable')
      const before = structuredClone(document)
      const input = edit(before)
      if (fail) throw Error('version conflict')
      saves.push(input)
      const reference = { ...document.reference, id: `doc-${saves.length + 1}`, version: saves.length + 1 }
      const allFrames = [...initial.keyframes, ...document.keyframes]
      document = {
        ...document,
        reference,
        keyframes: input.keyframes.map((entry) => ({
          entryId: entry.entryId ?? '',
          description: entry.description ?? '',
          objects: entry.objects,
          frame: allFrames.find((item) => item.frame.id === entry.frameId)!.frame,
        })),
      }
      expected = document.keyframes.length ? reference : undefined
      return { before, reference }
    },
  )
  return {
    change: createVideoAnnotationExternalChange(mutate),
    mutate,
    saves,
    get document() {
      return document
    },
    editDocument(edit: (value: VideoAnnotationDocument) => VideoAnnotationDocument) {
      document = edit(document)
    },
    setOwner(value: string) {
      owner = value
    },
    fail(value: boolean) {
      fail = value
    },
  }
}

describe('external annotation deletion history', () => {
  it('atomically deletes selected frames/descriptions and undoes the last-entry deletion via existing save', async () => {
    const target = fixture()
    const undo = await target.change({ removeEntryIds: ['entry-a', 'entry-b'] })
    expect(target.document.keyframes).toEqual([])
    expect(target.saves).toHaveLength(1)
    await undo()
    expect(target.document.keyframes).toEqual(initial.keyframes)
    expect(target.document.editRange).toEqual(initial.editRange)
    expect(target.mutate).toHaveBeenLastCalledWith(expect.any(Function), {
      id: 'doc-2',
      version: 2,
      sourceRevision: 'source-v1',
    })
    await undo()
    expect(target.saves).toHaveLength(2)
  })

  it('restores selected description only, preserving objects independently edited after selection deletion', async () => {
    const target = fixture()
    const undo = await target.change({ removeEntryIds: ['entry-b'], descriptions: { 'entry-a': '' } })
    const newObjects = [{ ...initial.keyframes[0]!.objects[0]!, text: '新的独立文字', color: '#00ff00' }]
    target.editDocument((document) => ({
      ...document,
      keyframes: document.keyframes.map((entry) => ({ ...entry, objects: newObjects })),
    }))
    await undo()
    expect(target.document.keyframes.find((entry) => entry.entryId === 'entry-a')).toMatchObject({
      description: '自己的a说明',
      objects: newObjects,
    })
    expect(target.document.keyframes.find((entry) => entry.entryId === 'entry-b')).toEqual(initial.keyframes[1])
  })

  it('preserves input and retryable undo after version conflict and refuses another owner', async () => {
    const target = fixture()
    const undo = await target.change({ removeEntryIds: ['entry-a'] })
    target.fail(true)
    await expect(undo()).rejects.toThrow('version conflict')
    expect(target.document.keyframes.map((entry) => entry.entryId)).toEqual(['entry-b'])
    target.fail(false)
    await undo()
    expect(target.document.keyframes).toHaveLength(2)
    const anotherUndo = await target.change({ removeEntryIds: ['entry-b'] })
    target.setOwner('another-node-or-source')
    await expect(anotherUndo()).rejects.toThrow('target changed')
    expect(target.document.keyframes.map((entry) => entry.entryId)).toEqual(['entry-a'])
  })

  it('does not overwrite a re-created deleted identity, changed description or source', async () => {
    const target = fixture()
    const undo = await target.change({ removeEntryIds: ['entry-b'], descriptions: { 'entry-a': '' } })
    target.editDocument((document) => ({ ...document, keyframes: [...document.keyframes, initial.keyframes[1]!] }))
    await expect(undo()).rejects.toThrow('replaced')
    target.editDocument((document) => ({
      ...document,
      keyframes: [{ ...document.keyframes[0]!, description: '后来又输入的文字' }],
    }))
    await expect(undo()).rejects.toThrow('description changed')
    target.editDocument((document) => ({
      ...document,
      source: { kind: 'asset', assetId: 'another-source' },
      keyframes: [{ ...document.keyframes[0]!, description: '' }],
    }))
    await expect(undo()).rejects.toThrow('source changed')
    expect(target.saves).toHaveLength(1)
  })

  it('rejects a foreign entry or invalid text before saving and preserves unrelated current fields', async () => {
    const target = fixture()
    await expect(target.change({ removeEntryIds: ['foreign'] })).rejects.toThrow('entry changed')
    await expect(target.change({ removeEntryIds: [], descriptions: { 'entry-a': '\0' } })).rejects.toThrow(
      'invalid_description',
    )
    expect(target.saves).toHaveLength(0)
    const undo = await target.change({ removeEntryIds: ['entry-a'] })
    target.editDocument((document) => ({
      ...document,
      editRange: { startSeconds: 1, endSeconds: 3 },
      keyframes: document.keyframes.map((entry) => ({ ...entry, description: '保留未选中的新说明' })),
    }))
    await undo()
    expect(target.document.editRange).toEqual({ startSeconds: 1, endSeconds: 3 })
    expect(target.document.keyframes.find((entry) => entry.entryId === 'entry-b')?.description).toBe(
      '保留未选中的新说明',
    )
  })
})
