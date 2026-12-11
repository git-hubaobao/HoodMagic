import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import {
  acceptStagedReferenceBatch,
  createReferenceImageTrayController,
  ReferenceImageTray,
  type ReferenceTrayFeedback,
} from './ReferenceImageTray'

const source = readFileSync(new URL('./ReferenceImageTray.tsx', import.meta.url), 'utf8')

const referenceFixture = (
  referenceId: string,
  overrides: Partial<StagedReferenceTrayItem> = {},
): StagedReferenceTrayItem =>
  Object.freeze({
    source: 'staged_file',
    referenceId,
    name: `${referenceId}.png`,
    mimeType: 'image/png',
    size: 4096,
    width: 640,
    height: 480,
    expiresAt: '2999-07-17T08:00:00.000Z',
    ...overrides,
  })

const fileFixture = (name: string): File & { path: string } =>
  Object.assign(new Blob([Uint8Array.from([1, 2, 3])], { type: 'image/png' }), {
    name,
    lastModified: 1,
    webkitRelativePath: '',
    path: `C:\\private\\${name}`,
  }) as File & { path: string }

const visibleText = (markup: string): string => markup.replace(/<[^>]*>/gu, '')

const renderTray = (
  language: 'zh' | 'en',
  items: readonly StagedReferenceTrayItem[] = [
    referenceFixture('fresh', { mimeType: 'image/webp', size: 12345 }),
    referenceFixture('expired', { expiresAt: '2000-01-01T00:00:00.000Z' }),
  ],
  disabled = false,
): string =>
  renderToStaticMarkup(
    <ReferenceImageTray
      disabled={disabled}
      items={items}
      language={language}
      maxReferenceImages={4}
      onChange={() => undefined}
      onPickReferences={async () => []}
      onReleaseReferences={async () => undefined}
      onStageFiles={async () => []}
    />,
  )

it('renders a controlled local thumbnail with an accessible preview action instead of a generic image icon', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const markup = renderTray('en', [referenceFixture(id, { previewUrl: `hoodmagic-image://staged-reference/${id}` })])
  expect(markup).toContain(`src="hoodmagic-image://staged-reference/${id}"`)
  expect(markup).toContain(`aria-label="Preview ${id}.png"`)
})

it('collapses multiple images to a counted stack without removing the add-image action', () => {
  const markup = renderTray('en', [referenceFixture('a'), referenceFixture('b'), referenceFixture('c')])
  expect(markup).toContain('Browse 3 inputs')
  expect(markup).toContain('data-material-count="3"')
  expect(markup).toContain('aria-label="Add references"')
})
type ControllerOptions = Parameters<typeof createReferenceImageTrayController>[0]

const controllerFixture = (overrides: Partial<ControllerOptions> = {}) => {
  const current = Object.freeze([referenceFixture('ref-a')])
  const feedback: Array<ReferenceTrayFeedback | undefined> = []
  const busy: boolean[] = []
  const options: ControllerOptions = {
    language: 'en',
    maxReferenceImages: 4,
    getItems: () => current,
    isDisabled: () => false,
    onPickReferences: vi.fn(async () => []),
    onStageFiles: vi.fn(async () => []),
    onReleaseReferences: vi.fn(async () => undefined),
    onChange: vi.fn(),
    onFeedback: (value) => feedback.push(value),
    onBusyChange: (value) => busy.push(value),
    onFocusTarget: vi.fn(),
    ...overrides,
  }

  return {
    controller: createReferenceImageTrayController(options),
    options,
    current,
    feedback,
    busy,
  }
}

describe('ReferenceImageTray markup', () => {
  it.each([
    ['en', 'Image references', 'Add references', 'Expired'],
    ['zh', '图片参考图', '添加参考图', '已过期'],
  ] as const)(
    'renders a compact localized %s reference action and keeps list metadata available',
    (language, regionLabel, addLabel, expired) => {
      const markup = renderTray(language)
      const text = visibleText(markup)

      expect(markup).toContain('class="image-reference-tray"')
      expect(markup).toContain('<section')
      expect(markup).toContain(`aria-label="${regionLabel}"`)
      expect(markup).toContain('class="media-composer__add"')
      expect(markup).toContain(`aria-label="${addLabel}"`)
      expect(markup).not.toContain('image-reference-tray__header')
      expect(markup).not.toContain('image-reference-tray__drop-target')
      expect(markup).not.toContain('<h3')
      expect(markup).toContain('<svg')
      expect(text).not.toContain(addLabel)
      expect(markup).toContain(`title="${addLabel}"`)
      expect(text).not.toContain('Choose, paste, or drop')
      expect(text).not.toContain('点击选择')
      expect(markup).toContain('image/webp')
      expect(markup).toContain(expired)
      expect(markup).toContain('data-material-count="2"')
      expect(markup.match(/type="button"/gu)).toHaveLength(2)
    },
  )

  it('declares safe progress and alert live regions plus native busy and disabled wiring', () => {
    expect(source).toContain('<output aria-live="polite"')
    expect(source).toContain('aria-live="polite"')
    expect(source).toContain('role="alert"')
    expect(source).toContain('aria-busy={busy}')
    expect(source).not.toContain('onKeyDown=')
    expect(source).not.toContain('handleDropTargetClick')
    expect(source.match(/onAdd=\{\(\) => void controller\.pick\(\)\}/gu)).toHaveLength(1)
    expect(source).toContain('onDrop={handleDrop}')
    expect(source).toContain('onPaste={handlePaste}')
    expect(source).toContain('DragEvent<HTMLElement>')
  })

  it.each([
    ['en', '12,345B'],
    ['zh', '12,345 B'],
  ] as const)('formats image reference byte metadata through the requested %s locale', (language, expectedSize) => {
    expect(renderTray(language)).toContain(expectedSize)
    expect(source).toContain('formatFileSize(item.size, language)')
    expect(source).not.toContain('formatNumber(item.size, language)} B')
  })

  it('keeps the stable in-flight controller while reading the latest controlled language and limit', () => {
    expect(source).toContain('get language()')
    expect(source).toContain('return propsRef.current.language')
    expect(source).toContain('get maxReferenceImages()')
    expect(source).toContain('return propsRef.current.maxReferenceImages')
  })

  it('keeps a single filename and dimensions in the tooltip, with removal beside rather than inside preview', () => {
    const markup = renderTray('en', [referenceFixture('one', { previewUrl: 'hoodmagic-image://staged-reference/one' })])
    expect(visibleText(markup)).not.toContain('one.png')
    expect(markup).toMatch(/title="one\.png · [^"]*640[^"]*480/u)
    expect(markup).not.toContain('chat-material-tray__actions')
    expect(markup).toMatch(/<\/button><button[^>]*class="chat-material-tray__remove"/u)
  })

  it('contains no local path input, object URL, encoded image, retained binary, bridge, provider, or Canvas action', () => {
    const forbidden = [
      ['window', 'videoTool'].join('.'),
      ['createObject', 'URL'].join(''),
      ['base', '64'].join(''),
      ['data', ':image'].join(''),
      ['api', 'Key'].join(''),
      ['credential', 'Id'].join(''),
      ['provider', 'Payload'].join(''),
      ['Add to ', 'Canvas'].join(''),
    ]
    for (const value of forbidden) expect(source).not.toContain(value)
    expect(source).not.toMatch(/<input|type=["']file["']|filePath|destinationPath/iu)
    expect(source).not.toContain('useEffect(')
    expect(renderTray('en')).not.toContain('C:\\private')
  })
})

describe('acceptStagedReferenceBatch', () => {
  it('deduplicates stable IDs while preserving current then incoming order', async () => {
    const current = Object.freeze([
      referenceFixture('ref-b'),
      referenceFixture('ref-a'),
      referenceFixture('ref-b', { name: 'duplicate-current.png' }),
    ])
    const incomingC = referenceFixture('ref-c')
    const incoming = Object.freeze([
      referenceFixture('ref-a', { name: 'duplicate-incoming.png' }),
      incomingC,
      referenceFixture('ref-c', { name: 'duplicate-c.png' }),
    ])
    const release = vi.fn(async () => undefined)

    await expect(
      acceptStagedReferenceBatch({
        current,
        incoming,
        maxReferenceImages: 3,
        release,
      }),
    ).resolves.toEqual({
      ok: true,
      items: [current[0], current[1], incomingC],
    })
    expect(release).not.toHaveBeenCalled()
  })

  it('rejects an over-limit batch atomically and releases unique unretained incoming IDs only', async () => {
    const current = Object.freeze([referenceFixture('ref-a'), referenceFixture('ref-b')])
    const incoming = Object.freeze([
      referenceFixture('ref-b', { name: 'retained-duplicate.png' }),
      referenceFixture('ref-c'),
      referenceFixture('ref-c', { name: 'incoming-duplicate.png' }),
      referenceFixture('ref-d'),
    ])
    const release = vi.fn(async () => undefined)

    const result = await acceptStagedReferenceBatch({
      current,
      incoming,
      maxReferenceImages: 3,
      release,
    })

    expect(result).toEqual({ ok: false, code: 'reference_limit', items: current })
    expect(result.items).toHaveLength(2)
    expect(release).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledWith(['ref-c', 'ref-d'])
  })

  it('leaves every input array and descriptor unchanged', async () => {
    const current = Object.freeze([referenceFixture('ref-a')])
    const incoming = Object.freeze([referenceFixture('ref-b')])
    const beforeCurrent = JSON.stringify(current)
    const beforeIncoming = JSON.stringify(incoming)

    await acceptStagedReferenceBatch({
      current,
      incoming,
      maxReferenceImages: 2,
      release: async () => undefined,
    })

    expect(JSON.stringify(current)).toBe(beforeCurrent)
    expect(JSON.stringify(incoming)).toBe(beforeIncoming)
  })
})

describe('ReferenceImageTray controller', () => {
  it('releases a late staged batch instead of applying it to a different Chat or model target', async () => {
    let context = 'chat-A:model-A'
    let complete!: (items: readonly StagedReferenceTrayItem[]) => void
    const staged = new Promise<readonly StagedReferenceTrayItem[]>((done) => {
      complete = done
    })
    const { controller, options } = controllerFixture({
      getContext: () => context,
      onPickReferences: () => staged,
    })
    const pending = controller.pick()
    context = 'chat-B:model-B'
    complete([referenceFixture('late')])
    await pending
    expect(options.onChange).not.toHaveBeenCalled()
    expect(options.onReleaseReferences).toHaveBeenCalledWith(['late'])
  })
  it('picker calls only the injected Task 1 callback and cancel or empty is a no-op', async () => {
    const { controller, options, feedback, busy } = controllerFixture()

    await controller.pick()

    expect(options.onPickReferences).toHaveBeenCalledOnce()
    expect(options.onStageFiles).not.toHaveBeenCalled()
    expect(options.onReleaseReferences).not.toHaveBeenCalled()
    expect(options.onChange).not.toHaveBeenCalled()
    expect(feedback.at(-1)).toBeUndefined()
    expect(busy).toEqual([true, false])
  })

  it.each(['paste', 'drop'] as const)('%s preserves File order and calls only onStageFiles', async () => {
    const first = fileFixture('first.png')
    const second = fileFixture('second.png')
    const staged = [referenceFixture('ref-first'), referenceFixture('ref-second')]
    const onStageFiles = vi.fn(async () => staged)
    const { controller, options } = controllerFixture({
      onStageFiles,
    })

    await controller.stageFiles([first, second])

    expect(options.onStageFiles).toHaveBeenCalledOnce()
    expect(options.onStageFiles).toHaveBeenCalledWith([first, second])
    expect(options.onPickReferences).not.toHaveBeenCalled()
    expect(options.onChange).toHaveBeenCalledWith([referenceFixture('ref-a'), ...staged])
    expect(JSON.stringify(onStageFiles.mock.calls)).not.toContain('C:\\private')
  })

  it('uses advisory count preflight without staging an obviously over-limit batch', async () => {
    const feedback: Array<ReferenceTrayFeedback | undefined> = []
    const { controller, options } = controllerFixture({
      maxReferenceImages: 2,
      onFeedback: (value) => feedback.push(value),
    })

    await controller.stageFiles([fileFixture('one.png'), fileFixture('two.png')])

    expect(options.onStageFiles).not.toHaveBeenCalled()
    expect(options.onChange).not.toHaveBeenCalled()
    expect(feedback.at(-1)).toEqual({
      kind: 'error',
      message: 'References exceed this model’s limit of 2.',
    })
  })

  it.each([
    'Main invalid declared type',
    'Main invalid batch count',
    'Main item size exceeded',
    'Main full decode failed',
  ])('keeps the tray unchanged when %s', async (message) => {
    const feedback: Array<ReferenceTrayFeedback | undefined> = []
    const { controller, options } = controllerFixture({
      onStageFiles: vi.fn(async () => {
        throw new Error(message)
      }),
      onFeedback: (value) => feedback.push(value),
    })

    await controller.stageFiles([fileFixture('unsafe.png')])

    expect(options.onChange).not.toHaveBeenCalled()
    expect(feedback.at(-1)).toEqual({
      kind: 'error',
      message: 'Reference validation or staging failed.',
    })
    expect(JSON.stringify(feedback)).not.toContain(message)
  })

  it('releases before changing controlled items and focuses the deterministic neighbor', async () => {
    const calls: string[] = []
    const current = [referenceFixture('ref-a'), referenceFixture('ref-b'), referenceFixture('ref-c')]
    const focus = vi.fn()
    const { controller } = controllerFixture({
      getItems: () => current,
      onReleaseReferences: vi.fn(async (ids) => {
        calls.push(`release:${ids.join(',')}`)
      }),
      onChange: vi.fn((items: readonly StagedReferenceTrayItem[]) => {
        calls.push(`change:${items.map((item) => item.referenceId).join(',')}`)
      }),
      onFocusTarget: focus,
    })

    await controller.remove('ref-b')

    expect(calls).toEqual(['release:ref-b', 'change:ref-a,ref-c'])
    expect(focus).toHaveBeenCalledWith('ref-c')
  })

  it.each([
    [['ref-a', 'ref-b', 'ref-c'], 'ref-a', 'ref-b'],
    [['ref-a', 'ref-b', 'ref-c'], 'ref-b', 'ref-c'],
    [['ref-a', 'ref-b', 'ref-c'], 'ref-c', undefined],
    [['ref-a'], 'ref-a', undefined],
  ] as const)('focuses the next item or picker after removing %s', async (ids, removed, expected) => {
    const current = ids.map((id) => referenceFixture(id))
    const focus = vi.fn()
    const { controller } = controllerFixture({
      getItems: () => current,
      onFocusTarget: focus,
    })

    await controller.remove(removed)

    expect(focus).toHaveBeenCalledWith(expected)
  })

  it('does not release or mutate a stale removal identity', async () => {
    const { controller, options } = controllerFixture()
    await controller.remove('not-in-this-tray')
    expect(options.onReleaseReferences).not.toHaveBeenCalled()
    expect(options.onChange).not.toHaveBeenCalled()
    expect(options.onFocusTarget).not.toHaveBeenCalled()
  })

  it('removes by identity from the latest list after release, preserving concurrent additions and order', async () => {
    let current = [referenceFixture('ref-a'), referenceFixture('ref-b'), referenceFixture('ref-c')]
    const { controller, options } = controllerFixture({
      getItems: () => current,
      onReleaseReferences: vi.fn(async (ids) => {
        expect(ids).toEqual(['ref-b'])
        current = [referenceFixture('ref-new'), ...[...current].reverse()]
      }),
    })
    await controller.remove('ref-b')
    expect(options.onChange).toHaveBeenCalledWith([
      referenceFixture('ref-new'),
      referenceFixture('ref-c'),
      referenceFixture('ref-a'),
    ])
    expect(options.onFocusTarget).toHaveBeenCalledWith('ref-a')
  })

  it('keeps the item and initiating focus when release fails', async () => {
    const feedback: Array<ReferenceTrayFeedback | undefined> = []
    const focus = vi.fn()
    const { controller, options } = controllerFixture({
      onReleaseReferences: vi.fn(async () => {
        throw new Error('private release failure')
      }),
      onFeedback: (value) => feedback.push(value),
      onFocusTarget: focus,
    })

    await controller.remove('ref-a')

    expect(options.onChange).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
    expect(feedback.at(-1)).toEqual({
      kind: 'error',
      message: 'Reference release failed. Try again.',
    })
  })

  it.each(['pick', 'stageFiles', 'remove'] as const)(
    'uses one synchronous in-flight guard against duplicate %s activation',
    async (operation) => {
      let finish = (): void => undefined
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      const pick = vi.fn(async () => {
        await pending
        return []
      })
      const stage = vi.fn(async () => {
        await pending
        return []
      })
      const release = vi.fn(async () => {
        await pending
      })
      const { controller } = controllerFixture({
        onPickReferences: pick,
        onStageFiles: stage,
        onReleaseReferences: release,
      })

      const invoke = () =>
        operation === 'pick'
          ? controller.pick()
          : operation === 'stageFiles'
            ? controller.stageFiles([fileFixture('guard.png')])
            : controller.remove('ref-a')
      const first = invoke()
      const duplicate = invoke()

      expect(pick.mock.calls.length + stage.mock.calls.length + release.mock.calls.length).toBe(1)
      finish()
      await Promise.all([first, duplicate])
    },
  )

  it('does not retain input state or register automatic unmount release', () => {
    expect(source).not.toContain('return () =>')
    expect(source).not.toContain('addEventListener(')
    expect(source).not.toContain('ArrayBuffer')
    expect(source).not.toContain('Blob')
    expect(source).not.toContain('FileReader')
  })
})
