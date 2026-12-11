import { describe, expect, it } from 'vitest'

import { ResponsesSseDecoder } from './ResponsesSseDecoder'

const write = (decoder: ResponsesSseDecoder, value: string) => decoder.write(new TextEncoder().encode(value))

describe('Responses SSE completion integrity', () => {
  it('accepts Ark documented auxiliary events only on the Ark contract', () => {
    const event = 'data: {"type":"response.reasoning_raw_text.delta","delta":"private"}\n\n'
    const ark = new ResponsesSseDecoder('volcengine.ark-chat-completions')
    write(ark, event)
    expect(ark.getProgressSnapshot()).toMatchObject({ eventCount: 1, sawText: false, terminal: false })
    expect(() => write(new ResponsesSseDecoder(), event)).toThrowError(expect.objectContaining({ code: 'responses_stream_unknown_event' }))
  })

  it.each([
    [{ type: 'response.created', response: { id: 'resp_a' } }, { type: 'response.completed', response: { id: 'resp_b', status: 'completed', output_text: 'bad' } }],
    [{ type: 'response.output_text.delta', item_id: 'item_a', delta: 'a' }, { type: 'response.output_text.delta', item_id: 'item_b', delta: 'b' }],
    [{ type: 'response.created', sequence_number: 1 }, { type: 'response.in_progress', sequence_number: 1 }],
  ])('rejects changed identities or duplicate sequence numbers before materialization', (first, next) => {
    const decoder = new ResponsesSseDecoder()
    write(decoder, `data: ${JSON.stringify(first)}\n\n`)
    expect(() => write(decoder, `data: ${JSON.stringify(next)}\n\n`)).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
  })

  it('parses multiline SSE data, comments and CRLF split between chunks', () => {
    const decoder = new ResponsesSseDecoder()
    const source = [
      ': heartbeat',
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta",',
      'data: "delta":"multiline"}',
      '',
      'data: {"type":"response.completed","response":{"status":"completed"}}',
      '',
      'data: [DONE]',
      '',
      '',
    ].join('\r\n')
    for (const byte of new TextEncoder().encode(source)) decoder.write(Uint8Array.of(byte))
    expect(decoder.finish()).toMatchObject({ output_text: 'multiline' })
  })

  it('accumulates and confirms each text part using its output and content indices', () => {
    const decoder = new ResponsesSseDecoder()
    const frames = [
      { type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: 'world' },
      { type: 'response.output_text.delta', output_index: 0, content_index: 1, delta: ' ' },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Hello' },
      { type: 'response.output_text.done', output_index: 0, content_index: 0, text: 'Hello' },
      { type: 'response.output_text.done', output_index: 0, content_index: 1, text: ' ' },
      { type: 'response.output_text.done', output_index: 1, content_index: 0, text: 'world' },
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'message', status: 'completed', content: [{ type: 'output_text', text: 'Hello ' }] },
            { type: 'message', status: 'completed', content: [{ type: 'output_text', text: 'world' }] },
          ],
        },
      },
    ]
    write(decoder, frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''))
    expect(decoder.finish()).toMatchObject({ output_text: 'Hello world' })
  })

  it('accepts split UTF-8 deltas with a completed terminal response', () => {
    const decoder = new ResponsesSseDecoder()
    const frames = [
      `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: '你' })}\n\n`,
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: '好' })}\n\n`,
      `data: ${JSON.stringify({
        type: 'response.completed',
        response: {
          model: 'responses-model',
          status: 'completed',
          usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
        },
      })}\n\n`,
    ].join('')
    const bytes = new TextEncoder().encode(frames)
    for (let index = 0; index < bytes.length; index += 2) decoder.write(bytes.slice(index, index + 2))

    expect(decoder.finish()).toMatchObject({
      model: 'responses-model',
      status: 'completed',
      output_text: '你好',
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
    })
    expect(decoder.getUsageSnapshot()).toEqual({
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
      completeness: 'complete',
    })
  })

  it('rejects provider failure, unknown events, and data after the terminal event', () => {
    const failed = new ResponsesSseDecoder()
    expect(() =>
      write(failed, `data: ${JSON.stringify({ type: 'response.failed', response: { status: 'failed' } })}\n\n`),
    ).toThrowError(expect.objectContaining({ code: 'responses_stream_provider_error' }))

    const unknown = new ResponsesSseDecoder()
    expect(() => write(unknown, 'data: {"type":"response.future_event"}\n\n')).toThrowError(
      expect.objectContaining({ code: 'responses_stream_unknown_event' }),
    )

    const trailing = new ResponsesSseDecoder()
    write(
      trailing,
      `data: ${JSON.stringify({
        type: 'response.completed',
        response: { model: 'responses-model', status: 'completed' },
      })}\n\n`,
    )
    expect(() => write(trailing, 'data: {"type":"response.output_text.delta","delta":"late"}\n\n')).toThrowError(
      expect.objectContaining({ code: 'responses_stream_trailing_data' }),
    )
  })

  it('does not publish partial content or an incomplete terminal result', () => {
    const truncated = new ResponsesSseDecoder()
    write(truncated, 'data: {"type":"response.output_text.delta","delta":"partial"}\n\n')
    expect(() => truncated.finish()).toThrowError(expect.objectContaining({ code: 'responses_stream_incomplete' }))

    const incomplete = new ResponsesSseDecoder()
    expect(() =>
      write(
        incomplete,
        `data: ${JSON.stringify({
          type: 'response.incomplete',
          response: { status: 'incomplete', usage: { input_tokens: 2 } },
        })}\n\n`,
      ),
    ).toThrowError(expect.objectContaining({ code: 'responses_incomplete' }))
    expect(incomplete.getUsageSnapshot()).toEqual({
      usage: { input_tokens: 2 },
      completeness: 'partial',
    })
  })

  it.each([
    [
      { type: 'response.completed', response: { status: 'completed', output_text: 'different' } },
      'responses_stream_content_mismatch',
    ],
    [
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }, { type: 'audio' }] }],
        },
      },
      'responses_output_unsupported',
    ],
    [
      { type: 'response.failed', response: { status: 'failed', error: { message: 'private' } } },
      'responses_stream_provider_error',
    ],
    [{ type: 'error', message: 'private' }, 'responses_stream_provider_error'],
  ])('rejects a terminal or error event after partial text without publishing it', (frame, code) => {
    const decoder = new ResponsesSseDecoder()
    write(decoder, 'data: {"type":"response.output_text.delta","delta":"partial"}\n\n')
    expect(() => write(decoder, `data: ${JSON.stringify(frame)}\n\n`)).toThrowError(expect.objectContaining({ code }))
    expect(decoder.getUsageSnapshot().completeness).toBe('partial')
    expect(() => decoder.finish()).toThrow()
  })

  it('rejects premature DONE, mismatched event names, invalid indices and invalid UTF-8', () => {
    expect(() => write(new ResponsesSseDecoder(), 'data: [DONE]\n\n')).toThrowError(
      expect.objectContaining({ code: 'responses_stream_incomplete' }),
    )
    expect(() =>
      write(
        new ResponsesSseDecoder(),
        'event: response.completed\ndata: {"type":"response.output_text.delta","delta":"a"}\n\n',
      ),
    ).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
    expect(() =>
      write(new ResponsesSseDecoder(), 'data: {"type":"response.output_text.delta","output_index":-1,"delta":"a"}\n\n'),
    ).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
    expect(() => new ResponsesSseDecoder().write(Uint8Array.of(0xff))).toThrow()
  })
})

it('records bounded unknown event type and structure without retaining payload values', () => {
  const decoder = new ResponsesSseDecoder()
  expect(() => write(decoder, 'data: '+JSON.stringify({type:'response.unreviewed_extension',delta:'private prompt',response:{key:'private'},arbitrarySecret:'private'})+'\n\n')).toThrow()
  expect(decoder.getDiagnosticSnapshot()).toEqual({eventType:'unknown_event',observedEventType:'response.unreviewed_extension',eventShape:{type:'string',response:'object',delta:'string'}})
  expect(JSON.stringify(decoder.getDiagnosticSnapshot())).not.toContain('private')
  expect(decoder.isComplete()).toBe(false)
})
