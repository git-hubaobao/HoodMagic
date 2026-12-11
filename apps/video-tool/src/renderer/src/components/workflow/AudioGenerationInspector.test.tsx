import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { AudioGenerationInspector } from './AudioGenerationInspector'

describe('AudioGenerationInspector', () => {
  it('localizes failed audio and never offers a duplicate request for unknown acceptance', () => {
    const render = (status: 'failed' | 'submission_unknown') =>
      renderToStaticMarkup(
        <AudioGenerationInspector
          disabled={false}
          isPending={() => false}
          language="zh"
          onCancel={vi.fn()}
          onCreateResult={vi.fn()}
          onDownload={vi.fn()}
          onPin={vi.fn()}
          onResumeAuto={vi.fn()}
          onRetry={vi.fn()}
          onReveal={vi.fn()}
          view={{
            runtimeV2Enabled: true,
            artifacts: [],
            runs: [
              {
                id: 'audio-run',
                mediaKind: 'audio',
                status,
                acceptedAt: '2026-09-21T00:00:00.000Z',
                configurationSnapshot: {},
                error:
                  status === 'failed'
                    ? { code: 'audio_provider_auth_invalid', message: 'Bearer private key', retryable: false }
                    : undefined,
              } as never,
            ],
          }}
        />,
      )
    const failed = render('failed')
    expect(failed).toContain('音频服务认证失败')
    expect(failed).not.toContain('Bearer private')
    const unknown = render('submission_unknown')
    expect(unknown).toContain('供应商可能已受理')
    expect(unknown).not.toContain('>重试<')
    expect(unknown).not.toContain('submission_unknown')
  })
  it.each(['zh', 'en'] as const)('shows a distinct result recovery action and safe diagnostics in %s', language => {
    const markup = renderToStaticMarkup(<AudioGenerationInspector language={language} disabled={false}
      onCancel={vi.fn()} onRetry={vi.fn()} onRecover={vi.fn()} onPin={vi.fn()} onResumeAuto={vi.fn()}
      onCreateResult={vi.fn()} onDownload={vi.fn()} onReveal={vi.fn()} isPending={() => false}
      view={{ runtimeV2Enabled: true, artifacts: [], runs: [{ id: 'recover', mediaKind: 'audio', status: 'failed',
        acceptedAt: '2026-09-23T00:00:00.000Z', configurationSnapshot: {},
        error: { code: 'audio_result_download_failed', message: 'signed-url-private', retryable: false,
          recoveryAvailable: true, audioDiagnostic: { diagnosticId: 'diag-1', stage: 'download', providerBusinessCode: 403, containerCode: 'audio.wav_size_invalid' } },
      } as never] }} />)
    expect(markup).toContain(language === 'zh' ? '重新下载' : 'Download again')
    expect(markup).toContain(language === 'zh' ? '重新生成' : 'Generate again')
    expect(markup).toContain('diag-1')
    expect(markup).toContain('audio.wav_size_invalid')
    expect(markup).toContain(language === 'zh' ? '音频文件错误码' : 'Audio file code')
    expect(markup).toContain('403')
    expect(markup).not.toContain('signed-url-private')
  })
  it('shows selected Run input/configuration drift as stale', () => {
    const markup = renderToStaticMarkup(
      <AudioGenerationInspector
        disabled={false}
        isPending={() => false}
        language="en"
        onCancel={vi.fn()}
        onCreateResult={vi.fn()}
        onDownload={vi.fn()}
        onPin={vi.fn()}
        onResumeAuto={vi.fn()}
        onRetry={vi.fn()}
        onReveal={vi.fn()}
        view={{
          runtimeV2Enabled: true,
          runs: [],
          artifacts: [],
          stale: true,
        }}
      />,
    )

    expect(markup).toContain('Modified since last run')
  })
})
