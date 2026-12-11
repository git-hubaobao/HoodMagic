import { describe, expect, it } from 'vitest'

import { GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES, GENERATION_TEXT_DIAGNOSTIC_PROTOCOLS, sanitizeGenerationTextDiagnostic } from './run'

describe('closed text diagnostic projection', () => {
  it.each(['http_response', 'stream_parse', 'stream_terminal'] as const)('preserves the distinct %s stage', stage => {
    expect(sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage, eventType: 'response.metadata', raw: 'private' }))
      .toEqual({ protocol: 'responses', stage, eventType: 'response.metadata' })
  })

  it.each(GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES)('preserves reviewed event %s', eventType => {
    expect(sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage: 'stream_parse', eventType })?.eventType).toBe(eventType)
  })

  it.each(['response.private_prompt', 'Bearer private key', { toString() { throw Error('must not coerce') } }])('drops unreviewed event fields', eventType => {
    expect(sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage: 'stream_parse', eventType }))
      .toEqual({ protocol: 'responses', stage: 'stream_parse' })
  })
  it.each(GENERATION_TEXT_DIAGNOSTIC_PROTOCOLS)('preserves safe %s facts and drops provider data', protocol => {
    const projected = sanitizeGenerationTextDiagnostic({
      protocol, stage: 'first_event', terminal: false, sawResponse: true, sawText: false,
      httpStatus: 503, receivedBytes: 128, elapsedMs: 100, diagnosticId: 'safe-diagnostic', providerRequestId: 'safe-request',
      prompt: 'private prompt', url: 'https://private.invalid', headers: { authorization: 'private key' },
      rawBody: 'private response', cause: new Error('private cause'),
    })
    expect(projected).toEqual({ protocol, stage: 'first_event', terminal: false, sawResponse: true, sawText: false,
      httpStatus: 503, receivedBytes: 128, elapsedMs: 100, diagnosticId: 'safe-diagnostic', providerRequestId: 'safe-request' })
    expect(JSON.stringify(projected)).not.toContain('private')
    expect(Object.isFrozen(projected)).toBe(true)
  })

  it.each(['anthropic_private', 'gemini_private', 'dashscope_private', 'native_unknown'])('rejects unreviewed protocol %s', protocol => {
    expect(sanitizeGenerationTextDiagnostic({ protocol, stage: 'protocol' })).toBeUndefined()
  })

  it('rejects object protocol or phase values without coercing provider-owned fields', () => {
    const providerValue = { toString: () => { throw new Error('Provider objects must not be evaluated.') } }
    expect(sanitizeGenerationTextDiagnostic({ protocol: providerValue, stage: 'protocol' })).toBeUndefined()
    expect(sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage: providerValue })).toBeUndefined()
    expect(sanitizeGenerationTextDiagnostic({ protocol: new String('responses'), stage: 'protocol' })).toBeUndefined()
    expect(sanitizeGenerationTextDiagnostic({ protocol: 'responses', stage: new String('protocol') })).toBeUndefined()
  })

  it('drops invalid optional values without widening the native protocol or terminal enums', () => {
    expect(sanitizeGenerationTextDiagnostic({
      protocol: 'anthropic_messages', stage: 'protocol', terminal: 'true', terminalKind: 'private-terminal',
      receivedBytes: -1, elapsedMs: Infinity, httpStatus: 999, sawResponse: 1, sawText: 'yes',
      diagnosticId: 'https://private.invalid', providerRequestId: 'Bearer private key',
    })).toEqual({ protocol: 'anthropic_messages', stage: 'protocol' })
  })
})

it('retains bounded event structure and timing only, dropping payloads and unsafe event names', () => {
  const input = {protocol:'responses',stage:'stream_parse',observedEventType:'response.unreviewed_extension',eventShape:{type:'string',delta:'string',private:'object'},timings:{firstTextMs:31,totalMs:40,secret:4},payload:'private'}
  expect(sanitizeGenerationTextDiagnostic(input)).toEqual({protocol:'responses',stage:'stream_parse',observedEventType:'response.unreviewed_extension',eventShape:{type:'string',delta:'string'},timings:{firstTextMs:31,totalMs:40}})
  expect(sanitizeGenerationTextDiagnostic({...input,observedEventType:'response.Bearer private'})?.observedEventType).toBeUndefined()
})
