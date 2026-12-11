import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { CanvasGenerationVersionsDialog } from './CanvasGenerationVersionsDialog'
import { generationResultPreview } from './generationResultPreview'

const run = (id: string): GenerationRun =>
  ({
    id,
    status: 'succeeded',
  }) as unknown as GenerationRun

const artifact = ({
  id,
  mediaKind,
  runId,
  locator,
}: {
  id: string
  mediaKind: 'audio' | 'image' | 'text' | 'video'
  runId: string
  locator: GenerationArtifact['locator']
}) =>
  ({
    availability: 'available',
    contentIdentity: `sha256:${id.padEnd(64, '0')}`,
    createdAt: '2026-08-14T08:00:00.000Z',
    id,
    isPrimary: true,
    locator,
    mediaKind,
    metadata: {},
    nodeId: 'node-1',
    outputIndex: 0,
    role: 'primary',
    runId,
    workflowId: 'workflow-1',
  }) as unknown as GenerationArtifact

describe('CanvasGenerationVersionsDialog', () => {
  it('keeps failed text tasks and internal recovery details out of the result versions dialog', () => {
    const failedRun = {
      ...run('save-failed'), mediaKind: 'text', configurationSnapshot: {},
      acceptedAt: '2026-10-20T00:00:00.000Z', status: 'failed',
      error: { code: 'text_output_save_failed', message: 'Completed output is available locally.', retryable: false, recoveryAvailable: true },
      execution: { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false },
    } as GenerationRun
    const render = (recoverable: boolean) => renderToStaticMarkup(
      <CanvasGenerationVersionsDialog artifacts={[]} disabled={false} language="zh" mediaKind="text"
        nodeLabel="Text" onClose={vi.fn()} onPin={vi.fn()}
        runs={[{ ...failedRun, execution: { ...failedRun.execution!, canRecoverLocal: recoverable } }]} />,
    )
    const markup = render(true)
    expect(markup).toContain('暂无可选生成版本')
    expect(markup).not.toContain('任务记录')
    expect(markup).not.toContain('text_output_save_failed')
    expect(markup).not.toContain('Completed output is available locally.')
    expect(markup).not.toContain('恢复结果保存')
    expect(markup).not.toContain('停止本地等待')
    expect(markup).not.toContain('查询供应商')
    expect(render(false)).not.toContain('恢复结果保存')
  })

  it.each(['image', 'video', 'audio'] as const)(
    'shows managed transferred %s V1 with a safe source label and unchanged preview URL',
    (mediaKind) => {
      const url = `${mediaKind === 'image' ? 'hoodmagic-image' : 'hoodmagic-media'}://workbench/${'a'.repeat(64)}.${mediaKind === 'image' ? 'png' : mediaKind === 'video' ? 'mp4' : 'wav'}`
      const markup = renderToStaticMarkup(
        <CanvasGenerationVersionsDialog
          artifacts={[
            {
              ...artifact({
                id: 'transferred',
                mediaKind,
                runId: 'transfer',
                locator: { kind: 'controlled_local', url },
              }),
              origin: 'transferred_generation',
            },
          ]}
          disabled={false}
          language="zh"
          mediaKind={mediaKind}
          nodeLabel="Standard generation node"
          onClose={vi.fn()}
          onPin={vi.fn()}
          runs={[
            {
              ...run('transfer'),
              purpose: 'result_transfer',
              transferSource: {
                sourceCreatedAt: '2026-10-04T08:00:00.000Z',
                sourceIdentity: { privateSourceId: 'source-identity-not-for-display' },
              },
            },
          ]}
          selectionArtifactId="transferred"
          selectionPolicy="auto_latest_success"
        />,
      )
      expect(markup).toContain('版本 1')
      expect(markup).toContain('来自对话')
      // CompactAudioPlayer binds its media src on mount, not during static SSR.
      if (mediaKind === 'audio') {
        expect(markup).toContain('<audio')
        expect(
          generationResultPreview(
            artifact({ id: 'transferred', mediaKind, runId: 'transfer', locator: { kind: 'controlled_local', url } }),
            mediaKind,
            '',
          ),
        ).toMatchObject({ kind: 'media', locator: { url } })
      } else expect(markup).toContain(url)
      expect(markup).toContain('data-selected="true"')
      expect(markup).not.toContain('source-identity-not-for-display')
      expect(markup).not.toContain('工程')
      expect(markup).not.toContain('已固定')
    },
  )

  it('renders a compact gallery of only successful provider outputs without Inspector controls or diagnostics', () => {
    const markup = renderToStaticMarkup(
      <CanvasGenerationVersionsDialog
        artifacts={[
          artifact({
            id: 'image-1',
            mediaKind: 'image',
            runId: 'run-1',
            locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${'a'.repeat(64)}` },
          }),
          artifact({
            id: 'adopted',
            mediaKind: 'image',
            runId: 'adoption',
            locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${'b'.repeat(64)}` },
          }),
        ]}
        disabled={false}
        language="zh"
        mediaKind="image"
        nodeLabel="\u56fe\u7247\u8282\u70b9"
        onClose={vi.fn()}
        onPin={vi.fn()}
        runs={[run('run-1'), { ...run('adoption'), purpose: 'asset_adoption' }]}
      />,
    )

    expect(markup).toContain('\u7248\u672c\u7ba1\u7406')
    expect(markup).toContain('canvas-generation-versions-grid')
    expect(markup).toContain('data-generation-version-card="image"')
    expect(markup).toContain(`hoodmagic-image://generation-content/${'a'.repeat(64)}`)
    expect(markup).not.toContain(`hoodmagic-image://generation-content/${'b'.repeat(64)}`)
    expect(markup).not.toContain('\u8fd0\u884c\u5f53\u524d\u8bbe\u7f6e')
    expect(markup).not.toContain('\u8282\u70b9\u914d\u7f6e')
    expect(markup).not.toContain('\u8bca\u65ad')
  })

  it.each([
    ['text', { kind: 'inline_text', text: '\u7d27\u51d1\u7684\u6587\u672c\u7248\u672c\u6458\u8981' }],
    ['image', { kind: 'controlled_local', url: 'hoodmagic-image://image-1' }],
    ['video', { kind: 'controlled_local', url: 'hoodmagic-video://video-1' }],
    ['audio', { kind: 'controlled_local', url: 'hoodmagic-audio://audio-1' }],
  ] as const)('makes successful %s artifacts selectable', (mediaKind, locator) => {
    const markup = renderToStaticMarkup(
      <CanvasGenerationVersionsDialog
        artifacts={[artifact({ id: `${mediaKind}-1`, mediaKind, runId: 'run-1', locator })]}
        disabled={false}
        language="en"
        mediaKind={mediaKind}
        nodeLabel="Node"
        onClose={vi.fn()}
        onPin={vi.fn()}
        runs={[run('run-1')]}
      />,
    )

    expect(markup).toContain('Adopt')
    expect(markup).toContain('generation-version-adoption')
    expect(markup).not.toContain('Set as current version')
    expect(markup).toContain(`data-generation-version-card="${mediaKind}"`)
  })
})
