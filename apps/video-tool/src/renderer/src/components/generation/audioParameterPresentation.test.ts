import { describe, expect, it } from 'vitest'
import {
  type AudioDisplaySchema,
  audioDisplayControlDisabled,
  audioDisplayDefaults,
  audioDisplayParameterChange,
} from './audioParameterPresentation'

const schema: AudioDisplaySchema = {
  schemaId: 'volcengine_seed_audio_v1',
  controls: [
    {
      key: 'format',
      kind: 'select',
      label: 'Format',
      defaultValue: 'mp3',
      options: [
        { value: 'mp3', label: 'MP3' },
        { value: 'opus', label: 'Opus' },
      ],
    },
    {
      key: 'sampleRate',
      kind: 'select',
      label: 'Sample rate',
      defaultValue: 24000,
      options: [
        { value: 24000, label: '24000' },
        { value: 48000, label: '48000' },
      ],
    },
    { key: 'speed', kind: 'slider', label: 'Speed', defaultValue: 1, min: 0.5, max: 2, step: 0.1 },
    { key: 'streaming', kind: 'toggle', label: 'Streaming', defaultValue: false },
  ],
}
describe('shared audio schema display transformations', () => {
  it('retains typed defaults and applies Opus sample-rate linkage without mutating either surface', () => {
    const chat = audioDisplayDefaults(schema),
      canvas = audioDisplayDefaults(schema)
    const changed = audioDisplayParameterChange(schema, chat, 'format', 'opus')
    expect(changed).toEqual({ format: 'opus', sampleRate: 48000, speed: 1, streaming: false })
    expect(audioDisplayParameterChange(schema, canvas, 'format', 'opus')).toEqual(changed)
    expect(chat.sampleRate).toBe(24000)
    expect(canvas).toEqual(chat)
    expect(audioDisplayControlDisabled(schema, changed, 'sampleRate')).toBe(true)
    expect(
      audioDisplayControlDisabled(schema, audioDisplayParameterChange(schema, changed, 'format', 'mp3'), 'sampleRate'),
    ).toBe(false)
  })
  it('does not send display strings as numbers/booleans and rejects invalid choices', () => {
    const values = audioDisplayDefaults(schema)
    expect(audioDisplayParameterChange(schema, values, 'sampleRate', '48000')).toBe(values)
    expect(audioDisplayParameterChange(schema, values, 'streaming', 'true')).toBe(values)
    expect(audioDisplayParameterChange(schema, values, 'speed', Number.NaN)).toBe(values)
    expect(audioDisplayParameterChange(schema, values, 'unknown', true)).toBe(values)
    expect(audioDisplayParameterChange(schema, values, 'speed', 3).speed).toBe(2)
    expect(audioDisplayParameterChange(schema, values, 'streaming', true).streaming).toBe(true)
  })
  it('does not impose provider-specific linkage on unrelated schemas', () => {
    const other = { ...schema, schemaId: 'other' }
    expect(audioDisplayParameterChange(other, audioDisplayDefaults(other), 'format', 'opus').sampleRate).toBe(24000)
  })
  it('restores a numeric schema default on clear without persisting null or changing other fields', () => {
    const values = { ...audioDisplayDefaults(schema), speed: 1.8, streaming: true }
    const reset = audioDisplayParameterChange(schema, values, 'speed', null)
    expect(reset).toEqual({ ...values, speed: 1 })
    expect(typeof reset.speed).toBe('number')
    expect(values.speed).toBe(1.8)
  })
})
