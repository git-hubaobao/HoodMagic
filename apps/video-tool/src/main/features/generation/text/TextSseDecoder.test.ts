import { describe, expect, it } from 'vitest'
import { TextSseDecoder } from './TextSseDecoder'

const content = 'data: {"choices":[{"index":0,"delta":{"content":"result"}}]}\n\n'
const write = (decoder: TextSseDecoder, value: string) => decoder.write(new TextEncoder().encode(value))

describe('text SSE completion integrity', () => {
  it('supports multiline data, split CRLF, and a final usage tail after the finish reason', () => {
    const decoder = new TextSseDecoder()
    const source = 'data: {"choices":[{"delta":{\r\ndata: "content":"你好"}}]}\r\n\r\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n' +
      'data: {"choices":[],"usage":{"total_tokens":3}}\r\n\r\ndata: [DONE]\r\n\r\n'
    for (const byte of new TextEncoder().encode(source)) decoder.write(Uint8Array.of(byte))
    expect(decoder.isComplete()).toBe(true)
    expect(decoder.finish()).toMatchObject({ choices: [{ message: { content: '你好' } }], usage: { total_tokens: 3 } })
  })

  it('does not treat a stop finish reason without DONE as complete or consume later text', () => {
    const decoder = new TextSseDecoder()
    write(decoder, content + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')
    expect(decoder.isComplete()).toBe(false)
    expect(decoder.getProgressSnapshot().terminal).toBe(false)
    expect(() => write(decoder, content)).toThrow('text_stream_trailing_data')
  })

  it('rejects truncated completion instead of publishing partial text', () => {
    const decoder = new TextSseDecoder()
    write(decoder, content)
    expect(() => decoder.finish()).toThrow('text_stream_incomplete')
  })

  it('rejects a provider error after output without publishing that output', () => {
    const decoder = new TextSseDecoder()
    write(decoder, content)
    expect(() => write(decoder, 'data: {"error":{"message":"private provider detail"}}\n\n')).toThrow('text_stream_provider_error')
  })

  it('requires user-visible content rather than reasoning or tool payloads', () => {
    const decoder = new TextSseDecoder()
    write(decoder, 'data: {"choices":[{"delta":{"reasoning_content":"private","tool_calls":[]}}]}\n\ndata: [DONE]\n')
    expect(() => decoder.finish()).toThrow('text_stream_incomplete')
  })

  it('accepts CRLF and a final DONE without a trailing newline', () => {
    const decoder = new TextSseDecoder()
    write(decoder, content.replace(/\n/g, '\r\n') + 'data: [DONE]')
    expect(decoder.finish()).toMatchObject({ choices: [{ message: { content: 'result' } }] })
  })

  it('rejects content after the terminal event', () => {
    const decoder = new TextSseDecoder()
    write(decoder, content + 'data: [DONE]\n\n')
    expect(() => write(decoder, content)).toThrow('text_stream_trailing_data')
  })
})


it.each(['images', 'audio'])('rejects streamed %s output before materialization', (key) => {
  const decoder = new TextSseDecoder()
  expect(() => write(decoder, `data: ${JSON.stringify({ choices: [{ delta: { content: 'Generated', [key]: {} } }] })}\n\n`)).toThrow('text_output_media_mismatch')
})
