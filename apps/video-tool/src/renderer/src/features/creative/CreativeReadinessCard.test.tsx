import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CreativeAssistantError, CreativeReadiness } from '../../../../shared/creative/contracts'
import { CreativeReadinessCard } from './CreativeComposer'

const ready: CreativeReadiness = {
  runtime: { state: 'ready', version: 'fixture' },
  effectiveModel: { modelConfigId: 'actual-model', label: 'Configured model', source: 'session' },
  model: { state: 'ready' }, models: [], canSubmit: true, blockers: [], run: { state: 'idle' }, queue: [],
}
const sessionBlocker: CreativeAssistantError = {
  code: 'reconciliation_required', scope: 'session', retryable: false,
  messageZh: '先核对本会话的结果', messageEn: 'Reconcile this chat first', action: 'review_operation',
}
const runtimeBlocker: CreativeAssistantError = {
  code: 'runtime_corrupt', scope: 'runtime', retryable: false,
  messageZh: '助手环境文件需要修复', messageEn: 'Repair the assistant environment', action: 'install_runtime',
}
const modelBlocker: CreativeAssistantError = {
  code: 'model_untested', scope: 'model', retryable: false,
  messageZh: '请测试当前模型的工具能力', messageEn: 'Test this model’s tools', action: 'test_model',
}
const render = (readiness: CreativeReadiness | undefined, language: 'zh' | 'en') => renderToStaticMarkup(
  <CreativeReadinessCard readiness={readiness} language={language} busy={false} onAction={vi.fn(async () => ({}))} onOpenSettings={vi.fn()} />,
)

describe('assistant preparation card represents setup independently from chat execution', () => {
  it.each(['zh', 'en'] as const)('keeps prepared chat execution states free of setup prompts in %s', language => {
    for (const state of ['idle', 'running', 'paused', 'waiting_user', 'waiting_tool', 'waiting_media', 'interrupted', 'reconciliation_required'] as const) {
      const canSubmit = state === 'idle' || state === 'running'
      expect(render({ ...ready, canSubmit, run: { state }, blockers: canSubmit ? [] : [sessionBlocker] }, language)).toBe('')
    }
  })

  it.each(['zh', 'en'] as const)('shows real preparation and only its scoped reasons in %s', language => {
    const html = render({ ...ready, runtime: { state: 'corrupt', version: 'fixture' }, canSubmit: false, blockers: [runtimeBlocker, sessionBlocker], run: { state: 'reconciliation_required' } }, language)
    expect(html).toContain(language === 'zh' ? '修复助手环境' : 'Repair assistant environment')
    expect(html).toContain(language === 'zh' ? runtimeBlocker.messageZh : runtimeBlocker.messageEn)
    expect(html).not.toContain(sessionBlocker.messageZh)
    expect(html).not.toContain(sessionBlocker.messageEn)
  })

  it.each(['zh', 'en'] as const)('does not interpret an unknown readiness read as missing configuration in %s', language => {
    expect(render(undefined, language)).toBe('')
  })

  it.each(['zh', 'en'] as const)('shows first preparation when Main actually reports the runtime missing in %s', language => {
    const html = render({ ...ready, runtime: { ...ready.runtime, state: 'missing' }, canSubmit: false }, language)
    expect(html).toContain(language === 'zh' ? '需要安装助手环境' : 'Install the assistant environment')
    expect(html).toContain(language === 'zh' ? '安装助手环境' : 'Install assistant environment')
    expect(html).toContain('Configured model')
  })

  it.each(['zh', 'en'] as const)('keeps model configuration guidance when Main actually reports no model in %s', language => {
    const html = render({ runtime: ready.runtime, model: { state: 'missing' }, models: ready.models, canSubmit: false, blockers: ready.blockers, run: ready.run, queue: ready.queue }, language)
    expect(html).toContain(language === 'zh' ? '选择默认文本模型' : 'Choose a default text model')
    expect(html).toContain(language === 'zh' ? '前往设置' : 'Open settings')
    expect(html).not.toContain('Configured model')
  })

  it.each(['untested', 'retest_required'] as const)('does not interrupt an available chat for %s', state => {
    expect(render({ ...ready, model: { state }, canSubmit: true }, 'zh')).toBe('')
  })

  it('still exposes the actual model test when the environment is ready and the chat is paused', () => {
    const html = render({ ...ready, model: { state: 'untested' }, canSubmit: false, blockers: [modelBlocker, sessionBlocker], run: { state: 'paused' } }, 'en')
    expect(html).toContain('Configured model')
    expect(html).toContain('Test this model’s tools')
    expect(html).not.toContain(sessionBlocker.messageEn)
  })
})
