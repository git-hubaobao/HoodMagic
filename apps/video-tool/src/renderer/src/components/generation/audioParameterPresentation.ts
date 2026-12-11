import type { AudioModelParameterSchemaProjection } from '../../../../shared/ipc/audioParameterSchema'

export type AudioDisplaySchema = Pick<AudioModelParameterSchemaProjection, 'schemaId' | 'controls'>
export type AudioDisplayValues = Readonly<Record<string, string | number | boolean>>

/** Display adapters preserve primitive types and never submit or persist anything. */
export function audioDisplayDefaults(schema: AudioDisplaySchema): AudioDisplayValues {
  return Object.fromEntries(schema.controls.map((control) => [control.key, control.defaultValue]))
}

export function audioDisplayParameterChange(
  schema: AudioDisplaySchema,
  current: AudioDisplayValues,
  key: string,
  value: string | number | boolean | null,
): AudioDisplayValues {
  const control = schema.controls.find((control) => control.key === key)
  if (!control) return current
  // Clearing an optional numeric editor restores its schema default. Owners
  // may represent the same reset as null in a legacy field, never in values.
  if (value === null) value = control.defaultValue
  if (
    control.kind === 'select' &&
    !control.options.some((option) => option.value === value && option.value !== '__voice_unavailable__')
  )
    return current
  if (control.kind === 'toggle' && typeof value !== 'boolean') return current
  if (control.kind === 'slider') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return current
    value = Math.min(control.max, Math.max(control.min, value))
  }
  const values = { ...current, [key]: value }
  if (schema.schemaId === 'volcengine_seed_audio_v1' && key === 'format' && value === 'opus') values.sampleRate = 48000
  return values
}

export function audioDisplayControlDisabled(
  schema: AudioDisplaySchema,
  values: AudioDisplayValues,
  key: string,
): boolean {
  return schema.schemaId === 'volcengine_seed_audio_v1' && key === 'sampleRate' && values.format === 'opus'
}
