import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { TextGenerationNodeViewDto } from '../../../../shared/video'
import { TextGenerationInspector } from './TextGenerationInspector'

const render = (status: string, execution?: Readonly<{ localActive: boolean; canCancel: boolean; canRecoverLocal: boolean; canQueryProvider: boolean }>, recoveryAvailable = false) =>
  renderToStaticMarkup(
    createElement(TextGenerationInspector, {
      language: 'zh',
      disabled: false,
      view: {
        runtimeV2Enabled: true,
        artifacts: [],
        runs: [
          {
            id: 'run-text',
            workflowId: 'workflow',
            nodeId: 'text',
            mediaKind: 'text',
            status,
            ...(execution ? { execution } : {}),
            ...(recoveryAvailable ? { error: { code: 'text_output_save_failed', message: 'Result saving failed', retryable: false, recoveryAvailable: true } } : {}),
            inputSnapshot: {},
            configurationSnapshot: { model: 'gpt-5.5' },
            acceptedAt: '2026-10-15T00:00:00.000Z',
            artifactIds: [],
          },
        ],
      } as unknown as TextGenerationNodeViewDto,
      onCancel: vi.fn(),
      onRetry: vi.fn(),
      onRecover: vi.fn(),
      onCopy: vi.fn(),
      onPin: vi.fn(),
      onResumeAuto: vi.fn(),
    }),
  )

describe('text history recovery actions', () => {
  it('shows historical uncertainty without pretending a local request is active', () => {
    const html = render('submission_unknown')
    expect(html).not.toContain('停止本地等待')
    expect(html).toContain('无法确认供应商已取消或未计费')
    expect(html).not.toContain('使用此历史版本保存的模型')
  })
  it('makes immutable retry identity clear on a failed historical run', () => {
    expect(render('failed')).toContain('使用此历史版本保存的模型、连接和素材重试')
  })
  it('offers only local recovery when a complete checkpoint survives a save failure', () => {
    const html = render('failed', { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false })
    expect(html).toContain('恢复结果保存')
    expect(html).not.toContain('使用此历史版本保存的模型')
    expect(html).not.toContain('停止本地等待')
  })
  it('does not turn a missing checkpoint into a paid historical retry', () => {
    const html = render('failed', { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false }, true)
    expect(html).not.toContain('恢复结果保存')
    expect(html).not.toContain('使用此历史版本保存的模型')
  })
})
