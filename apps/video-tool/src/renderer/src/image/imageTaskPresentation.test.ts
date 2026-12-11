import type { ImageArtifactPublicDto, ImageTask, ImageTaskStatus } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import { imageDownloadFeedback, isControlledImageArtifact, presentImageTask } from './imageTaskPresentation'

const taskFixture = (status: ImageTaskStatus, overrides: Partial<ImageTask> = {}): ImageTask =>
  Object.freeze({
    id: 'task-owned',
    type: 'image_generation',
    status,
    request: Object.freeze({
      providerProfileId: '',
      modelConfigId: '',
      upstreamModelSnapshot: 'opaque-model',
      configurationFingerprint: '',
      prompt: 'A lantern in rain',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 3,
      origin: Object.freeze({ kind: 'chat', workspaceItemId: 'workspace-1' }),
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
    taskId: 'task-owned',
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

const unsafeRuntimeKey = (left: string, right: string): string => `${left}${right}`

describe('image task presentation', () => {
  it.each([
    ['en', 'queued', 'Queued'],
    ['en', 'running', 'Running'],
    ['en', 'succeeded', 'Succeeded'],
    ['en', 'failed', 'Failed'],
    ['en', 'cancelled', 'Cancelled'],
    ['zh', 'queued', '排队中'],
    ['zh', 'running', '生成中'],
    ['zh', 'succeeded', '成功'],
    ['zh', 'failed', '失败'],
    ['zh', 'cancelled', '已取消'],
    ['zh', 'submission_unknown', '等待确认'],
    ['en', 'submission_unknown', 'Awaiting confirmation'],
  ] as const)('localizes the exact %s %s label', (language, status, statusLabel) => {
    expect(presentImageTask(taskFixture(status), [], language).statusLabel).toBe(statusLabel)
  })

  it.each([
    ['queued', true, true, false, false],
    ['running', true, true, false, false],
    ['succeeded', false, false, true, false],
    ['failed', false, false, false, true],
    ['cancelled', false, false, false, false],
  ] as const)(
    'derives exact %s activity and prompt action flags',
    (status, active, canCancel, canUsePromptAgain, canEditPromptAndResend) => {
      expect(presentImageTask(taskFixture(status), [], 'en')).toMatchObject({
        taskId: 'task-owned',
        status,
        prompt: 'A lantern in rain',
        active,
        canCancel,
        canUsePromptAgain,
        canEditPromptAndResend,
      })
    },
  )

  it('uses distinct active and terminal empty copy only when no output is declared', () => {
    expect(presentImageTask(taskFixture('running'), [], 'en')).toEqual({
      taskId: 'task-owned',
      status: 'running',
      statusLabel: 'Running',
      prompt: 'A lantern in rain',
      active: true,
      canCancel: true,
      canUsePromptAgain: false,
      canEditPromptAndResend: false,
      outputs: [],
      emptyMessage: 'Waiting for a local image result…',
    })
    expect(presentImageTask(taskFixture('cancelled'), [], 'zh').emptyMessage).toBe('没有可用的本地图片结果。')
  })

  it('filters by exact task ID and sorts by output index, output ID, then artifact ID', () => {
    const otherTask = artifactFixture('other', 'output-0', 0, { taskId: 'task-other' })
    const artifacts = Object.freeze([
      artifactFixture('artifact-z', 'output-z', 2),
      artifactFixture('artifact-b', 'output-a', 1),
      otherTask,
      artifactFixture('artifact-a', 'output-a', 1),
      artifactFixture('artifact-first', 'output-first', 0),
    ])

    const result = presentImageTask(taskFixture('succeeded'), artifacts, 'en')

    expect(result.outputs.map((output) => output.key)).toEqual(['output-first', 'output-a', 'output-a', 'output-z'])
    expect(result.outputs.map((output) => (output.kind === 'available' ? output.artifact.id : ''))).toEqual([
      'artifact-first',
      'artifact-a',
      'artifact-b',
      'artifact-z',
    ])
    expect(JSON.stringify(result)).not.toContain('task-other')
  })

  it('uses locale-independent exact string ordering for stable tie breaks', () => {
    const result = presentImageTask(
      taskFixture('succeeded'),
      [artifactFixture('artifact-umlaut', 'output-ä', 0), artifactFixture('artifact-z', 'output-z', 0)],
      'en',
    )

    expect(result.outputs.map((output) => output.key)).toEqual(['output-z', 'output-ä'])
  })

  it('uses outputId as the stable key while displayIndex is copy-only', () => {
    const [output] = presentImageTask(
      taskFixture('succeeded'),
      [artifactFixture('artifact-9', 'stable-output-id', 9)],
      'en',
    ).outputs

    expect(output).toMatchObject({
      kind: 'available',
      key: 'stable-output-id',
      outputId: 'stable-output-id',
      outputIndex: 9,
      displayIndex: 10,
      alt: 'Generated image 10',
      actionsDisabled: false,
    })
    expect(output?.key).not.toBe('0')
  })

  it.each(['running', 'failed', 'cancelled'] as const)(
    'preserves available partial artifacts for a %s task',
    (status) => {
      const result = presentImageTask(
        taskFixture(status, {
          ...(status === 'failed' ? { error: { message: 'Safe failure.' } } : {}),
          result: { artifactIds: ['artifact-0'], failedOutputCount: 2 },
        }),
        [artifactFixture('artifact-0', 'output-0', 0)],
        'en',
      )

      expect(result.outputs).toHaveLength(1)
      expect(result.outputs[0]).toMatchObject({
        kind: 'available',
        key: 'output-0',
        actionsDisabled: status === 'running',
      })
      expect(result.partialMessage).toBe('1 successful image(s) were preserved; 2 did not succeed.')
    },
  )

  it('uses actual available count in partial copy without claiming declared missing output success', () => {
    const result = presentImageTask(
      taskFixture('failed', {
        result: { artifactIds: ['artifact-present', 'artifact-missing'], failedOutputCount: 4 },
        error: { message: 'Safe failure.' },
      }),
      [artifactFixture('artifact-present', 'output-present', 0)],
      'zh',
    )

    expect(result.outputs).toHaveLength(2)
    expect(result.partialMessage).toBe('已保留 1 张成功图片，另有 4 张未成功。')
    expect(result.partialMessage).not.toContain('2 张成功')
  })

  it('inserts declared missing artifacts at their original result positions', () => {
    const result = presentImageTask(
      taskFixture('succeeded', {
        result: { artifactIds: ['artifact-missing-b', 'artifact-present', 'artifact-missing-a'] },
      }),
      [artifactFixture('artifact-present', 'output-present', 1)],
      'en',
    )

    expect(result.outputs).toEqual([
      {
        kind: 'missing',
        displayIndex: 1,
        key: 'missing:artifact-missing-b',
        artifactId: 'artifact-missing-b',
        label: 'The local image is temporarily unavailable.',
      },
      expect.objectContaining({ kind: 'available', key: 'output-present' }),
      {
        kind: 'missing',
        displayIndex: 3,
        key: 'missing:artifact-missing-a',
        artifactId: 'artifact-missing-a',
        label: 'The local image is temporarily unavailable.',
      },
    ])
    expect(Object.keys(result.outputs[0] ?? {}).sort()).toEqual(['artifactId', 'displayIndex', 'key', 'kind', 'label'])
  })

  it('accepts only the exact controlled URL for the artifact own stable ID', () => {
    const controlled = artifactFixture('artifact id/一', 'output-safe', 0)
    expect(isControlledImageArtifact(controlled)).toBe(true)

    const rejectedUrls = [
      'file:///private/artifact.png',
      'C:\\private\\artifact.png',
      '\\\\server\\private\\artifact.png',
      'https://provider.example/private.png',
      'hoodmagic-image://artifact/wrong-artifact',
      `${controlled.fileUrl}?token=private`,
      `${controlled.fileUrl}#fragment`,
      '/runtime/private/artifact.png',
    ]
    for (const fileUrl of rejectedUrls) {
      expect(isControlledImageArtifact({ ...controlled, fileUrl })).toBe(false)
    }
  })

  it('turns an unsafe present artifact into a localized placeholder without echoing its URL', () => {
    const sentinel = 'UNSAFE_PROVIDER_URL_SENTINEL'
    const result = presentImageTask(
      taskFixture('succeeded'),
      [
        artifactFixture('artifact-unsafe', 'output-unsafe', 0, {
          fileUrl: `https://provider.example/${sentinel}`,
        }),
      ],
      'en',
    )

    expect(result.outputs).toEqual([
      {
        kind: 'missing',
        displayIndex: 1,
        key: 'unsafe:output-unsafe',
        artifactId: 'artifact-unsafe',
        label: 'The local image is temporarily unavailable.',
      },
    ])
    expect(JSON.stringify(result)).not.toContain(sentinel)
  })

  it('keeps revised prompts output-specific and never falls back to the task prompt', () => {
    const result = presentImageTask(
      taskFixture('succeeded'),
      [
        artifactFixture('artifact-a', 'output-a', 0, { revisedPrompt: 'First revision' }),
        artifactFixture('artifact-b', 'output-b', 1),
        artifactFixture('artifact-c', 'output-c', 2, { revisedPrompt: 'Third revision' }),
      ],
      'en',
    )

    expect(result.outputs.map((output) => (output.kind === 'available' ? output.revisedPrompt : undefined))).toEqual([
      'First revision',
      undefined,
      'Third revision',
    ])
    expect(JSON.stringify(result.outputs[1])).not.toContain('A lantern in rain')
  })

  it('exposes only the failed task redacted message and drops every raw error field', () => {
    const sentinel = 'RAW_ERROR_SENTINEL'
    const error = Object.assign(
      { message: 'A safe localized failure.' },
      {
        endpoint: `https://provider.example/${sentinel}`,
        requestSummary: { finalEndpoint: sentinel, sourceImageFileName: sentinel },
        upstreamCode: sentinel,
        cause: sentinel,
        stack: sentinel,
        raw: sentinel,
      },
    ) as unknown as NonNullable<ImageTask['error']>
    const result = presentImageTask(taskFixture('failed', { error }), [], 'en')

    expect(result.errorMessage).toBe('A safe localized failure.')
    expect(JSON.stringify(result)).not.toContain(sentinel)
    expect(presentImageTask(taskFixture('cancelled', { error }), [], 'en').errorMessage).toBeUndefined()
  })

  it('maps pathless download completion from the cancelled boolean only', () => {
    expect(imageDownloadFeedback({ cancelled: false }, 'en')).toBe('Image saved.')
    expect(imageDownloadFeedback({ cancelled: true }, 'en')).toBe('Image save cancelled.')
    expect(imageDownloadFeedback({ cancelled: false }, 'zh')).toBe('图片已保存。')
    expect(imageDownloadFeedback({ cancelled: true }, 'zh')).toBe('已取消保存图片。')
  })

  it('does not mutate inputs and recursively drops unknown secret, path, binary, provider, and promotion sentinels', () => {
    const sentinel = 'MUST_NOT_ESCAPE_PRESENTATION'
    const safeTask = taskFixture('failed', {
      error: Object.assign(
        { message: 'Safe failure.' },
        {
          [unsafeRuntimeKey('author', 'ization')]: sentinel,
          [unsafeRuntimeKey('credential', 'Id')]: sentinel,
          endpoint: `https://provider.example/${sentinel}`,
          requestSummary: { sourceImageFileName: `C:\\private\\${sentinel}.png` },
          raw: sentinel,
        },
      ) as unknown as NonNullable<ImageTask['error']>,
    })
    const task = Object.freeze({
      ...safeTask,
      [unsafeRuntimeKey('api', 'Key')]: sentinel,
      destinationPath: `C:\\downloads\\${sentinel}.png`,
      bytes: new Uint8Array([1, 2, 3]),
    }) as ImageTask
    const safeArtifact = artifactFixture('artifact-secure', 'output-secure', 0)
    const artifact = Object.freeze({
      ...safeArtifact,
      providerUrl: `https://provider.example/${sentinel}`,
      dataUrl: `data:image/png;base64,${sentinel}`,
      destinationPath: `/private/${sentinel}`,
      promotionTargetIdentity: sentinel,
      rawProviderBody: sentinel,
    }) as ImageArtifactPublicDto
    const tasksBefore = JSON.stringify(task)
    const artifacts = Object.freeze([artifact])
    const artifactsBefore = JSON.stringify(artifacts)

    const result = presentImageTask(task, artifacts, 'en')
    const serialized = JSON.stringify(result)

    expect(serialized).not.toContain(sentinel)
    expect(serialized).not.toContain('data:image')
    expect(serialized).not.toContain('provider.example')
    expect(JSON.stringify(task)).toBe(tasksBefore)
    expect(JSON.stringify(artifacts)).toBe(artifactsBefore)
  })
})
