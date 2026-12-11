import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { appendArkNativeMedia, assertNativeTextMedia, nativeTextMediaContract, type NativeTextMediaPart } from './nativeTextMediaContract'
const bytes = new Uint8Array([1, 2, 3])
const hash = createHash('sha256').update(bytes).digest('hex')
const video: NativeTextMediaPart = { kind: 'video', mimeType: 'video/mp4', bytes, contentHash: hash }
const audio: NativeTextMediaPart = { ...video, kind: 'audio', mimeType: 'audio/mpeg' }
describe('exact native text media contracts', () => {
  it('does not grant unknown models or copied official capabilities to relays', () => {
    expect(nativeTextMediaContract('openai.chat-completions', 'doubao-seed-2-1-lite-260915')).toMatchObject({ audio: false, video: false })
    expect(nativeTextMediaContract('volcengine.ark-chat-completions', 'doubao-seed-future')).toMatchObject({ audio: false, video: false })
    expect(() => assertNativeTextMedia('moyu.gemini-text', 'gemini-2.5-flash', [audio])).toThrow()
    expect(() => assertNativeTextMedia('volcengine.ark-chat-completions', 'doubao-seed-2-1-pro-260915', [audio])).toThrow()
  })
  it('compiles independent Ark Chat and Responses shapes without altering original messages', () => {
    const chat = { model: 'doubao-seed-2-1-lite-260915', messages: [{ role: 'system', content: 'policy' }, { role: 'user', content: 'describe' }] }
    expect(appendArkNativeMedia(chat, 'volcengine.ark-chat-completions', chat.model, 'chat-completions', [video, audio])).toMatchObject({
      messages: [{ role: 'system', content: 'policy' }, { role: 'user', content: [
        { type: 'text', text: 'describe' }, { type: 'video_url', video_url: { url: 'data:video/mp4;base64,AQID' } },
        { type: 'input_audio', input_audio: { data: 'AQID', format: 'mp3' } },
      ] }],
    })
    expect(chat.messages[1]?.content).toBe('describe')
    expect(appendArkNativeMedia({ input: [{ role: 'user', content: [{ type: 'input_text', text: 'describe' }] }] },
      'volcengine.ark-chat-completions', chat.model, 'responses', [audio])).toMatchObject({
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'describe' }, { type: 'input_audio', audio_url: 'data:audio/mpeg;base64,AQID' }] }],
      })
  })
  it('rejects changed bytes, unsupported codecs and oversized aggregate payloads', () => {
    const adapter = 'volcengine.ark-chat-completions', model = 'doubao-seed-2-1-lite-260915'
    expect(() => assertNativeTextMedia(adapter, model, [{ ...audio, bytes: new Uint8Array([4]) }])).toThrow()
    expect(() => assertNativeTextMedia(adapter, model, [{ ...audio, mimeType: 'audio/ogg' }])).toThrow()
    expect(() => assertNativeTextMedia(adapter, model, Array(5).fill(audio))).toThrow()
  })
  it('rejects retired private native media protocols', () => {
    expect(() => assertNativeTextMedia('moyu.gemini-text' as never, 'gemini-2.5-flash', [video])).toThrow()
  })
})
