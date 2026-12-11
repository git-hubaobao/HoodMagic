import { GOOGLE_TTS_VOICES } from './GoogleAudioAdapter'
import { VOLCENGINE_TTS_SYSTEM_VOICES } from './VolcengineSystemVoices'
import type { MediaAudioModelConfig } from '@hoodmagic/image-core'
import type {
  AudioLegacyDisplayBindingProjection,
  AudioModelParameterSchemaProjection,
  AudioParameterControlProjection,
} from '../../../../shared/ipc/audioParameterSchema'
import {
  type AudioAdapterId,
  type AudioAdapterModelConfig,
  isAudioAdapterId,
  isActiveAudioModel,
  MINIMAX_SPEECH_ADAPTER_ID,
  MINIMAX_SPEECH_PARAMETER_SCHEMA_ID,
  VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA_ID,
} from './AudioProviderAdapter'
import { retiredAudioProtocolError } from './legacy/retired/retiredAudioSnapshot'
import { MINIMAX_SYSTEM_VOICES } from './MiniMaxSystemVoices'
import { minimaxVoiceOptions, seedAudioVoiceOptions, serviceVoiceOptions } from './VoiceResourceCatalog'

export type AudioParameterPrimitive = boolean | number | string

export type AudioParameterState = Readonly<{
  schemaId: string
  values: Readonly<Record<string, AudioParameterPrimitive>>
}>

export type RendererAudioParameterControl = AudioParameterControlProjection

export type AudioParameterSchema = Readonly<{
  schemaId: string
  adapterId: AudioAdapterId
  controls: readonly RendererAudioParameterControl[]
  legacyDisplayBindings?: readonly AudioLegacyDisplayBindingProjection[]
}>

const MAX_PARAMETER_KEYS = 8
const MAX_STRING_LENGTH = 256
const MAX_SERIALIZED_BYTES = 2_048
const PARAMETER_KEY = /^[a-z][A-Za-z0-9]{0,47}$/u

const boundedId = (value: string, label: string): string => {
  if (!value.trim() || value.length > 128) throw new TypeError(`${label} is invalid.`)
  return value
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const canonicalControls = (schema: AudioParameterSchema): Map<string, RendererAudioParameterControl> => {
  if (!Array.isArray(schema.controls) || schema.controls.length === 0 || schema.controls.length > MAX_PARAMETER_KEYS) {
    throw new TypeError(`Audio parameter schema ${schema.schemaId} controls are invalid.`)
  }
  const controls = new Map<string, RendererAudioParameterControl>()
  for (const control of schema.controls) {
    if (!PARAMETER_KEY.test(control.key) || controls.has(control.key)) {
      throw new TypeError(`Audio parameter schema ${schema.schemaId} has an invalid control key.`)
    }
    boundedId(control.label, 'Audio parameter control label')
    if (control.kind === 'select') {
      if (!Array.isArray(control.options) || control.options.length === 0 || control.options.length > 4096) {
        throw new TypeError(`Audio parameter schema ${schema.schemaId}.${control.key} options are invalid.`)
      }
      const options = new Set<string | number>()
      for (const option of control.options) {
        if (
          (typeof option.value !== 'string' && typeof option.value !== 'number') ||
          (typeof option.value === 'string' && (!option.value.trim() || option.value.length > MAX_STRING_LENGTH)) ||
          (typeof option.value === 'number' && !Number.isFinite(option.value))
        ) {
          throw new TypeError('Audio parameter option value is invalid.')
        }
        boundedId(option.label, 'Audio parameter option label')
        if (options.has(option.value)) {
          throw new TypeError(`Audio parameter schema ${schema.schemaId} has duplicate options.`)
        }
        options.add(option.value)
      }
      if (!options.has(control.defaultValue)) {
        throw new TypeError(`Audio parameter schema ${schema.schemaId}.${control.key} default is invalid.`)
      }
    } else if (control.kind === 'slider') {
      if (
        !Number.isFinite(control.defaultValue) ||
        !Number.isFinite(control.min) ||
        !Number.isFinite(control.max) ||
        !Number.isFinite(control.step) ||
        control.min > control.max ||
        control.defaultValue < control.min ||
        control.defaultValue > control.max ||
        control.step <= 0
      ) {
        throw new TypeError(`Audio parameter schema ${schema.schemaId}.${control.key} range is invalid.`)
      }
    } else if (control.kind !== 'toggle') {
      throw new TypeError(`Audio parameter schema ${schema.schemaId}.${control.key} kind is invalid.`)
    }
    controls.set(control.key, control)
  }
  return controls
}

const defaultValues = (
  controls: ReadonlyMap<string, RendererAudioParameterControl>,
): Record<string, AudioParameterPrimitive> =>
  Object.fromEntries([...controls.entries()].map(([key, control]) => [key, control.defaultValue]))

const assertSerializedBound = (state: AudioParameterState): void => {
  if (new TextEncoder().encode(JSON.stringify(state)).byteLength > MAX_SERIALIZED_BYTES) {
    throw new RangeError('Audio parameter state exceeds its serialized size limit.')
  }
}

const validateValue = (control: RendererAudioParameterControl, value: unknown): AudioParameterPrimitive => {
  if (control.kind === 'toggle') {
    if (typeof value !== 'boolean') throw new TypeError(`Audio parameter ${control.key} must be boolean.`)
    return value
  }
  if (control.kind === 'select') {
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      (typeof value === 'string' && value.length > MAX_STRING_LENGTH) ||
      (typeof value === 'number' && !Number.isFinite(value)) ||
      !control.options.some((option) => option.value === value)
    ) {
      throw new TypeError(`Audio parameter ${control.key} is invalid.`)
    }
    return value
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < control.min ||
    value > control.max ||
    Math.abs((value - control.min) / control.step - Math.round((value - control.min) / control.step)) > 1e-9
  ) {
    throw new RangeError(`Audio parameter ${control.key} is outside its permitted range.`)
  }
  return value
}

export class AudioParameterSchemaRegistry {
  private readonly schemas = new Map<string, AudioParameterSchema>()

  constructor(schemas: readonly AudioParameterSchema[] = []) {
    for (const schema of schemas) this.register(schema)
  }

  register(schema: AudioParameterSchema): void {
    boundedId(schema.schemaId, 'Audio parameter schema id')
    if (!isAudioAdapterId(schema.adapterId)) {
      throw new TypeError('Audio parameter schemas must bind to the active Seed Audio adapter.')
    }
    if (this.schemas.has(schema.schemaId)) {
      throw new TypeError(`Audio parameter schema ${schema.schemaId} is already registered.`)
    }
    canonicalControls(schema)
    this.schemas.set(schema.schemaId, schema)
  }

  project(schemaId: string, providerConnectionId?: string): Omit<AudioModelParameterSchemaProjection, 'modelConfigId'> {
    return this.projectSchema(this.schemaForConnection(schemaId, providerConnectionId))
  }

  projectForModel(
    schemaId: string,
    model: Pick<AudioAdapterModelConfig, 'adapterId' | 'capabilities'> &
      Partial<Pick<AudioAdapterModelConfig, 'providerConnectionId' | 'upstreamModel'>>,
  ): Omit<AudioModelParameterSchemaProjection, 'modelConfigId'> {
    if (model.capabilities.parameterSchemaId !== schemaId || this.require(schemaId).adapterId !== model.adapterId) {
      throw new TypeError('Audio parameter schema does not match the active Seed Audio model.')
    }
    return this.projectSchema(this.schemaForConnection(schemaId, model.providerConnectionId, model.upstreamModel))
  }

  validate(state: unknown, adapterId?: string): AudioParameterState {
    if (
      adapterId !== undefined &&
      !isAudioAdapterId(adapterId)
    ) {
      return retiredAudioProtocolError()
    }
    if (!isRecord(state) || typeof state.schemaId !== 'string') {
      throw new TypeError('Audio parameter state is invalid.')
    }
    return this.validateAgainstSchema(state, this.require(state.schemaId))
  }

  validateForModel(
    state: unknown,
    model: Pick<AudioAdapterModelConfig, 'adapterId' | 'capabilities'> &
      Partial<Pick<AudioAdapterModelConfig, 'providerConnectionId' | 'upstreamModel'>>,
    acceptedTask = false,
  ): AudioParameterState {
    if (!isRecord(state) || typeof state.schemaId !== 'string') {
      throw new TypeError('Audio parameter state is invalid.')
    }
    this.projectForModel(state.schemaId, model)
    let schema = this.schemaForConnection(state.schemaId, model.providerConnectionId, model.upstreamModel)
    if (acceptedTask && isRecord(state.values)) {
      const frozen = state.values
      // GET-only recovery validates immutable voice identity, not the current picker's availability.
      schema = { ...schema, controls: schema.controls.map(control => {
        if ((control.key !== 'voiceId' && control.key !== 'speaker') || control.kind !== 'select') return control
        const value = frozen[control.key] ?? control.defaultValue
        if (typeof value !== 'string' || !value.length || value.length > 256 || value.trim() !== value || /[\x00-\x1f\x7f]/u.test(value) || value === '__voice_unavailable__') throw new TypeError('Frozen task voice is invalid.')
        return { ...control, defaultValue: value, options: [{ value, label: 'Accepted task voice' }] }
      }) }
    }
    const validated = this.validateAgainstSchema(state, schema)
    if (validated.values.voiceId === '__voice_unavailable__') {
      throw new TypeError('The selected service has no available voice.')
    }
    if (model.adapterId === VOLCENGINE_SEED_AUDIO_ADAPTER_ID) {
      const { format, sampleRate } = validated.values
      if (format === 'opus' && sampleRate !== 48000)
        throw new TypeError('Seed Audio Ogg Opus requires 48000 Hz.')
      if (format === 'mp3' && sampleRate === 40000)
        throw new TypeError('Seed Audio MP3 does not support 40000 Hz.')
    }
    return validated
  }

  private validateAgainstSchema(state: unknown, schema: AudioParameterSchema): AudioParameterState {
    if (!isRecord(state) || Object.keys(state).some((key) => key !== 'schemaId' && key !== 'values')) {
      throw new TypeError('Audio parameter state is invalid.')
    }
    if (typeof state.schemaId !== 'string' || !isRecord(state.values)) {
      throw new TypeError('Audio parameter state is invalid.')
    }
    const controls = canonicalControls(schema)
    const entries = Object.entries(state.values)
    if (entries.length > MAX_PARAMETER_KEYS) throw new RangeError('Audio parameter state has too many values.')
    const values = defaultValues(controls)
    for (const [key, value] of entries) {
      if (!PARAMETER_KEY.test(key) || !controls.has(key)) throw new TypeError(`Audio parameter ${key} is not declared.`)
      const control = controls.get(key)
      if (!control) throw new TypeError(`Audio parameter ${key} is not declared.`)
      values[key] = validateValue(control, value)
    }
    const normalized: AudioParameterState = Object.freeze({
      schemaId: schema.schemaId,
      values: Object.freeze(values),
    })
    assertSerializedBound(normalized)
    return normalized
  }

  private projectSchema(schema: AudioParameterSchema): Omit<AudioModelParameterSchemaProjection, 'modelConfigId'> {
    canonicalControls(schema)
    return Object.freeze({
      schemaId: schema.schemaId,
      controls: Object.freeze(
        schema.controls.map((control) =>
          control.kind === 'select'
            ? Object.freeze({
                ...control,
                options: Object.freeze(control.options.map((option) => Object.freeze({ ...option }))),
              })
            : Object.freeze({ ...control }),
        ),
      ),
      legacyDisplayBindings: Object.freeze([]),
    })
  }

  private schemaForConnection(schemaId: string, providerConnectionId?: string, upstreamModel?: string): AudioParameterSchema {
    const schema = this.require(schemaId)
    if (schemaId === VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA_ID) {
      return { ...schema, controls: schema.controls.map(control => control.key === 'speaker' && control.kind === 'select'
        ? { ...control, options: [{ value: '__none__', label: '不指定音色' }, ...seedAudioVoiceOptions(providerConnectionId).filter(option => option.value !== '__none__')] } : control) }
    }
    if (schemaId === 'bailian_speech_v1' && upstreamModel) {
      const options = serviceVoiceOptions(schema.adapterId, providerConnectionId, upstreamModel)
      return {
        ...schema,
        controls: schema.controls.map((control) => control.key === 'voiceId' && control.kind === 'select'
          ? { ...control, options: options.length ? options : [{ value: '__voice_unavailable__', label: '无已核实的预设音色' }],
            defaultValue: options.some((option) => option.value === control.defaultValue)
              ? control.defaultValue : options[0]?.value ?? '__voice_unavailable__' }
          : control),
      }
    }
    if (schemaId === 'bailian_fun_music_v1' && upstreamModel === 'fun-music-v1') {
      return { ...schema, controls: [...schema.controls, select('gender', 'audio.parameter.gender', 'female', ['female', 'male'])] }
    }
    if (![MINIMAX_SPEECH_PARAMETER_SCHEMA_ID, 'bailian_hosted_minimax_v1', 'google_tts_v1', 'volcengine_seed_tts_v1'].includes(schemaId) || !providerConnectionId) return schema
    const options = schemaId === MINIMAX_SPEECH_PARAMETER_SCHEMA_ID ? minimaxVoiceOptions(providerConnectionId) : serviceVoiceOptions(schema.adapterId, providerConnectionId, upstreamModel)
    if (!options.length)
      return {
        ...schema,
        controls: schema.controls.map((control) =>
          control.key === 'voiceId' && control.kind === 'select'
            ? {
                ...control,
                options: [{ value: '__voice_unavailable__', label: '无可用音色' }],
                defaultValue: '__voice_unavailable__',
              }
            : control,
        ),
      }
    return {
      ...schema,
      controls: schema.controls.map((control) =>
        control.key === 'voiceId' && control.kind === 'select'
          ? {
              ...control,
              options,
              defaultValue: options.some((option) => option.value === control.defaultValue)
                ? control.defaultValue
                : (options[0]?.value ?? '__voice_unavailable__'),
            }
          : control,
      ),
    }
  }

  private require(schemaId: string): AudioParameterSchema {
    const schema = this.schemas.get(schemaId)
    if (!schema) throw new TypeError(`Audio parameter schema ${schemaId} is not registered.`)
    return schema
  }
}

const select = (
  key: string,
  label: string,
  defaultValue: string | number,
  options: readonly (string | number)[],
): RendererAudioParameterControl =>
  Object.freeze({
    key,
    kind: 'select',
    label,
    defaultValue,
    options: Object.freeze(options.map((value) => Object.freeze({ value, label: String(value) }))),
  })

const slider = (
  key: string,
  label: string,
  defaultValue: number,
  min: number,
  max: number,
  step: number,
): RendererAudioParameterControl => Object.freeze({ key, kind: 'slider', label, defaultValue, min, max, step })

export const VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA_ID,
  adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  controls: Object.freeze([
    select('speaker', 'audio.parameter.speaker', '__none__', ['__none__']),
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav', 'opus']),
    select('sampleRate', 'audio.parameter.sampleRate', 44100, [8000, 16000, 24000, 32000, 40000, 44100, 48000]),
    slider('speechRate', 'audio.parameter.speechRate', 0, -50, 100, 1),
    slider('loudnessRate', 'audio.parameter.loudnessRate', 0, -50, 100, 1),
    slider('pitchRate', 'audio.parameter.pitchRate', 0, -12, 12, 1),
    Object.freeze({
      key: 'enableSubtitle',
      kind: 'toggle',
      label: 'audio.parameter.enableSubtitle',
      defaultValue: false,
    }),
  ]),
})

export const MINIMAX_SPEECH_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: MINIMAX_SPEECH_PARAMETER_SCHEMA_ID,
  adapterId: MINIMAX_SPEECH_ADAPTER_ID,
  controls: Object.freeze([
    Object.freeze({
      key: 'voiceId',
      kind: 'select',
      label: '音色',
      defaultValue: 'male-qn-qingse',
      options: MINIMAX_SYSTEM_VOICES,
    }),
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav', 'opus']),
    select('sampleRate', 'audio.parameter.sampleRate', 32000, [8000, 16000, 22050, 24000, 32000, 44100]),
    slider('speed', '语速', 1, 0.5, 2, 0.1),
    slider('volume', '音量', 1, 0.1, 10, 0.1),
    slider('pitch', '音调', 0, -12, 12, 1),
    select('delivery', '合成方式', 'sync', ['sync', 'stream', 'async']),
  ]),
})

const voiceControl = (voiceId: string, label: string): Extract<RendererAudioParameterControl, { kind: 'select' }> =>
  Object.freeze({ key: 'voiceId', kind: 'select', label: '音色', defaultValue: voiceId,
    options: [{ value: voiceId, label }] })

export const VOLCENGINE_SEED_TTS_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: 'volcengine_seed_tts_v1',
  adapterId: 'volcengine.seed-tts',
  controls: Object.freeze([
    { ...voiceControl('zh_female_vv_uranus_bigtts', 'Vivi 2.0'), options: VOLCENGINE_TTS_SYSTEM_VOICES },
    select('delivery', '合成方式', 'stream', ['stream', 'async']),
    select('format', 'audio.parameter.format', 'mp3', ['mp3']),
  ]),
})
export const BAILIAN_SPEECH_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: 'bailian_speech_v1',
  adapterId: 'bailian.speech-synthesizer',
  controls: Object.freeze([
    voiceControl('longanhuan_v3.6', 'longanhuan_v3.6'),
    select('delivery', '合成方式', 'sync', ['sync', 'stream']),
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav']),
  ]),
})
export const BAILIAN_QWEN_AUDIO_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: 'bailian_qwen_audio_v1',
  adapterId: 'bailian.qwen-audio',
  controls: Object.freeze([select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav'])]),
})
export const BAILIAN_FUN_MUSIC_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: 'bailian_fun_music_v1',
  adapterId: 'bailian.fun-music',
  controls: Object.freeze([select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav'])]),
})
export const MINIMAX_MUSIC_PARAMETER_SCHEMA: AudioParameterSchema = Object.freeze({
  schemaId: 'minimax_music_v1',
  adapterId: 'minimax.music',
  controls: Object.freeze([select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav'])]),
})


export const EXPANDED_AUDIO_PARAMETER_SCHEMAS: readonly AudioParameterSchema[] = [
  { schemaId: 'kling_video_to_audio_v1', adapterId: 'kling.video-to-audio', controls: [
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav']),
    { key: 'asmrMode', kind: 'toggle', label: 'ASMR', defaultValue: false },
  ] },
  { schemaId: 'kling_text_to_audio_v1', adapterId: 'kling.text-to-audio', controls: [
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav']),
    slider('duration', 'audio.parameter.duration', 5, 3, 10, 0.1),
  ] },
  { schemaId: 'google_tts_v1', adapterId: 'google.tts', controls: [
    select('voiceId', '音色', 'Kore', GOOGLE_TTS_VOICES), select('format', 'audio.parameter.format', 'wav', ['wav']),
  ] },
  { schemaId: 'google_lyria_v1', adapterId: 'google.lyria', controls: [select('format', 'audio.parameter.format', 'mp3', ['mp3'])] },
  { schemaId: 'bailian_hosted_minimax_v1', adapterId: 'bailian.minimax-speech', controls: [
    { ...voiceControl('male-qn-qingse', 'male-qn-qingse'), options: MINIMAX_SYSTEM_VOICES },
    select('format', 'audio.parameter.format', 'mp3', ['mp3', 'wav', 'flac']),
    select('sampleRate', 'audio.parameter.sampleRate', 32000, [8000,16000,22050,24000,32000,44100]),
    slider('speed', '语速', 1, 0.5, 2, 0.1), slider('volume', '音量', 1, 0.1, 10, 0.1), slider('pitch', '音调', 0, -12, 12, 1),
    select('delivery', '合成方式', 'sync', ['sync', 'stream']),
  ] },
]

export const createAudioParameterSchemaRegistry = (): AudioParameterSchemaRegistry =>
  new AudioParameterSchemaRegistry([
    VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA, MINIMAX_SPEECH_PARAMETER_SCHEMA,
    VOLCENGINE_SEED_TTS_PARAMETER_SCHEMA, BAILIAN_SPEECH_PARAMETER_SCHEMA, BAILIAN_QWEN_AUDIO_PARAMETER_SCHEMA,
    BAILIAN_FUN_MUSIC_PARAMETER_SCHEMA, MINIMAX_MUSIC_PARAMETER_SCHEMA, ...EXPANDED_AUDIO_PARAMETER_SCHEMAS,
  ])

/**
 * Compatibility facade for public V4 catalog callers. It never converts a
 * retired TTS parameter set into the active Seed Audio schema.
 */
export const projectAudioModelParameterSchema = (
  model: MediaAudioModelConfig,
  registry: AudioParameterSchemaRegistry = createAudioParameterSchemaRegistry(),
): AudioModelParameterSchemaProjection => {
  const schemaId = model.capabilities.parameterSchemaId
  if (schemaId !== VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA_ID && schemaId !== MINIMAX_SPEECH_PARAMETER_SCHEMA_ID) {
    return retiredAudioProtocolError()
  }
  return Object.freeze({
    modelConfigId: model.id,
    ...registry.project(schemaId),
  })
}

export const normalizeLegacyOpenAiSpeechParameterState = (
  _legacy: Readonly<{ voice?: unknown; responseFormat?: unknown; speed?: unknown }>,
  _registry: AudioParameterSchemaRegistry = createAudioParameterSchemaRegistry(),
): AudioParameterState => retiredAudioProtocolError()

export const normalizeLegacyOpenAiSpeechParameterStateForModel = (
  _legacy: Readonly<{ voice?: unknown; responseFormat?: unknown; speed?: unknown }>,
  _model: Pick<MediaAudioModelConfig, 'protocol' | 'capabilities'>,
  _registry: AudioParameterSchemaRegistry = createAudioParameterSchemaRegistry(),
): AudioParameterState => retiredAudioProtocolError()
