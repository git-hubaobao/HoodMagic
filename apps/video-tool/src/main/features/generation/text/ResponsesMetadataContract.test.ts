import { describe, expect, it } from 'vitest'
import { ResponsesSseDecoder } from './ResponsesSseDecoder'
import { resolveResponsesStreamContract, type ResponsesStreamLimits } from './ResponsesStreamContract'

const encode = (value: string) => new TextEncoder().encode(value)
const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n'
const write = (decoder: ResponsesSseDecoder, value: unknown) => decoder.write(encode(frame(value)))
const compatibleDecoder = (limits?: Partial<ResponsesStreamLimits>) => new ResponsesSseDecoder({
  contract: resolveResponsesStreamContract('openai.chat-completions', 'responses'),
  ...(limits ? { limits } : {}),
})
const text = '正常中文正文，保留完整内容。'
const delta = { type: 'response.output_text.delta', response_id: 'resp_fixture', item_id: 'message_fixture', delta: text }
const done = { type: 'response.output_text.done', response_id: 'resp_fixture', item_id: 'message_fixture', text }
const metadata = { type: 'response.metadata', response_id: 'resp_fixture', metadata: { content: 'private auxiliary payload' } }
const terminal = { type: 'response.completed', response: { id: 'resp_fixture', status: 'completed', output_text: text } }

describe('bound compatible Responses metadata contract', () => {
  it.each([0, 1, 2])('accepts metadata at text boundary %i without adopting its payload', position => {
    const decoder = compatibleDecoder()
    const frames: unknown[] = [delta, done]
    frames.splice(position, 0, metadata)
    frames.push(terminal)
    decoder.write(encode(frames.map(frame).join('')))
    expect(decoder.finish()).toMatchObject({ status: 'completed', output_text: text })
    expect(JSON.stringify(decoder.finish())).not.toContain('private')
  })

  it('accepts split UTF-8, multiline JSON and a normally sized auxiliary payload', () => {
    const decoder = compatibleDecoder()
    const source = [
      frame(delta),
      'event: response.metadata\r\ndata: {"type":"response.metadata",\r\n',
      'data: "response_id":"resp_fixture","metadata":{"content":"' + '非敏感夹具'.repeat(8_000) + '"}}\r\n\r\n',
      frame(done),
      frame(terminal),
    ].join('')
    const bytes = encode(source)
    for (let offset = 0; offset < bytes.length; offset += 257) decoder.write(bytes.subarray(offset, offset + 257))
    expect(decoder.finish()).toMatchObject({ output_text: text })
    expect(JSON.stringify(decoder.finish())).not.toContain('非敏感夹具')
  })

  it.each([
    [undefined, undefined],
    ['openai.chat-completions', 'chat-completions'],
    ['minimax.responses', 'responses'],
    ['volcengine.ark-chat-completions', 'responses'],
    ['bailian.responses', 'responses'],
    ['minimax.anthropic', 'responses'],
    ['google.gemini-text', 'responses'],
  ] as const)('does not open metadata on unverified connection contract %s/%s', (adapterId, protocol) => {
    const decoder = adapterId && protocol
      ? new ResponsesSseDecoder({ contract: resolveResponsesStreamContract(adapterId, protocol) })
      : new ResponsesSseDecoder()
    expect(() => write(decoder, metadata)).toThrowError(expect.objectContaining({ code: 'responses_stream_unknown_event' }))
    expect(decoder.getDiagnosticSnapshot()).toMatchObject({ eventType: 'response.metadata' })
  })

  it.each([
    { type: 'response.future_critical_event', content: 'private' },
    { type: 'private secret or credential', content: 'private' },
    { type: 'response.' + 'x'.repeat(300), content: 'private' },
  ])('rejects unknown critical events with only a closed diagnostic sentinel', value => {
    const decoder = compatibleDecoder()
    expect(() => write(decoder, value)).toThrowError(expect.objectContaining({ code: 'responses_stream_unknown_event' }))
    expect(decoder.getDiagnosticSnapshot()).toMatchObject({ eventType: 'unknown_event' })
    expect(JSON.stringify(decoder.getDiagnosticSnapshot())).not.toContain('private')
  })

  it.each([
    { ...metadata, response_id: 'changed_response' },
    { ...metadata, response: { id: 'changed_response' } },
    { ...metadata, sequence_number: 0 },
  ])('continues validating response identity and sequence on metadata', value => {
    const decoder = compatibleDecoder()
    write(decoder, { ...delta, sequence_number: 1 })
    expect(() => write(decoder, value)).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
  })

  it('does not treat metadata as completion or as transport activity', () => {
    const decoder = compatibleDecoder()
    write(decoder, metadata)
    expect(decoder.getProgressSnapshot()).toMatchObject({ eventCount: 1, sawText: false, terminal: false })
    expect(decoder.getActivityEventCount()).toBe(0)
    write(decoder, delta)
    write(decoder, metadata)
    expect(decoder.getActivityEventCount()).toBe(1)
    expect(() => decoder.finish()).toThrowError(expect.objectContaining({ code: 'responses_stream_incomplete' }))
  })

  it.each([
    { type: 'response.output_item.added', output_index: 0, item: { id: 'changed_item' } },
    { type: 'response.output_item.done', output_index: 0, item: { id: 'changed_item' } },
    { type: 'response.content_part.added', output_index: 0, item_id: 'changed_item' },
    { type: 'response.content_part.done', output_index: 0, item_id: 'changed_item' },
    { type: 'response.output_text.delta', output_index: 0, item_id: 'changed_item', delta: 'late' },
    { type: 'response.output_text.delta', output_index: 1, item_id: 'message_fixture', delta: 'late' },
    { type: 'response.completed', response: { status: 'completed', output: [
      { id: 'changed_item', type: 'message', content: [{ type: 'output_text', text }] },
    ] } },
  ])('rejects cross-event item identity changes after an output item was announced', value => {
    const decoder = compatibleDecoder()
    write(decoder, { type: 'response.output_item.added', output_index: 0, item: { id: 'message_fixture', type: 'message' } })
    write(decoder, delta)
    write(decoder, metadata)
    expect(() => write(decoder, value)).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
    expect(() => decoder.finish()).toThrow()
  })

  it('checks an announced item against both frame item_id and item.id before text arrives', () => {
    const decoder = compatibleDecoder()
    expect(() => write(decoder, {
      type: 'response.output_item.added', output_index: 0, item_id: 'message_fixture', item: { id: 'changed_item' },
    })).toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
  })

  it('preserves separate reasoning and message identities across output events and the full terminal', () => {
    const decoder = compatibleDecoder()
    write(decoder, { type: 'response.output_item.added', output_index: 0, item: { id: 'reasoning_fixture', type: 'reasoning' } })
    write(decoder, { type: 'response.output_item.added', output_index: 1, item: { id: 'message_fixture', type: 'message' } })
    write(decoder, { type: 'response.content_part.added', output_index: 1, item_id: 'message_fixture' })
    write(decoder, { ...delta, output_index: 1 })
    write(decoder, metadata)
    write(decoder, { ...done, output_index: 1 })
    write(decoder, { type: 'response.output_item.done', output_index: 1, item: { id: 'message_fixture' } })
    write(decoder, { type: 'response.completed', response: { id: 'resp_fixture', status: 'completed', output: [
      { id: 'reasoning_fixture', type: 'reasoning', summary: [] },
      { id: 'message_fixture', type: 'message', content: [{ type: 'output_text', text }] },
    ] } })
    expect(decoder.finish()).toMatchObject({ output_text: text })
  })

  it.each([
    { type: 'response.output_text.done', text: 'contradiction' },
    { type: 'response.completed', response: { id: 'resp_fixture', status: 'completed', output_text: 'contradiction' } },
  ])('retains visible-content consistency after metadata', value => {
    const decoder = compatibleDecoder()
    write(decoder, delta)
    write(decoder, metadata)
    expect(() => write(decoder, value)).toThrowError(expect.objectContaining({ code: 'responses_stream_content_mismatch' }))
  })

  it('rejects malformed metadata JSON and mismatched SSE event labels', () => {
    const decoder = compatibleDecoder()
    expect(() => decoder.write(encode('event: response.metadata\ndata: {bad-json}\n\n')))
      .toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
    const mismatch = compatibleDecoder()
    expect(() => mismatch.write(encode('event: response.completed\n' + frame(metadata))))
      .toThrowError(expect.objectContaining({ code: 'responses_stream_invalid_frame' }))
  })

  it.each(['single', 'fragmented'] as const)('bounds a %s oversized auxiliary frame before publication', mode => {
    const decoder = compatibleDecoder({ maxFrameBytes: 256 })
    const bytes = encode(frame({ ...metadata, metadata: { content: 'private'.repeat(100) } }))
    expect(() => {
      if (mode === 'single') decoder.write(bytes)
      else for (let offset = 0; offset < bytes.length; offset += 13) decoder.write(bytes.subarray(offset, offset + 13))
    }).toThrowError(expect.objectContaining({ code: 'responses_stream_limit_exceeded' }))
    expect(() => decoder.finish()).toThrow()
  })

  it('bounds all received bytes even when individually small metadata frames are discarded', () => {
    const decoder = compatibleDecoder({ maxTotalBytes: encode(frame(metadata)).length * 2 })
    write(decoder, metadata)
    write(decoder, metadata)
    expect(() => write(decoder, metadata)).toThrowError(expect.objectContaining({ code: 'responses_stream_limit_exceeded' }))
  })

  it('bounds parsed event count independently of byte limits', () => {
    const decoder = compatibleDecoder({ maxEvents: 2 })
    write(decoder, metadata)
    write(decoder, metadata)
    expect(() => write(decoder, metadata)).toThrowError(expect.objectContaining({ code: 'responses_stream_limit_exceeded' }))
    expect(decoder.getProgressSnapshot().eventCount).toBe(2)
  })

  it.each([0, -1, NaN, Infinity, 1.1])('rejects invalid boundary configuration %s', maxEvents => {
    expect(() => compatibleDecoder({ maxEvents })).toThrow('positive integers')
  })
})
