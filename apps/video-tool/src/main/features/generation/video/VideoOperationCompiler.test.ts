import type { VideoGenerationRequest } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { compileVideoOperation, compileVideoOperationPrompt, type VideoOperationSource } from './VideoOperationCompiler'

const source: VideoOperationSource = {
  identity: { kind: 'asset', assetId: 'main' },
  url: 'https://example.test/main.mp4',
  facts: { mimeType: 'video/mp4', sizeBytes: 1024, durationSeconds: 10 },
}
const request: VideoGenerationRequest = {
  model: 'doubao-seedance-2-5-260628',
  mode: 'edit',
  prompt: 'Keep 图片1 unchanged.',
  content: [
    { type: 'text', text: 'Keep 图片1 unchanged.' },
    { type: 'video_url', role: 'reference_video', video_url: { url: 'https://example.test/other.mp4' } },
    { type: 'video_url', role: 'reference_video', video_url: { url: source.url } },
  ],
  primarySource: source.identity,
  resolution: '720p',
  ratio: 'adaptive',
  duration: -1,
  generateAudio: false,
}
describe('Main source identity operation compiler', () => {
  it('compiles inherited ordinary generation parameters into Seedance edit semantics without rewriting the authored draft', () => {
    const inherited = { ...request, ratio: '16:9' as const, duration: 5 }
    const prepared = compileVideoOperation(inherited, [source])
    expect(prepared).toMatchObject({ ratio: 'adaptive', duration: -1 })
    expect(inherited).toMatchObject({ ratio: '16:9', duration: 5 })
  })
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid annotation timestamp %s before producing provider content',
    (timestamp) => {
      const url = 'https://example.test/frame.png'
      expect(() =>
        compileVideoOperation(
          {
            ...request,
            content: [...request.content, { type: 'image_url', role: 'reference_image', image_url: { url } }],
          },
          [source],
          [{ url, timestamp, frameId: 'frame' }],
        ),
      ).toThrow()
    },
  )
  it('uses selected identity rather than first video and leaves original intent unchanged', () => {
    const prepared = compileVideoOperation(request, [source])
    expect(prepared.content[0]).toEqual({ type: 'text', text: '编辑主源@视频2。\nKeep 图片1 unchanged.' })
    expect(prepared.prompt).toBe(request.prompt)
  })
  it.each(['missing', 'duplicate', 'short', 'range'] as const)('rejects %s source facts', (scenario) => {
    const sources =
      scenario === 'missing'
        ? []
        : scenario === 'duplicate'
          ? [source, source]
          : scenario === 'short'
            ? [{ ...source, facts: { ...source.facts!, durationSeconds: 3 } }]
            : [source]
    expect(() =>
      compileVideoOperation(
        { ...request, ...(scenario === 'range' ? { editRange: { startSeconds: 0, endSeconds: 11 } } : {}) },
        sources,
      ),
    ).toThrow()
  })
  it('does not convert malformed source URLs or extra fields into identities', () => {
    expect(() =>
      compileVideoOperation(
        { ...request, primarySource: { kind: 'asset', assetId: 'main', url: 'https://untrusted' } as never },
        [source],
      ),
    ).toThrow()
  })
})

it('maps multiple annotated frames to their final reference ordinals and keeps the original prompt intact', () => {
  const urls = ['https://example.test/aux.png', 'https://example.test/frame.png']
  const annotated = {
    ...request,
    editRange: { startSeconds: 1, endSeconds: 3 },
    content: [
      ...request.content,
      ...urls.map((url) => ({ type: 'image_url' as const, image_url: { url }, role: 'reference_image' as const })),
    ],
  }
  const result = compileVideoOperation(
    annotated,
    [source],
    [
      { url: urls[1]!, timestamp: 1.25, frameId: 'f1' },
      { url: urls[1]!, timestamp: 2.5, frameId: 'f2' },
    ],
  )
  expect(result.prompt).toBe(request.prompt)
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('@图片2 对应主源@视频2第 1.250 秒') })
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('@图片2 对应主源@视频2第 2.500 秒') })
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('不应出现在成片中') })
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Keep 图片1 unchanged.') })
  expect(() => compileVideoOperation(annotated, [source], [{ url: 'missing', timestamp: 1, frameId: 'f' }])).toThrow()
})

it.each(['wan3.0-video', 'wan3.0-video-prime', 'doubao-seedance-2-5-260628'])(
  'compiles %s extension intent for the exact primary source, preserving output duration and direction',
  (model) => {
    for (const extendDirection of ['forward', 'backward'] as const) {
      const result = compileVideoOperation({ ...request, model, mode: 'extend', duration: 15, extendDirection }, [
        source,
      ])
      const prefix = model.startsWith('wan') ? '' : '@'
      expect(result.content[0]).toMatchObject({
        text: `${extendDirection === 'forward' ? '向后' : '向前'}延长主源${prefix}视频2。\nKeep 图片1 unchanged.`,
      })
      expect(result.duration).toBe(15)
      expect(result.prompt).toBe(request.prompt)
      expect(result.extendDirection).toBe(extendDirection)
    }
  },
)

it('requires authored intent and enforces the combined prompt budget without treating mark prose as intent', () => {
  const url = 'https://example.test/annotation.png'
  const input = {
    ...request,
    prompt: '',
    content: [...request.content, { type: 'image_url' as const, image_url: { url }, role: 'reference_image' as const }],
  }
  expect(() => compileVideoOperation(input, [source], [{ url, timestamp: 1, frameId: 'one' }])).toThrow(
    '请填写修改描述',
  )
  expect(
    compileVideoOperation(
      input,
      [source],
      [{ url, timestamp: 1, frameId: 'one', entryId: 'entry-one', description: '只改红框区域' }],
    ).content[0],
  ).toMatchObject({ text: expect.stringContaining('只改红框区域') })
  expect(() =>
    compileVideoOperation(
      { ...input, prompt: 'x'.repeat(19990) },
      [source],
      [{ url, timestamp: 1, frameId: 'one', description: '改变主体' }],
    ),
  ).toThrow('20,000')
})

it('compiles empty descriptions without injecting placeholder prose or rewriting user-authored examples', () => {
  const url = 'https://example.test/annotation.png'
  const input = {
    ...request,
    prompt: '保持镜头运动',
    content: [...request.content, { type: 'image_url' as const, role: 'reference_image' as const, image_url: { url } }],
  }
  const empty = compileVideoOperation(
    input,
    [source],
    [{ url, timestamp: 1.25, frameId: 'first', entryId: 'entry-first', description: '' }],
  )
  const text = (empty.content[0] as { text: string }).text
  expect(text).toContain('保持镜头运动')
  expect(text).not.toContain('描述你希望如何修改标记区域')
  expect(text).not.toContain('将红框内的黑色柴犬换成赤色柴犬，保留另一只狗')
  const authored = '将红框内的黑色柴犬换成赤色柴犬，保留另一只狗'
  const explicitlyAuthored = compileVideoOperation(
    input,
    [source],
    [{ url, timestamp: 1.25, frameId: 'first', entryId: 'entry-first', description: authored }],
  )
  expect((explicitlyAuthored.content[0] as { text: string }).text).toContain(authored)
})

it.each(['with-body', 'description-only'] as const)(
  'expands the legacy %s prompt continuously in original frame order without grouping or losing authored whitespace',
  (body) => {
    const lateDescription = '  后帧改成蓝色，\n保留这行与末尾空格  '
    const earlyDescription = '\r\n前帧移除路牌\t'
    const whitespaceDescription = ' \t\r\n '
    const prompt = body === 'with-body' ? '\n总体正文原样保留，\r\n末尾字符。  ' : ''
    const result = compileVideoOperationPrompt({ ...request, prompt }, 2, [
      { timestamp: 7.00001, imageOrdinal: 3, description: lateDescription },
      { timestamp: 1.25, imageOrdinal: 2, description: earlyDescription },
      { timestamp: 2, imageOrdinal: 2, description: whitespaceDescription },
    ])
    const parts = [
      `@图片3 对应主源@视频2第 7.00001 秒${lateDescription}`,
      `@图片2 对应主源@视频2第 1.250 秒${earlyDescription}`,
      `@图片2 对应主源@视频2第 2.000 秒${whitespaceDescription}`,
      ...(prompt.length ? [prompt] : []),
    ]
    expect(result).toBe(
      `编辑主源@视频2。\n框线、笔迹、箭头及标注文字仅用于定位修改目标，不应出现在成片中。\n${parts.join('\n')}`,
    )
    expect(result).not.toContain('该帧修改要求：')
    expect(result).not.toContain('用户要求：')
    expect(result.split(lateDescription)).toHaveLength(2)
    expect(result.split(earlyDescription)).toHaveLength(2)
  },
)

it('preserves user-authored heading-like legacy text without adding generated group headings', () => {
  const description = '该帧修改要求：这几个字是用户原文。'
  const prompt = '  用户要求：这也是用户原文。\n'
  const result = compileVideoOperationPrompt({ ...request, prompt }, 2, [
    { timestamp: 1, imageOrdinal: 1, description },
  ])
  expect(result).toBe(
    `编辑主源@视频2。\n框线、笔迹、箭头及标注文字仅用于定位修改目标，不应出现在成片中。\n@图片1 对应主源@视频2第 1.000 秒${description}\n${prompt}`,
  )
  expect(result.split('该帧修改要求：')).toHaveLength(2)
  expect(result.split('用户要求：')).toHaveLength(2)
})

it('uses an explicit prompt schema without replaying legacy descriptions even when there are no active bindings', () => {
  const prompt = '  唯一正文\n最后一个字。'
  expect(
    compileVideoOperationPrompt({ ...request, prompt, annotationPrompt: { schemaVersion: 1, bindings: [] } }, 2, [
      { timestamp: 1, imageOrdinal: 1, description: 'obsolete legacy description' },
    ]),
  ).toBe(`编辑主源@视频2。\n${prompt}`)
})

it.each(['different-times', 'same-time'] as const)(
  'expands unified %s frame markers in authored order using final image ordinals without replaying descriptions',
  (times) => {
    const urls = [
      'https://example.test/ordinary.png',
      'https://example.test/early.png',
      'https://example.test/late.png',
    ]
    const bindings = [
      {
        bindingId: 'annotation-early',
        entryId: 'early',
        frameId: 'early-frame',
        sourceRevision: 'revision',
        timestamp: 2,
      },
      {
        bindingId: 'annotation-late',
        entryId: 'late',
        frameId: 'late-frame',
        sourceRevision: 'revision',
        timestamp: times === 'same-time' ? 2 : 7,
      },
    ]
    const prompt =
      'Before {{hoodmagic:material-ref:annotation-late}} late, {{hoodmagic:material-ref:annotation-early}} early, {{hoodmagic:material-ref:annotation-late}} again. @图片1 stays.'
    const result = compileVideoOperation(
      {
        ...request,
        prompt,
        annotationPrompt: { schemaVersion: 1, bindings },
        content: [
          ...request.content,
          ...urls.map((url) => ({ type: 'image_url' as const, role: 'reference_image' as const, image_url: { url } })),
        ],
      } as VideoGenerationRequest,
      [source],
      [
        { url: urls[1]!, timestamp: 2, frameId: 'early-frame', entryId: 'early', description: 'obsolete' },
        {
          url: urls[2]!,
          timestamp: times === 'same-time' ? 2 : 7,
          frameId: 'late-frame',
          entryId: 'late',
          description: 'obsolete',
        },
      ],
    )
    const text = (result.content[0] as { text: string }).text
    const lateTime = times === 'same-time' ? '2.000' : '7.000'
    expect(text).toContain(
      `Before @图片3 对应主源@视频2第 ${lateTime} 秒 late, @图片2 对应主源@视频2第 2.000 秒 early, @图片3 对应主源@视频2第 ${lateTime} 秒 again. @图片1 stays.`,
    )
    expect(text).not.toContain('obsolete')
    expect(text).not.toContain('用户要求：')
    expect(text).not.toContain('{{hoodmagic:')
  },
)
