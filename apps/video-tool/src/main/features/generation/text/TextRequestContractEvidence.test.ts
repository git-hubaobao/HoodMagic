import { channel } from 'node:diagnostics_channel'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { ProviderHttpRequest } from '@hoodmagic/video-core'
import { publishTextRequestContract } from './TextRequestContractEvidence'

const contractChannel = channel('hoodmagic:text-request-contract')
const request = (body: unknown): ProviderHttpRequest => ({
  method: 'POST', url: new URL('https://private-endpoint.invalid/v1/responses'),
  headers: { Authorization: 'Bearer private credential', 'Content-Type': 'application/json' },
  body: JSON.stringify(body), timeoutMs: 1_000, correlationId: 'run_fixture', expectedContent: 'binary', maxResponseBytes: 1_048_576,
})

describe('safe final text wire-contract evidence', () => {
  it('preserves exact original media order, MIME and hashes without copying media', () => {
    const captured: any[] = []
    const capture = (value: unknown) => captured.push(value)
    contractChannel.subscribe(capture)
    try {
      const media = [Buffer.from('first-original'), Buffer.from('second-original')]
      publishTextRequestContract(request({ model: 'gpt-6.1-sol', input: [{ role: 'user', content: media.map(bytes => ({ type: 'input_image', image_url: 'data:image/png;base64,' + bytes.toString('base64') })) }] }), 'openai.chat-completions', 'responses')
      expect(captured[0].orderedInputParts).toEqual(media.map((bytes, index) => ({ index, type: 'input_image', mimeType: 'image/png', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })))
      expect(JSON.stringify(captured)).not.toContain('original')
    } finally { contractChannel.unsubscribe(capture) }
  })
  it('does not parse or construct request evidence without an active subscriber', () => {
    expect(() => publishTextRequestContract({ ...request({}), body: 'invalid json' }, 'openai.chat-completions', 'responses')).not.toThrow()
  })

  it('projects actual serialized fields and medium-sized image bytes without exposing their values', () => {
    const messages: unknown[] = []
    const capture = (message: unknown) => { messages.push(message) }
    contractChannel.subscribe(capture)
    try {
      const image = Buffer.alloc(1_782_750, 97).toString('base64')
      const wire = request({
        model: 'gpt-5.5', stream: true, store: false, max_output_tokens: 2048,
        input: [{ role: 'user', content: [
          { type: 'input_text', text: '非敏感中文正文' },
          { type: 'input_image', image_url: 'data:image/png;base64,' + image },
        ] }],
      })
      publishTextRequestContract(wire, 'openai.chat-completions', 'responses')
      expect(messages).toHaveLength(1)
      expect(messages[0]).toMatchObject({
        schemaVersion: 1, correlationId: 'run_fixture', adapterId: 'openai.chat-completions', protocol: 'responses', model: 'gpt-5.5',
        path: '/v1/responses', stream: true, store: false, tokenParameter: 'max_output_tokens', tokenValue: 2048, temperature: null,
        bodyKeys: ['input', 'max_output_tokens', 'model', 'store', 'stream'],
        inputParts: [
          { type: 'input_image', count: 1, inlineMediaBytes: 1_782_750, textCharacters: 0 },
          { type: 'input_text', count: 1, textCharacters: 7, textBytes: 21, inlineMediaBytes: 0 },
        ], serializedBytes: Buffer.byteLength(wire.body as string),
      })
      expect(JSON.stringify(messages)).not.toMatch(/private|非敏感中文正文|data:image|Bearer|https:/u)
      expect(Object.isFrozen(messages[0])).toBe(true)
    } finally {
      contractChannel.unsubscribe(capture)
    }
  })

  it('counts Chat text and native media with a finite temperature while dropping unknown values', () => {
    let evidence: unknown
    const capture = (message: unknown) => { evidence = message }
    contractChannel.subscribe(capture)
    try {
      const wire = request({
        model: 'fixture-model', temperature: 0.4, max_completion_tokens: 4096,
        'private field': 'private value', messages: [{ role: 'user', content: [
          { type: 'text', text: 'private text' },
          { type: 'video_url', video_url: { url: 'https://private-media.invalid/video.mp4' } },
          { type: 'input_audio', input_audio: { data: Buffer.from('private audio').toString('base64'), format: 'wav' } },
        ] }],
      })
      publishTextRequestContract(wire, 'volcengine.ark-chat-completions', 'chat-completions')
      expect(evidence).toMatchObject({
        temperature: 0.4, tokenParameter: 'max_completion_tokens', tokenValue: 4096,
        inputParts: [
          { type: 'input_audio', inlineMediaBytes: 13, count: 1 },
          { type: 'text', textCharacters: 12, textBytes: 12, count: 1 },
          { type: 'video_url', externalReferences: 1, count: 1 },
        ],
      })
      expect(JSON.stringify(evidence)).not.toMatch(/private|https:|Bearer/u)
    } finally {
      contractChannel.unsubscribe(capture)
    }
  })

  it('exposes duplicate API-root segments while excluding custom potentially sensitive path text', () => {
    const messages: unknown[] = []
    const capture = (message: unknown) => { messages.push(message) }
    contractChannel.subscribe(capture)
    try {
      publishTextRequestContract({ ...request({ model: 'fixture' }), url: new URL('https://private.invalid/v1/v1/responses') }, 'openai.chat-completions', 'responses')
      publishTextRequestContract({ ...request({ model: 'https://private.invalid/model' }), url: new URL('https://private.invalid/private-route/responses') }, 'openai.chat-completions', 'responses')
      expect(messages[0]).toMatchObject({ path: '/v1/v1/responses', model: 'fixture' })
      expect(messages[1]).toMatchObject({ path: 'custom_path', model: null })
      expect(JSON.stringify(messages)).not.toContain('private')
    } finally {
      contractChannel.unsubscribe(capture)
    }
  })
})
