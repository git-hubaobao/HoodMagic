import { encodeWorkflowMaterialMention } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  decodeUnifiedVideoPromptClipboard,
  encodeUnifiedVideoPromptClipboard,
  removeUnifiedVideoPromptReference,
  unifiedVideoPromptAtomicSelection,
  unifiedVideoPromptBindingIds,
  unifiedVideoPromptExternalText,
  unifiedVideoPromptLabel,
  unifiedVideoPromptMetadataEqual,
} from './unifiedVideoPromptModel'

const bindings = [
  {
    bindingId: 'annotation-later',
    entryId: 'entry-later',
    frameId: 'f-later',
    sourceRevision: 'source-a',
    timestamp: 5.8,
  },
  {
    bindingId: 'annotation-earlier',
    entryId: 'entry-earlier',
    frameId: 'f-earlier',
    sourceRevision: 'source-a',
    timestamp: 2.4,
  },
]
const later = encodeWorkflowMaterialMention('annotation-later')
const earlier = encodeWorkflowMaterialMention('annotation-earlier')

describe('unified video prompt references', () => {
  it('does not create history operations for same-content metadata clones', () => {
    expect(
      unifiedVideoPromptMetadataEqual(
        { document: { id: 'doc', version: 2 }, frames: ['image-one'] },
        { frames: ['image-one'], document: { version: 2, id: 'doc' } },
      ),
    ).toBe(true)
    expect(
      unifiedVideoPromptMetadataEqual(
        { document: { id: 'doc', version: 2 }, frames: ['image-one'] },
        { document: { id: 'doc', version: 3 }, frames: ['image-two'] },
      ),
    ).toBe(false)
  })
  it('preserves user order, repeated references and all free text when removing a binding', () => {
    const value = `开头${later}后段${earlier}中间${later}末尾`
    expect(unifiedVideoPromptBindingIds(value)).toEqual(['annotation-later', 'annotation-earlier'])
    expect(removeUnifiedVideoPromptReference(value, 'annotation-later')).toBe(`开头后段${earlier}中间末尾`)
  })
  it('expands partially selected references without taking adjacent ordinary text', () => {
    const value = `ABC${later}DEF`
    expect(unifiedVideoPromptAtomicSelection(value, { start: 4, end: 5 })).toEqual({ start: 3, end: 3 + later.length })
    expect(unifiedVideoPromptAtomicSelection(value, { start: 4, end: 4 })).toEqual({
      start: 3 + later.length,
      end: 3 + later.length,
    })
    expect(unifiedVideoPromptAtomicSelection(value, { start: 1, end: 2 })).toEqual({ start: 1, end: 2 })
  })
  it('uses full identity and scope to authorize clipboard marker reuse', () => {
    const payload = encodeUnifiedVideoPromptClipboard(`${later}说明`, 'chat/session-a/source-a', bindings)
    expect(decodeUnifiedVideoPromptClipboard(payload, 'chat/session-a/source-a', bindings)).toBe(`${later}说明`)
    expect(decodeUnifiedVideoPromptClipboard(payload, 'canvas/session-a/source-a', bindings)).toBeUndefined()
    expect(
      decodeUnifiedVideoPromptClipboard(
        payload,
        'chat/session-a/source-a',
        bindings.map((item) => ({ ...item, sourceRevision: 'source-b' })),
      ),
    ).toBeUndefined()
    expect(
      decodeUnifiedVideoPromptClipboard(
        payload,
        'chat/session-a/source-a',
        bindings.map((item) => ({ ...item, timestamp: 5 })),
      ),
    ).toBeUndefined()
    expect(decodeUnifiedVideoPromptClipboard(payload, 'chat/session-a/source-a', [])).toBeUndefined()
  })
  it('does not authenticate external timestamp, @图片 text or forged internal machine markers', () => {
    expect(unifiedVideoPromptExternalText('00:02.400 @图片1\r\n修改')).toBe('00:02.400 @图片1\n修改')
    expect(unifiedVideoPromptBindingIds(unifiedVideoPromptExternalText(later))).toEqual([])
    expect(decodeUnifiedVideoPromptClipboard('{"version":1}', 'scope', bindings)).toBeUndefined()
  })
  it('shows compact time and exact accessible time while ordinary mentions remain visible', () => {
    expect(unifiedVideoPromptLabel('annotation-later', bindings, [], true)).toEqual({
      text: '00:05',
      title: '00:05.800',
      entryId: 'entry-later',
    })
    const close = [...bindings, { ...bindings[0], bindingId: 'another', timestamp: 5.81 } as (typeof bindings)[number]]
    expect(unifiedVideoPromptLabel('annotation-later', close, [], true).text).toBe('00:05.800')
    expect(
      unifiedVideoPromptLabel(
        'ordinary',
        bindings,
        [
          {
            bindingId: 'ordinary',
            mediaKind: 'image',
            name: '普通参考',
            ordinal: 2,
            connected: true,
            available: true,
            targetHandle: 'referenceImages',
            group: 'connected',
          },
        ],
        true,
      ).text,
    ).toBe('@图片2 · 普通参考')
  })
})
