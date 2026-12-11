export type WorkflowAudioParameterPrimitive = string | number | boolean

/**
 * Provider-neutral, bounded audio settings. Main resolves schemaId against the
 * selected catalog protocol before any provider request is compiled.
 */
export type WorkflowAudioParameterState = Readonly<{
  schemaId: string
  values: Readonly<Record<string, WorkflowAudioParameterPrimitive>>
}>
