import { describe, expect, it } from 'vitest'
import type { CreativeAssistantError, CreativeReadiness } from '../../../../shared/creative/contracts'
import { creativeBridgeError } from '../../../../shared/creative/errorBridge'
import { creativeReadinessOwnsRuntimeError, creativeSetupErrors, creativeRuntimePhaseLabel, creativeRuntimeCanUpdate, creativeTurnExecutionPresentation, creativeReplyDeliveryFeedback } from './creativeRuntimePresentation'

const failure: CreativeAssistantError = { code: 'runtime_network_failed', scope: 'runtime', retryable: true, messageZh: '下载连接失败，请重试。', messageEn: 'Download failed. Retry installation.', action: 'install_runtime' }
const readiness: CreativeReadiness = { runtime: { state: 'failed', version: '1.19.5', error: failure }, model: { state: 'ready' }, models: [], blockers: [failure], canSubmit: false, run: { state: 'idle' }, queue: [] }

describe('runtime feedback belongs to the setup surface only when it is the same safe failure', () => {
  it('renders the runtime failure once even when Main also returns it as a blocker', () => {
    expect(creativeSetupErrors(readiness)).toEqual([failure])
    expect(creativeReadinessOwnsRuntimeError(new Error(creativeBridgeError(failure).message), readiness)).toBe(true)
  })

  it('keeps unrelated, changed and unstructured errors visible at their original location', () => {
    expect(creativeReadinessOwnsRuntimeError(creativeBridgeError({ ...failure, scope: 'input' }), readiness)).toBe(false)
    expect(creativeReadinessOwnsRuntimeError(creativeBridgeError({ ...failure, messageEn: 'Another failure' }), readiness)).toBe(false)
    expect(creativeReadinessOwnsRuntimeError(new Error(failure.messageEn), readiness)).toBe(false)
    expect(creativeReadinessOwnsRuntimeError(creativeBridgeError(failure), undefined)).toBe(false)
    expect(creativeReadinessOwnsRuntimeError(creativeBridgeError(failure), { ...readiness, runtime: { state: 'ready', version: '1.19.5' }, blockers: [] })).toBe(false)
  })

  it('localizes known lifecycle phases without exposing an unknown Main code', () => {
    expect(creativeRuntimePhaseLabel('complete', 'zh')).toBe('完成')
    expect(creativeRuntimePhaseLabel('extracting', 'en')).toBe('Preparing files')
    expect(creativeRuntimePhaseLabel('private_runtime_internal_payload', 'en')).toBeUndefined()
  })

  it('offers an update only for a ready, reported installed version that differs from the supported pin', () => {
    const runtime = { ...readiness.runtime, installedVersion: '1.19.4', compatibleVersion: '1.19.5', updateAvailable: true }
    for (const state of ['missing', 'corrupt', 'installing', 'failed'] as const) expect(creativeRuntimeCanUpdate({ ...runtime, state })).toBe(false)
    expect(creativeRuntimeCanUpdate({ ...runtime, state: 'ready' })).toBe(true)
    expect(creativeRuntimeCanUpdate({ ...runtime, state: 'ready', installedVersion: '1.19.5' })).toBe(false)
    expect(creativeRuntimeCanUpdate({ state: 'ready', version: '1.19.5', updateAvailable: true })).toBe(false)
  })
})

it('describes an ended activity without suggesting that the reply delivered a result', () => {
  const status = { projectId: 'P', sessionId: 'A', turnId: 'avatar', sequence: 1, type: 'status', state: 'completed' } as const
  const input = { tools: [], status, sessionId: 'A', turnId: 'avatar' }
  expect(creativeTurnExecutionPresentation({ ...input, language: 'en' })).toMatchObject({ state: 'completed', label: 'Ended' })
  expect(creativeTurnExecutionPresentation({ ...input, language: 'zh' })).toMatchObject({ state: 'completed', label: '已结束' })
})

it('uses only current delivery evidence, not an ended activity or an earlier corrected rejection', () => {
  const base = { projectId: 'P', sessionId: 'A', turnId: 'avatar', type: 'tool_summary' } as const
  const failure = { ...base, sequence: 1, tool: 'chat_image_generate', state: 'failed_before_submit', messageEn: 'Correct the size.' } as const
  const running = { ...base, sequence: 2, tool: 'chat_image_generate', state: 'waiting_media' } as const
  const success = { ...base, sequence: 3, tool: 'chat_image_generate', state: 'completed' } as const
  const partial = { ...base, sequence: 4, tool: 'native_delivery_check', state: 'waiting_user', messageEn: 'Only part of the requested work is available.' } as const
  const checked = { ...base, sequence: 5, tool: 'native_delivery_check', state: 'completed' } as const
  expect(creativeReplyDeliveryFeedback([failure], false, 'en')).toMatchObject({ label: 'Correct the size.', compactTasks: true })
  expect(creativeReplyDeliveryFeedback([running, failure], false, 'en')).toMatchObject({ label: 'Generating image; no original available yet.' })
  expect(creativeReplyDeliveryFeedback([running, failure, success], false, 'en')).toMatchObject({ label: undefined, compactTasks: true })
  expect(creativeReplyDeliveryFeedback([{ ...running, state: 'waiting_user' }], false, 'en')).toMatchObject({ label: undefined, compactTasks: true })
  expect(creativeReplyDeliveryFeedback([partial], true, 'en')).toMatchObject({ label: partial.messageEn })
  expect(creativeReplyDeliveryFeedback([partial, checked], true, 'en')).toBeUndefined()
  expect(creativeReplyDeliveryFeedback([], true, 'en')).toBeUndefined()
})

it('surfaces late verified subtask updates without counting retries or overriding a blocked root', () => {
  const a = { projectId: 'P', sessionId: 'A', turnId: 'T', type: 'tool_summary', tool: 'harness_delegate', partId: 'a', sequence: 1, state: 'running' } as const
  const first = { ...a, sequence: 2, final: true, state: 'completed', messageZh: '子任务已通过交付检查。' } as const
  const second = { ...first, sequence: 3, partId: 'b' }
  expect(creativeReplyDeliveryFeedback([a, second], false, 'zh')).toBeUndefined()
  expect(creativeReplyDeliveryFeedback([first, a], false, 'zh')?.label).toBe(first.messageZh)
  expect(creativeReplyDeliveryFeedback([first, second, a], false, 'zh')?.label).toBe('已有 2 个子任务通过交付检查。')
  expect(creativeReplyDeliveryFeedback([first, { ...second, state: 'reconciliation_required' }], false, 'en')?.severity).toBe('warning')
  expect(creativeReplyDeliveryFeedback([first, { ...second, state: 'failed', messageEn: 'Failed' }], false, 'en')?.severity).toBe('error')
  expect(creativeReplyDeliveryFeedback([first, second, { ...a, tool: 'native_delivery_check', state: 'waiting_user', messageEn: 'Check content' }], false, 'en')?.label).toBe('Check content')
})
