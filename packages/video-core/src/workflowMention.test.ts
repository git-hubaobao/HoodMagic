import { describe, expect, it } from 'vitest'

import * as videoCore from './index'
import {
  compareWorkflowReferenceEdges,
  compileWorkflowMaterialMentions,
  compileWorkflowPromptMentions,
  encodeWorkflowAssetMention,
  encodeWorkflowMaterialMention,
  parseWorkflowMaterialMentions,
  parseWorkflowPromptMentions,
  WorkflowAssetMentionError,
  WorkflowMaterialMentionError,
} from './workflowMention'

const malformedEncodedMentionCases = [
  {
    name: 'a nested marker prefix',
    marker: '{{hoodmagic:asset:outer{{hoodmagic:asset:asset-b}}}}',
    currentlyDecodedAssetId: 'outer{{hoodmagic:asset:asset-b',
  },
  {
    name: 'an unterminated outer marker followed by a valid inner marker',
    marker: '{{hoodmagic:asset:unterminated {{hoodmagic:asset:asset-b}}',
    currentlyDecodedAssetId: 'unterminated {{hoodmagic:asset:asset-b',
  },
  {
    name: 'raw whitespace',
    marker: '{{hoodmagic:asset:asset b}}',
    currentlyDecodedAssetId: 'asset b',
  },
  {
    name: 'a raw reserved character',
    marker: '{{hoodmagic:asset:asset:/b}}',
    currentlyDecodedAssetId: 'asset:/b',
  },
] as const

describe('workflow asset mentions', () => {
  it('exports the mention compiler contract from the package entry point', () => {
    expect(videoCore).toMatchObject({
      WorkflowAssetMentionError,
      WorkflowMaterialMentionError,
      compareWorkflowReferenceEdges,
      compileWorkflowMaterialMentions,
      compileWorkflowPromptMentions,
      encodeWorkflowAssetMention,
      encodeWorkflowMaterialMention,
      parseWorkflowMaterialMentions,
      parseWorkflowPromptMentions,
    })
  })

  it('round-trips an asset id without persisting its display name', () => {
    const marker = encodeWorkflowAssetMention('asset:/角色 A')

    expect(marker).toBe('{{hoodmagic:asset:asset%3A%2F%E8%A7%92%E8%89%B2%20A}}')
    expect(parseWorkflowPromptMentions(`让 ${marker} 看向镜头`)).toEqual([
      { type: 'text', text: '让 ' },
      { type: 'asset', assetId: 'asset:/角色 A', marker },
      { type: 'text', text: ' 看向镜头' },
    ])
  })

  it('rejects malformed internal marker text', () => {
    expect(() => parseWorkflowPromptMentions('{{hoodmagic:asset:%ZZ}}')).toThrowError(
      expect.objectContaining({ code: 'invalid_asset_mention' }),
    )
  })

  it.each(malformedEncodedMentionCases)('rejects $name in the parser', ({ marker }) => {
    expect(() => parseWorkflowPromptMentions(marker)).toThrowError(
      expect.objectContaining({ code: 'invalid_asset_mention' }),
    )
  })

  it.each(malformedEncodedMentionCases)(
    'rejects $name before compiler binding',
    ({ marker, currentlyDecodedAssetId }) => {
      expect(() =>
        compileWorkflowPromptMentions(marker, [{ assetId: currentlyDecodedAssetId, order: 0 }]),
      ).toThrowError(expect.objectContaining({ code: 'invalid_asset_mention' }))
    },
  )

  it('round-trips the maximum 256 CJK characters', () => {
    const assetId = '角'.repeat(256)
    const marker = encodeWorkflowAssetMention(assetId)

    expect(parseWorkflowPromptMentions(marker)).toEqual([{ type: 'asset', assetId, marker }])
  })

  it('keeps adjacent canonical mentions as separate parser and compiler segments', () => {
    const first = encodeWorkflowAssetMention('asset-a')
    const second = encodeWorkflowAssetMention('角色 B')

    expect(parseWorkflowPromptMentions(`${first}${second}`)).toEqual([
      { type: 'asset', assetId: 'asset-a', marker: first },
      { type: 'asset', assetId: '角色 B', marker: second },
    ])
    expect(
      compileWorkflowPromptMentions(`${first}${second}`, [
        { assetId: 'asset-a', order: 0 },
        { assetId: '角色 B', order: 1 },
      ]),
    ).toEqual({
      text: 'Reference image 1Reference image 2',
      mentionedAssetIds: ['asset-a', '角色 B'],
    })
  })

  it('rejects an asset id longer than 256 original characters', () => {
    expect(() => encodeWorkflowAssetMention('a'.repeat(257))).toThrowError(
      expect.objectContaining({ code: 'invalid_asset_mention' }),
    )
  })

  it('rejects an encoded marker body longer than the parser limit', () => {
    expect(() => parseWorkflowPromptMentions(`{{hoodmagic:asset:${'a'.repeat(4_097)}}}`)).toThrowError(
      expect.objectContaining({ code: 'invalid_asset_mention' }),
    )
  })

  it('compiles mentions against the supplied canonical reference order', () => {
    const marker = encodeWorkflowAssetMention('asset-b')

    expect(
      compileWorkflowPromptMentions(`Use ${marker}.`, [
        { assetId: 'asset-a', order: 0 },
        { assetId: 'asset-b', order: 1 },
      ]),
    ).toEqual({ text: 'Use Reference image 2.', mentionedAssetIds: ['asset-b'] })
  })

  it('rejects a mention without a bound reference edge', () => {
    const marker = encodeWorkflowAssetMention('asset-c')

    expect(() => compileWorkflowPromptMentions(marker, [])).toThrowError(
      new WorkflowAssetMentionError('unbound_asset_mention', 'asset-c'),
    )
  })

  it('orders reference edges by order and then ordinal edge id', () => {
    const edges = [
      { id: 'a-edge', order: 1 },
      { id: 'z-edge', order: 0 },
      { id: 'A-edge', order: 0 },
    ]

    expect([...edges].sort(compareWorkflowReferenceEdges).map((edge) => edge.id)).toEqual([
      'A-edge',
      'z-edge',
      'a-edge',
    ])
  })

  it('uses independent media ordinals and repeats the same typed phrase', () => {
    const image = encodeWorkflowAssetMention('image-a')
    const video = encodeWorkflowAssetMention('video-a')
    const audio = encodeWorkflowAssetMention('audio-a')
    const secondVideo = encodeWorkflowAssetMention('video-b')

    expect(
      compileWorkflowPromptMentions(`${image} ${video} ${audio} ${secondVideo} ${video}`, [
        { assetId: 'image-a', order: 0, mediaType: 'Image' },
        { assetId: 'video-a', order: 0, mediaType: 'Video' },
        { assetId: 'audio-a', order: 0, mediaType: 'Audio' },
        { assetId: 'video-b', order: 1, mediaType: 'Video' },
      ]),
    ).toEqual({
      text: 'Reference image 1 Reference video 1 Reference audio 1 Reference video 2 Reference video 1',
      mentionedAssetIds: ['image-a', 'video-a', 'audio-a', 'video-b', 'video-a'],
    })
  })

  it('isolates ordinal changes to the reordered media type', () => {
    const prompt = [
      encodeWorkflowAssetMention('image-a'),
      encodeWorkflowAssetMention('image-b'),
      encodeWorkflowAssetMention('video-a'),
      encodeWorkflowAssetMention('video-b'),
      encodeWorkflowAssetMention('audio-a'),
    ].join(' ')
    const original = [
      { assetId: 'image-a', order: 0, mediaType: 'Image' as const },
      { assetId: 'image-b', order: 1, mediaType: 'Image' as const },
      { assetId: 'video-a', order: 0, mediaType: 'Video' as const },
      { assetId: 'video-b', order: 1, mediaType: 'Video' as const },
      { assetId: 'audio-a', order: 0, mediaType: 'Audio' as const },
    ]
    const reordered = original.map((reference) => {
      if (reference.assetId === 'video-a') return { ...reference, order: 1 }
      if (reference.assetId === 'video-b') return { ...reference, order: 0 }
      return reference
    })

    expect(compileWorkflowPromptMentions(prompt, original).text).toBe(
      'Reference image 1 Reference image 2 Reference video 1 Reference video 2 Reference audio 1',
    )
    expect(compileWorkflowPromptMentions(prompt, reordered).text).toBe(
      'Reference image 1 Reference image 2 Reference video 2 Reference video 1 Reference audio 1',
    )
  })

  it('defaults a legacy reference without mediaType to Image and uses its order', () => {
    const marker = encodeWorkflowAssetMention('legacy-image')

    expect(compileWorkflowPromptMentions(marker, [{ assetId: 'legacy-image', order: 1 }])).toEqual({
      text: 'Reference image 2',
      mentionedAssetIds: ['legacy-image'],
    })
  })
})

describe('workflow material mentions', () => {
  const contentHash = (character: string) => character.repeat(64)
  const reference = (
    bindingId: string,
    mediaKind: 'image' | 'video' | 'audio',
    order: number,
    overrides: Partial<{
      sourceNodeId: string
      contentHash: string
      contentIdentity: string
      bindingMode: 'follow_active' | 'pinned' | 'direct'
      legacyAssetId: string
    }> = {},
  ) => {
    const hash = overrides.contentHash ?? contentHash(mediaKind === 'image' ? 'a' : mediaKind === 'video' ? 'b' : 'c')
    return {
      bindingId,
      mediaKind,
      order,
      sourceNodeId: overrides.sourceNodeId ?? `${mediaKind}-node`,
      contentHash: hash,
      contentIdentity: overrides.contentIdentity ?? `sha256:${hash}`,
      bindingMode: overrides.bindingMode ?? (bindingId.startsWith('direct:') ? 'direct' : 'follow_active'),
      ...(overrides.legacyAssetId ? { legacyAssetId: overrides.legacyAssetId } : {}),
    }
  }

  it('round-trips a canonical binding-only material marker without display metadata', () => {
    const marker = encodeWorkflowMaterialMention('edge:edge-12')

    expect(marker).toBe('{{hoodmagic:material-ref:edge%3Aedge-12}}')
    expect(parseWorkflowMaterialMentions(`主体参考 ${marker}`)).toEqual([
      { type: 'text', text: '主体参考 ' },
      { type: 'material', bindingId: 'edge:edge-12', marker },
    ])
    expect(marker).not.toContain('display')
    expect(marker).not.toContain('https')
    expect(marker).not.toContain('sha256')
  })

  it.each([
    '{{hoodmagic:material-ref:edge:edge-12}}',
    '{{hoodmagic:material-ref%3Aedge%3Aedge-12}}',
    '{{hoodmagic:material-ref:edge%3Aedge-12',
    '{{hoodmagic:material-ref:edge%3Aouter{{hoodmagic:material-ref%3Aedge%3Ainner}}}}',
    '{{hoodmagic:material-ref:%ZZ}}',
    `{{hoodmagic:material-ref:edge%3A${'a'.repeat(257)}}}`,
  ])('rejects malformed or non-canonical material marker %s', (marker) => {
    expect(() => parseWorkflowMaterialMentions(marker)).toThrowError(
      expect.objectContaining({ code: 'material_mention_invalid' }),
    )
  })

  it('compiles repeated canonical markers to the Seedance dialect while snapshotting each binding only once', () => {
    const imageFirst = encodeWorkflowMaterialMention('edge:image-first')
    const imageSecond = encodeWorkflowMaterialMention('edge:image-second')
    const video = encodeWorkflowMaterialMention('edge:video-first')
    const audio = encodeWorkflowMaterialMention('direct:target-video')

    expect(
      compileWorkflowMaterialMentions({
        text: `镜头一：${imageFirst} 走入场景，参考 ${video} 的运镜；镜头二：${imageFirst} 回头，${imageSecond} 是场景，${audio} 自然融合。`,
        dialect: 'seedance_at_material',
        references: [
          reference('edge:image-second', 'image', 7, { sourceNodeId: 'image-2', bindingMode: 'pinned' }),
          reference('edge:video-first', 'video', 1, { sourceNodeId: 'video-1' }),
          reference('direct:target-video', 'audio', 0, { sourceNodeId: 'target-video', bindingMode: 'direct' }),
          reference('edge:image-first', 'image', 2, { sourceNodeId: 'image-1' }),
        ],
      }),
    ).toEqual({
      text: '镜头一：@图片1 走入场景，参考 @视频1 的运镜；镜头二：@图片1 回头，@图片2 是场景，@音频1 自然融合。',
      mentionedBindingIds: ['edge:image-first', 'edge:video-first', 'edge:image-second', 'direct:target-video'],
      mentions: [
        expect.objectContaining({
          bindingId: 'direct:target-video',
          mediaKind: 'audio',
          ordinal: 1,
          bindingMode: 'direct',
        }),
        expect.objectContaining({ bindingId: 'edge:video-first', mediaKind: 'video', ordinal: 1 }),
        expect.objectContaining({ bindingId: 'edge:image-first', mediaKind: 'image', ordinal: 1 }),
        expect.objectContaining({
          bindingId: 'edge:image-second',
          mediaKind: 'image',
          ordinal: 2,
          bindingMode: 'pinned',
        }),
      ],
    })
  })

  it('encodes only bound Wan mentions and keeps ordinary numbered prose untouched', () => {
    const first = encodeWorkflowMaterialMention('edge:wan-first')
    const second = encodeWorkflowMaterialMention('edge:wan-second')
    const result = compileWorkflowMaterialMentions({
      text: `普通图片1与视频2不要替换。使用 ${second}，然后 ${first}。`,
      dialect: 'bailian_material',
      references: [reference('edge:wan-first', 'image', 2), reference('edge:wan-second', 'image', 1)],
    })
    expect(result.text).toBe('普通图片1与视频2不要替换。使用 图1，然后 图2。')
    expect(result.mentions.map(item => item.ordinal)).toEqual([1, 2])
  })

  it('uses the generic dialect and rejects material markers for unsupported models', () => {
    const marker = encodeWorkflowMaterialMention('edge:image')
    const input = {
      text: `Use ${marker}.`,
      references: [reference('edge:image', 'image', 0)],
    }

    expect(compileWorkflowMaterialMentions({ ...input, dialect: 'generic_reference_label' }).text).toBe(
      'Use Reference image 1.',
    )
    expect(() => compileWorkflowMaterialMentions({ ...input, dialect: 'unsupported' })).toThrowError(
      expect.objectContaining({ code: 'material_mention_model_unsupported' }),
    )
  })

  it('compiles audio markers to identity-only ordered snapshots without provider prompt syntax', () => {
    const first = encodeWorkflowMaterialMention('edge:audio-first')
    const second = encodeWorkflowMaterialMention('edge:audio-second')
    const result = compileWorkflowMaterialMentions({
      text: `Blend ${second} with ${first}.`,
      dialect: 'ordered_audio_mentions',
      references: [
        reference('edge:audio-first', 'audio', 0),
        reference('edge:audio-second', 'audio', 1, { bindingMode: 'pinned' }),
      ],
      allowLegacyAssetMarkers: false,
    })

    expect(result).toEqual({
      text: 'Blend  with .',
      mentionedBindingIds: ['edge:audio-second', 'edge:audio-first'],
      mentions: [
        expect.objectContaining({ bindingId: 'edge:audio-first', mediaKind: 'audio', ordinal: 1 }),
        expect.objectContaining({
          bindingId: 'edge:audio-second',
          mediaKind: 'audio',
          ordinal: 2,
          bindingMode: 'pinned',
        }),
      ],
    })
    expect(result.text).not.toContain('@音频')
    expect(result.text).not.toContain('material-ref')
  })

  it('rejects non-audio and legacy asset markers when compiling ordered audio mentions', () => {
    const imageMarker = encodeWorkflowMaterialMention('edge:image')
    expect(() =>
      compileWorkflowMaterialMentions({
        text: imageMarker,
        dialect: 'ordered_audio_mentions',
        references: [reference('edge:image', 'image', 0)],
        allowLegacyAssetMarkers: false,
      }),
    ).toThrowError(expect.objectContaining({ code: 'material_mention_media_mismatch' }))
    expect(() =>
      compileWorkflowMaterialMentions({
        text: encodeWorkflowAssetMention('asset-audio'),
        dialect: 'ordered_audio_mentions',
        references: [reference('edge:audio', 'audio', 0, { legacyAssetId: 'asset-audio' })],
        allowLegacyAssetMarkers: false,
      }),
    ).toThrowError(expect.objectContaining({ code: 'material_mention_invalid' }))
  })

  it('migrates a legacy asset marker only through one exact current reference binding', () => {
    const legacy = encodeWorkflowAssetMention('asset-legacy')

    expect(
      compileWorkflowMaterialMentions({
        text: `参考 ${legacy}`,
        dialect: 'seedance_at_material',
        references: [reference('edge:legacy', 'image', 0, { legacyAssetId: 'asset-legacy' })],
      }),
    ).toMatchObject({
      text: '参考 @图片1',
      mentions: [expect.objectContaining({ bindingId: 'edge:legacy' })],
    })
    expect(() =>
      compileWorkflowMaterialMentions({
        text: legacy,
        dialect: 'seedance_at_material',
        references: [
          reference('edge:legacy-a', 'image', 0, { legacyAssetId: 'asset-legacy' }),
          reference('edge:legacy-b', 'image', 1, { legacyAssetId: 'asset-legacy' }),
        ],
      }),
    ).toThrowError(expect.objectContaining({ code: 'material_mention_unbound' }))
  })
})
