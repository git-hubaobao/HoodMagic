import { readFileSync } from 'node:fs'
import type { ImageArtifactPublicDto, ImageTask, ImageTaskStatus } from '@hoodmagic/image-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { presentImageTask } from '../../image/imageTaskPresentation'
import { getChatMediaGeometry } from '../generation/chatMediaGeometry'
import { createImageTaskCardActionController, ImageTaskCard } from './ImageTaskCard'
import { ImageTaskCardAvailableOutput } from './ImageTaskCardOutputs'

const capturedMenus = vi.hoisted(
  () =>
    [] as Array<{
      label: string
      items: Array<{ id: string; label: string; disabled?: boolean | undefined; onSelect(): void }>
    }>,
)
vi.mock('../ActionMenu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ActionMenu')>()
  return {
    ...actual,
    ActionMenu: (props: Parameters<typeof actual.ActionMenu>[0]) => {
      capturedMenus.push({ label: props.label, items: [...props.items] })
      return <actual.ActionMenu {...props} />
    },
  }
})
const menuItem = (label: string, id: string) =>
  [...capturedMenus]
    .reverse()
    .find((menu) => menu.label === label)
    ?.items.find((item) => item.id === id)

const source = readFileSync(new URL('./ImageTaskCard.tsx', import.meta.url), 'utf8')
const outputsSource = readFileSync(new URL('./ImageTaskCardOutputs.tsx', import.meta.url), 'utf8')
const implementationSource = `${source}\n${outputsSource}`
const compactCss = readFileSync(new URL('../generation/generation-message-compact.css', import.meta.url), 'utf8')

const taskFixture = (status: ImageTaskStatus, overrides: Partial<ImageTask> = {}): ImageTask =>
  Object.freeze({
    id: 'task-card',
    type: 'image_generation',
    status,
    request: Object.freeze({
      providerProfileId: '',
      modelConfigId: '',
      upstreamModelSnapshot: 'opaque-model',
      configurationFingerprint: '',
      prompt: 'Original safe prompt',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 2,
      origin: Object.freeze({ kind: 'chat', workspaceItemId: 'workspace-card' }),
    }),
    createdAt: '2026-07-17T08:00:00.000Z',
    updatedAt: '2026-07-17T08:00:01.000Z',
    ...overrides,
  })

const artifactFixture = (
  id: string,
  outputId: string,
  outputIndex: number,
  overrides: Partial<ImageArtifactPublicDto> = {},
): ImageArtifactPublicDto =>
  Object.freeze({
    id,
    taskId: 'task-card',
    outputId,
    outputIndex,
    fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(id)}`,
    mimeType: 'image/png',
    width: 1024,
    height: 1024,
    sizeBytes: 4096,
    source: 'provider_url',
    contentHash: `hash-${id}`,
    contentIdentity: `identity-${id}`,
    promotions: Object.freeze([]),
    createdAt: '2026-07-17T08:00:02.000Z',
    ...overrides,
  })

const callbacks = () => ({
  onCancel: vi.fn(async () => undefined),
  onDelete: vi.fn(async () => undefined),
  onUsePromptAgain: vi.fn(),
  onEditPromptAndResend: vi.fn(),
  onDownloadArtifact: vi.fn(async (_artifactId: string) => ({ cancelled: false })),
  onStageArtifactReference: vi.fn(async (_artifactId: string) => undefined),
  onAddArtifactToCanvas: vi.fn(),
  onToast: vi.fn(),
  onError: vi.fn(),
})

const renderCard = (
  status: ImageTaskStatus,
  artifacts: readonly ImageArtifactPublicDto[] = [],
  overrides: Partial<ImageTask> = {},
  language: 'zh' | 'en' = 'en',
): string =>
  renderToStaticMarkup(
    <ImageTaskCard artifacts={artifacts} language={language} task={taskFixture(status, overrides)} {...callbacks()} />,
  )

const visibleText = (markup: string): string => markup.replace(/<[^>]*>/gu, '')

describe('ImageTaskCard markup', () => {
  it.each([
    [6000, 100, 480, 8],
    [100, 6000, 320 / 60, 320],
    [16, 16, 16, 16],
    [1, 100000, 320 / 100000, 320],
  ])(
    'keeps %sx%s media unchanged and puts actions outside its clipping box',
    (width, height, displayWidth, displayHeight) => {
      const geometry = getChatMediaGeometry({ dimensions: { width, height } })
      expect(geometry.width).toBeCloseTo(displayWidth)
      expect(geometry.height).toBeCloseTo(displayHeight)
      const markup = renderCard('succeeded', [artifactFixture('tiny-result', 'tiny-output', 0, { width, height })])
      expect(markup).toContain('data-actions-placement="adjacent"')
      expect(markup).toMatch(/<\/button><\/div><div class="image-task-card__output-actions"/u)
      expect(menuItem('More image actions', 'preview')).toBeDefined()
      expect(menuItem('More image actions', 'download')).toBeDefined()
      expect(markup).toContain('src="hoodmagic-image://artifact/tiny-result"')
      expect(markup).not.toContain('generation-media-download')
    },
  )

  it('keeps ordinary media overlay actions without a redundant adjacent action row', () => {
    const markup = renderCard('succeeded', [artifactFixture('normal-result', 'normal-output', 0)])
    expect(markup).toContain('data-actions-placement="overlay"')
    expect(markup).toContain('generation-media-download')
    expect(menuItem('More image actions', 'preview')).toBeUndefined()
    expect(menuItem('More image actions', 'download')).toBeUndefined()
  })

  it('gives tiny originals a real menu hit target without enlarging the media or clipping the adjacent row', () => {
    const selector =
      '.generation-message-entry[data-compact-message] .image-task-card__output[data-actions-placement="adjacent"] > .image-task-card__output-actions'
    const adjacentRule = compactCss.slice(
      compactCss.indexOf(selector),
      compactCss.indexOf('}', compactCss.indexOf(selector)),
    )
    expect(adjacentRule).toContain('position: static;')
    expect(adjacentRule).toContain('width: max-content;')
    expect(compactCss).toMatch(
      /\[data-actions-placement="adjacent"\] > \.image-task-card__preview,[^}]*border-radius: 0;/u,
    )
    expect(compactCss).toMatch(/\.image-task-card__preview\s*\{[^}]*width: var\(--chat-media-width\);/u)
    expect(compactCss).toMatch(
      /li:has\(> \.image-task-card__output\[data-actions-placement="adjacent"\]\)\s*\{[^}]*min-width: 32px;/u,
    )
    expect(compactCss).not.toContain('[data-narrow-media="true"]')
    expect(compactCss).toMatch(/\.image-task-card__output\s*\{[^}]*background: transparent;/u)
  })

  it('binds every adjacent-menu action to its own tiny artifact, including preview and download', async () => {
    const state = callbacks()
    const onOpenPreview = vi.fn()
    const onEditImage = vi.fn()
    for (const [index, artifactId] of ['tiny-first', 'tiny-second'].entries()) {
      const artifact = artifactFixture(artifactId, `output-${index}`, index, { width: 16, height: 16 })
      const output = presentImageTask(taskFixture('succeeded'), [artifact], 'en').outputs[0]
      if (!output || output.kind !== 'available') throw new Error('Missing available output')
      renderToStaticMarkup(
        <ImageTaskCardAvailableOutput
          output={output}
          language="en"
          pendingActions={new Set()}
          controller={createImageTaskCardActionController()}
          geometry={getChatMediaGeometry({ dimensions: artifact })}
          onOpenPreview={onOpenPreview}
          maskedEditEnabled
          onEditImage={onEditImage}
          onNaturalDimensions={vi.fn()}
          {...state}
        />,
      )
      for (const action of ['preview', 'download', 'edit', 'reference', 'canvas']) {
        const item = menuItem('More image actions', action)
        expect(item, action).toBeDefined()
        expect(item?.disabled).not.toBe(true)
        item?.onSelect()
      }
      await vi.waitFor(() => {
        expect(state.onDownloadArtifact).toHaveBeenLastCalledWith(artifactId)
        expect(state.onStageArtifactReference).toHaveBeenLastCalledWith(artifactId)
      })
      expect(onOpenPreview).toHaveBeenLastCalledWith(artifactId)
      expect(onEditImage).toHaveBeenLastCalledWith(artifactId)
      expect(state.onAddArtifactToCanvas).toHaveBeenLastCalledWith(artifactId)
    }
    expect(state.onDownloadArtifact).toHaveBeenCalledTimes(2)
    expect(state.onError).not.toHaveBeenCalled()
  })

  it.each([1, 2, 4, 10])('renders all %s actual outputs in a single result group', (count) => {
    const markup = renderCard(
      'succeeded',
      Array.from({ length: count }, (_, index) => artifactFixture(`artifact-${index}`, `output-${index}`, index)),
    )
    expect(markup.match(/<figure/gu)).toHaveLength(count)
    expect(markup).not.toContain('Next output')
    expect(markup).not.toContain(`${count} result${count === 1 ? '' : 's'}`)
  })
  it('keeps successful images free of diagnostic controls', () => {
    const markup = renderCard('succeeded', [], {
      parameterEvidence: {
        version: 1,
        stage: 'completed',
        intent: { size: '1536x2048' },
        frozen: { size: '1536x2048' },
        sent: { size: '1536x2048' },
        outputs: [{ outputIndex: 0, source: 'base64', width: 1536, height: 2048, format: 'png', status: 'accepted' }],
      },
    })
    expect(markup).not.toContain('Copy diagnostics')
    expect(markup).not.toContain('image_generation_succeeded')
    expect(markup).not.toContain('role="alert"')
  })

  it.each([
    ['queued', 'Queued', 'Image task: Queued'],
    ['running', 'Running', 'Image task: Running'],
    ['succeeded', 'Succeeded', 'Image task: Succeeded'],
    ['failed', 'Failed', 'Image task: Failed'],
    ['cancelled', 'Cancelled', 'Image task: Cancelled'],
  ] as const)('server-renders a localized %s card with status semantics', (status, label, ariaLabel) => {
    const markup = renderCard(status)

    expect(markup).toContain('<article class="image-task-card generation-message-entry"')
    expect(markup).toContain(`aria-label="${ariaLabel}"`)
    if (status !== 'succeeded') {
      expect(markup).toContain(`class="status-badge status-${status}"`)
      expect(visibleText(markup)).toContain(label)
    } else {
      expect(markup).not.toContain('status-badge')
      expect(visibleText(markup)).not.toContain(label)
    }
    expect(markup).toContain('generation-message-entry__header')
  })

  it('renders the full prompt, localized time, parameters, and media in reference order', () => {
    const markup = renderCard('succeeded', [
      artifactFixture('artifact-a', 'output-a', 0),
      artifactFixture('artifact-b', 'output-b', 1),
      artifactFixture('artifact-c', 'output-c', 2),
      artifactFixture('artifact-d', 'output-d', 3),
    ])
    const promptIndex = markup.indexOf('generation-message-entry__prompt')
    const metadataIndex = markup.indexOf('generation-message-entry__metadata')
    const galleryIndex = markup.indexOf('generation-media-gallery')

    expect(promptIndex).toBeGreaterThanOrEqual(0)
    expect(metadataIndex).toBeGreaterThan(promptIndex)
    expect(galleryIndex).toBeGreaterThan(metadataIndex)
    expect(markup).toContain('class="image-task-card__actions generation-message-entry__actions"')
    expect(markup).toContain('Original safe prompt')
    expect(markup).toContain('opaque-model')
    expect(markup).not.toContain('<details')
    expect(markup).toContain('Auto quality')
    expect(markup).toContain('PNG')
    expect(markup).not.toContain('auto · png · 2')
    expect(markup.match(/<figure/gu)).toHaveLength(4)
    expect(markup.match(/image-task-card__open-preview/gu)).toHaveLength(4)
    expect(markup).not.toContain('4 results')
    expect(source).not.toContain('<MediaViewer')
    expect(source).toContain("source: { kind: 'image_artifact', artifactId }")
    expect(markup).not.toContain('2026-07-17T08:00:00.000Z</')
  })

  it('keeps persisted dimensions internal without rewriting history', () => {
    const requestedSize = '1536x2048'
    const actualWidth = 1536
    const actualHeight = 1024
    const markup = renderToStaticMarkup(
      <ImageTaskCard
        artifacts={[
          artifactFixture('artifact-history-size', 'output-history-size', 0, {
            width: actualWidth,
            height: actualHeight,
          }),
        ]}
        language="en"
        task={taskFixture('succeeded', {
          request: {
            ...taskFixture('succeeded').request,
            size: requestedSize,
          },
        })}
        {...callbacks()}
      />,
    )

    expect(markup).not.toContain('Requested output: 1,536 x 2,048')
    expect(markup).not.toContain('Actual output: 1,536 x 1,024')
    expect(markup).not.toContain('data-image-output-size-fact="request-and-decode"')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).not.toContain('contentHash')
    expect(markup).not.toContain('contentIdentity')
    expect(markup).not.toContain('provider_url')
  })

  it('does not invent decoded dimensions when the persisted artifact facts are incomplete or out of bounds', () => {
    const markup = renderToStaticMarkup(
      <ImageTaskCard
        artifacts={[
          artifactFixture('artifact-invalid-size', 'output-invalid-size', 0, {
            width: 0,
            height: 1024,
          }),
        ]}
        language="en"
        task={taskFixture('succeeded')}
        {...callbacks()}
      />,
    )

    expect(markup).not.toContain('data-image-output-size-fact="request-and-decode"')
    expect(markup).not.toContain('Actual output:')
  })

  it('shows delete only for terminal messages and requires localized confirmation', () => {
    expect(renderCard('succeeded')).toContain('More message actions')
    expect(menuItem('More message actions', 'delete')?.label).toBe('Delete message')
    renderCard('failed')
    expect(menuItem('More message actions', 'delete')?.label).toBe('Delete message')
    expect(visibleText(renderCard('running'))).not.toContain('Delete message')
    expect(source).toContain('window.confirm(copy.messageStream.confirmDelete)')
    expect(source).toMatch(/controller\s*\.\s*delete\(presentation\.taskId,\s*onDelete\)/u)
  })

  it('renders exact Chinese status semantics without hard-coded component prose', () => {
    const markup = renderCard('running', [], {}, 'zh')
    expect(markup).toContain('aria-label="图片任务：生成中"')
    expect(visibleText(markup)).toContain('生成中')
    expect(visibleText(markup)).toContain('正在等待本地图片结果…')
  })

  it('renders zero, one, and multiple outputs in presentation order', () => {
    const zero = renderCard('succeeded')
    const one = renderCard('succeeded', [artifactFixture('artifact-one', 'output-one', 0)])
    const many = renderCard('succeeded', [
      artifactFixture('artifact-third', 'output-third', 2),
      artifactFixture('artifact-first', 'output-first', 0),
      artifactFixture('artifact-second', 'output-second', 1),
    ])

    expect(zero).not.toContain('<img')
    expect(zero).toContain('No local image result is available.')
    expect(one.match(/<img\b/gu)).toHaveLength(1)
    expect(many.match(/<img\b/gu)).toHaveLength(3)
    expect(many).toContain('artifact-first')
    expect(many).toContain('src="hoodmagic-image://artifact/artifact-second"')
    expect(many.indexOf('artifact-first')).toBeLessThan(many.indexOf('artifact-second'))
    expect(source).toContain('key={output.outputId}')
    expect(source).not.toMatch(/key=\{index\}|key=\{outputIndex\}/u)
  })

  it.each(['failed', 'cancelled'] as const)('keeps a partial artifact visible on %s cards', (status) => {
    const markup = renderCard(status, [artifactFixture('artifact-partial', 'output-partial', 0)], {
      result: { artifactIds: ['artifact-partial'], failedOutputCount: 1 },
      ...(status === 'failed' ? { error: { message: 'Safe failure.' } } : {}),
    })

    expect(markup).toContain('hoodmagic-image://artifact/artifact-partial')
    expect(markup).toContain('1 successful image(s) were preserved; 1 did not succeed.')
    expect(markup).toContain('aria-label="Download"')
    expect(markup).toContain('More image actions')
    expect(menuItem('More image actions', 'reference')?.disabled).toBe(false)
  })

  it('shows running partial outputs with real disabled action buttons', () => {
    const markup = renderCard('running', [artifactFixture('artifact-running', 'output-running', 0)])
    const buttons = markup.match(/<button[\s\S]*?<\/button>/gu) ?? []

    expect(markup).toContain('hoodmagic-image://artifact/artifact-running')
    expect(buttons.find((button) => button.includes('Download'))).toContain('disabled=""')
    expect(menuItem('More image actions', 'reference')?.disabled).toBe(true)
    expect(buttons.find((button) => button.includes('Download'))).toContain('data-disabled-reason="')
    expect(markup).toContain('More image actions')
  })

  it('uses only a controlled fileUrl for img src and localizes the alt text', () => {
    const artifact = artifactFixture('artifact-safe', 'output-safe', 3)
    const markup = renderCard('succeeded', [artifact])

    expect(markup).toContain('src="hoodmagic-image://artifact/artifact-safe"')
    expect(markup).toContain('alt="Generated image 4"')
    expect(markup).not.toContain(artifact.contentHash)
    expect(markup).not.toContain(artifact.contentIdentity)
  })

  it('formats output label interpolation with the active locale helper', () => {
    const markup = renderCard('succeeded', [artifactFixture('artifact-large-index', 'output-large-index', 999)])

    expect(markup).toContain('aria-label="Output 1,000"')
    expect(visibleText(markup)).not.toContain('Output 1,000')
  })

  it('renders malicious and declared-missing artifacts as placeholders without media or actions', () => {
    const sentinel = 'UNSAFE_REMOTE_SENTINEL'
    const markup = renderCard(
      'succeeded',
      [
        artifactFixture('artifact-unsafe', 'output-unsafe', 0, {
          fileUrl: `https://provider.example/${sentinel}`,
        }),
      ],
      { result: { artifactIds: ['artifact-unsafe', 'artifact-declared-missing'] } },
    )

    expect(markup).not.toContain('<img')
    expect(markup).not.toContain('>Download<')
    expect(markup).not.toContain('>Use as reference<')
    expect(markup.match(/The local image is temporarily unavailable\./gu)).toHaveLength(2)
    expect(markup).not.toContain('2 results')
    expect(markup).not.toContain(sentinel)
  })

  it('retains output identity while hiding revised prompts and output numbering', () => {
    const markup = renderCard('succeeded', [
      artifactFixture('artifact-a', 'output-a', 0, { revisedPrompt: 'First distinct revision' }),
      artifactFixture('artifact-b', 'output-b', 1),
      artifactFixture('artifact-c', 'output-c', 2, { revisedPrompt: 'Third distinct revision' }),
    ])
    const figures = markup.match(/<figure[\s\S]*?<\/figure>/gu) ?? []

    expect(figures[0]).not.toContain('First distinct revision')
    expect(figures[0]).not.toContain('Third distinct revision')
    expect(figures).toHaveLength(3)
    expect(markup).not.toContain('Revised prompt')
    expect(markup).not.toContain('Third distinct revision')
    expect(markup).not.toContain('3 results')
  })

  it('renders only the redacted failed message as an alert', () => {
    const sentinel = 'RAW_PROVIDER_FAILURE_SENTINEL'
    const error = Object.assign(
      { message: 'Safe redacted failure.' },
      {
        endpoint: `https://provider.example/${sentinel}`,
        requestSummary: { finalEndpoint: sentinel },
        raw: sentinel,
        cause: sentinel,
      },
    ) as unknown as NonNullable<ImageTask['error']>
    const markup = renderCard('failed', [], { error })

    expect(markup).toContain('role="alert"')
    expect(markup).toContain('Safe redacted failure.')
    expect(markup).not.toContain(sentinel)
  })

  it('keeps historical size failure facts out of the card', () => {
    const sentinel = 'https://provider.example/private-output.png?signature=SECRET'
    const error = Object.assign(
      {
        code: 'image_output_size_mismatch',
        message: 'The generated image dimensions did not match the requested output.',
      },
      {
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
        rawResponse: sentinel,
        localPath: 'C:\\private\\output.png',
        contentHash: 'f'.repeat(64),
      },
    ) as unknown as NonNullable<ImageTask['error']>
    const markup = renderCard('failed', [], { error })

    expect(visibleText(markup)).not.toContain('Requested output: 1,536 x 2,048')
    expect(visibleText(markup)).not.toContain('Actual output: 1,536 x 1,024')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).not.toContain(sentinel)
    expect(markup).not.toContain('C:\\private\\output.png')
    expect(markup).not.toContain('f'.repeat(64))
  })

  it('keeps usable partial-success outputs without diagnostic facts', () => {
    const sentinel = 'https://provider.example/private-output.png?signature=SECRET'
    const warning = Object.assign(
      {
        code: 'image_output_size_mismatch',
        message: sentinel,
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
      {
        endpoint: sentinel,
        filePath: 'C:\\private\\output.png',
        contentHash: 'f'.repeat(64),
      },
    ) as unknown as NonNullable<NonNullable<ImageTask['result']>['warnings']>[number]
    const markup = renderCard('succeeded', [artifactFixture('artifact-valid', 'output-valid', 0)], {
      result: {
        artifactIds: ['artifact-valid'],
        outputCount: 1,
        failedOutputCount: 1,
        warnings: [warning],
      },
    })

    expect(markup).toContain('hoodmagic-image://artifact/artifact-valid')
    expect(visibleText(markup)).not.toContain('Requested output: 1,536 x 2,048')
    expect(visibleText(markup)).not.toContain('Actual output: 1,536 x 1,024')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).not.toContain(sentinel)
    expect(markup).not.toContain('C:\\private\\output.png')
    expect(markup).not.toContain('f'.repeat(64))
  })

  it('ignores incomplete or unsafe output-size fields', () => {
    const error = Object.assign(
      { code: 'image_output_size_mismatch', message: 'Safe redacted failure.' },
      {
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: -1,
          actualHeight: 1024,
        },
      },
    ) as unknown as NonNullable<ImageTask['error']>
    const markup = renderCard('failed', [], { error })

    expect(markup).not.toContain('data-image-output-size')
    expect(visibleText(markup)).not.toContain('Requested output:')
    expect(visibleText(markup)).not.toContain('Actual output:')
  })

  it('shows Cancel only for active cards and wires the exact task identity in source', () => {
    for (const status of ['queued', 'running'] as const) {
      expect(renderCard(status)).toContain('>Cancel task<')
    }
    for (const status of ['succeeded', 'failed', 'cancelled'] as const) {
      expect(renderCard(status)).not.toContain('>Cancel task<')
    }
    expect(source).toContain('controller.cancel(presentation.taskId, onCancel)')
  })

  it('shows only the correct terminal original-prompt action without submitting', () => {
    for (const state of ['succeeded', 'failed', 'cancelled'] as const) expect(renderCard(state)).toContain('>Re-edit<')
    expect(renderCard('running')).not.toContain('>Re-edit<')
    expect(source).toContain('onUsePromptAgain(presentation.prompt)')
    expect(source).toContain('onEditPromptAndResend(presentation.prompt)')
  })

  it('uses native labelled controls, decorative icons, semantic outputs, and no custom keyboard emulation', () => {
    const markup = renderCard('succeeded', [artifactFixture('artifact-a11y', 'output-a11y', 0)])

    expect(markup).toContain('<ul class="image-task-card__outputs generation-media-gallery"')
    expect(markup).toContain('<figure')
    expect(markup).not.toContain('<figcaption')
    expect(markup.match(/type="button"/gu)).toHaveLength(5)
    expect(markup.match(/aria-hidden="true"/gu)?.length).toBeGreaterThanOrEqual(2)
    expect(source).not.toContain('onKeyDown=')
    expect(source).not.toContain('Enter')
    expect(source).not.toContain('Space')
  })

  it('contains only the pathless Canvas callback and no bridge, provider URL, secret, raw body, path, binary, hash, or promotion rendering', () => {
    const forbidden = [
      ['window', 'videoTool'].join('.'),
      ['api', 'Key'].join(''),
      ['credential', 'Id'].join(''),
      ['provider', 'Payload'].join(''),
      ['raw', 'ProviderBody'].join(''),
      ['destination', 'Path'].join(''),
      ['data', ':image'].join(''),
    ]
    for (const value of forbidden) expect(implementationSource).not.toContain(value)
    expect(outputsSource).toContain('onAddArtifactToCanvas(output.artifact.id)')
    expect(implementationSource).not.toContain('.contentHash')
    expect(implementationSource).not.toContain('.contentIdentity')
    expect(implementationSource).not.toContain('.promotions')
    expect(implementationSource).not.toContain('http://')
    expect(implementationSource).not.toContain('https://')
  })

  it('shows Add to Canvas only for a verified terminal artifact', () => {
    renderCard('succeeded', [artifactFixture('artifact-canvas', 'output-canvas', 0)])
    expect(menuItem('More image actions', 'canvas')?.label).toBe('Add to Canvas')
    expect(menuItem('More image actions', 'canvas')?.disabled).toBe(false)
    renderCard('running', [artifactFixture('artifact-running', 'output-running', 0)])
    expect(menuItem('More image actions', 'canvas')?.disabled).toBe(true)
  })

  it('lets the shared flow transfer a registered completed image while its other outputs are still generating', () => {
    const artifact = artifactFixture('completed-second-image', 'second-output', 1)
    const state = callbacks(), onAddChatResultToCanvas = vi.fn()
    const task = taskFixture('running', { result: { artifactIds: [artifact.id], failedOutputCount: 0 } })
    renderToStaticMarkup(
      <ImageTaskCard artifacts={[artifact]} language="en" task={task} {...state} onAddChatResultToCanvas={onAddChatResultToCanvas} />,
    )
    const action = menuItem('More image actions', 'canvas')
    expect(action?.disabled).toBe(false)
    expect(menuItem('More image actions', 'reference')?.disabled).toBe(true)
    action?.onSelect()
    action?.onSelect()
    expect(onAddChatResultToCanvas).toHaveBeenCalledTimes(1)
    expect(onAddChatResultToCanvas).toHaveBeenCalledWith({
      source: { kind: 'image_artifact', workspaceItemId: 'workspace-card', taskId: task.id, artifactId: artifact.id },
      mediaKind: 'image', title: 'Image result 2', previewUrl: artifact.fileUrl,
    })
    expect(state.onAddArtifactToCanvas).not.toHaveBeenCalled()
    expect(state.onError).not.toHaveBeenCalled()
  })

  it.each(['running', 'succeeded'] as const)('does not transfer an image outside the accepted %s task result', (status) => {
    const artifact = artifactFixture('unregistered-image', 'unregistered-output', 0)
    const state = callbacks(), onAddChatResultToCanvas = vi.fn()
    renderToStaticMarkup(
      <ImageTaskCard artifacts={[artifact]} language="en" task={taskFixture(status)} {...state} onAddChatResultToCanvas={onAddChatResultToCanvas} />,
    )
    const action = menuItem('More image actions', 'canvas')
    expect(action?.disabled).toBe(true)
    action?.onSelect()
    expect(onAddChatResultToCanvas).not.toHaveBeenCalled()
    expect(state.onAddArtifactToCanvas).not.toHaveBeenCalled()
    expect(state.onError).toHaveBeenCalledWith('Could not verify the result’s source. Check task history.')
  })
})

describe('ImageTaskCard action controller', () => {
  it('routes pathless download by exact artifact ID and maps success or cancel booleans', async () => {
    const controller = createImageTaskCardActionController()
    const success = callbacks()

    await controller.download({
      artifactId: 'artifact-download',
      language: 'en',
      onDownloadArtifact: success.onDownloadArtifact,
      onToast: success.onToast,
      onError: success.onError,
    })
    expect(success.onDownloadArtifact).toHaveBeenCalledOnce()
    expect(success.onDownloadArtifact).toHaveBeenCalledWith('artifact-download')
    expect(success.onToast).toHaveBeenCalledWith('Image saved.', undefined, 'success')
    expect(success.onError).not.toHaveBeenCalled()

    success.onDownloadArtifact.mockResolvedValue({ cancelled: true })
    await controller.download({
      artifactId: 'artifact-cancelled-download',
      language: 'zh',
      onDownloadArtifact: success.onDownloadArtifact,
      onToast: success.onToast,
      onError: success.onError,
    })
    expect(success.onToast).toHaveBeenLastCalledWith('已取消保存图片。', undefined, 'info')
    expect(success.onDownloadArtifact.mock.calls.at(-1)?.[0]).toBe('artifact-cancelled-download')
  })

  it('maps download rejection to generic typed copy without exposing a path or caught value', async () => {
    const controller = createImageTaskCardActionController()
    const state = callbacks()
    const sentinel = 'C:\\private\\DOWNLOAD_SENTINEL.png'
    state.onDownloadArtifact.mockRejectedValue(new Error(sentinel))

    await controller.download({
      artifactId: 'artifact-failed-download',
      language: 'en',
      onDownloadArtifact: state.onDownloadArtifact,
      onToast: state.onToast,
      onError: state.onError,
    })

    expect(state.onError).toHaveBeenCalledWith('Image download failed.')
    expect(JSON.stringify(state.onError.mock.calls)).not.toContain(sentinel)
    expect(state.onToast).not.toHaveBeenCalled()
  })

  it('stages the exact artifact ID and emits only safe localized success or failure feedback', async () => {
    const controller = createImageTaskCardActionController()
    const state = callbacks()

    await controller.stageReference({
      artifactId: 'artifact-reference',
      language: 'en',
      onStageArtifactReference: state.onStageArtifactReference,
      onToast: state.onToast,
      onError: state.onError,
    })
    expect(state.onStageArtifactReference).toHaveBeenCalledWith('artifact-reference')
    expect(state.onToast).toHaveBeenCalledWith('Image added as a reference.', undefined, 'success')

    state.onStageArtifactReference.mockRejectedValue(new Error('private provider payload'))
    await controller.stageReference({
      artifactId: 'artifact-reference-failed',
      language: 'zh',
      onStageArtifactReference: state.onStageArtifactReference,
      onToast: state.onToast,
      onError: state.onError,
    })
    expect(state.onError).toHaveBeenCalledWith('参考图暂存失败。')
    expect(JSON.stringify(state.onError.mock.calls)).not.toContain('private provider payload')
  })

  it('routes exact cancel task ID once', async () => {
    const controller = createImageTaskCardActionController()
    const onCancel = vi.fn(async () => undefined)

    await controller.cancel('task-exact', onCancel)

    expect(onCancel).toHaveBeenCalledOnce()
    expect(onCancel).toHaveBeenCalledWith('task-exact')
  })

  it('routes exact delete task ID once', async () => {
    const controller = createImageTaskCardActionController()
    const onDelete = vi.fn(async () => undefined)

    await controller.delete('task-delete-exact', onDelete)

    expect(onDelete).toHaveBeenCalledOnce()
    expect(onDelete).toHaveBeenCalledWith('task-delete-exact')
  })

  it.each(['cancel', 'delete', 'download', 'stageReference'] as const)(
    'synchronously guards duplicate %s activation while leaving unrelated action keys independent',
    async (action) => {
      let finish = (): void => undefined
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      const controller = createImageTaskCardActionController()
      const onCancel = vi.fn(async () => {
        await pending
      })
      const onDelete = vi.fn(async () => {
        await pending
      })
      const onDownload = vi.fn(async () => {
        await pending
        return { cancelled: false }
      })
      const onStage = vi.fn(async () => {
        await pending
      })
      const onToast = vi.fn()
      const onError = vi.fn()
      const invoke = (id: string) =>
        action === 'cancel'
          ? controller.cancel(id, onCancel)
          : action === 'delete'
            ? controller.delete(id, onDelete)
            : action === 'download'
              ? controller.download({
                  artifactId: id,
                  language: 'en',
                  onDownloadArtifact: onDownload,
                  onToast,
                  onError,
                })
              : controller.stageReference({
                  artifactId: id,
                  language: 'en',
                  onStageArtifactReference: onStage,
                  onToast,
                  onError,
                })

      const first = invoke('stable-id')
      const duplicate = invoke('stable-id')
      const unrelated = invoke('other-id')

      expect(
        onCancel.mock.calls.length +
          onDelete.mock.calls.length +
          onDownload.mock.calls.length +
          onStage.mock.calls.length,
      ).toBe(2)
      finish()
      await Promise.all([first, duplicate, unrelated])
    },
  )
})
