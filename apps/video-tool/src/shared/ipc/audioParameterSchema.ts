export type AudioParameterControlProjection =
  | Readonly<{
      key: string
      kind: 'select'
      label: string
      defaultValue: string | number
      options: readonly Readonly<{ value: string | number; label: string; kind?: 'system' | 'cloned' | 'designed' }>[]
    }>
  | Readonly<{
      key: string
      kind: 'slider'
      label: string
      defaultValue: number
      min: number
      max: number
      step: number
    }>
  | Readonly<{
      key: string
      kind: 'toggle'
      label: string
      defaultValue: boolean
    }>

export type AudioLegacyDisplayField = 'voice' | 'responseFormat' | 'speed'

/**
 * Maps a persisted V1 workflow field to a Main-owned parameter control for
 * display only. This is not a provider request-field mapping.
 */
export type AudioLegacyDisplayBindingProjection = Readonly<{
  legacyField: AudioLegacyDisplayField
  parameterKey: string
}>

export type AudioModelParameterSchemaProjection = Readonly<{
  modelConfigId: string
  schemaId: string
  controls: readonly AudioParameterControlProjection[]
  legacyDisplayBindings: readonly AudioLegacyDisplayBindingProjection[]
}>
