import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { createAudioParameterSchemaRegistry } from '../../features/generation/audio/AudioParameterSchema'
import { BAILIAN_SYSTEM_VOICES } from '../../features/generation/audio/BailianSystemVoices'

/** Preserve known system enums; account-owned voices must be chosen on the destination. */
export function portableAudioParameters(data: Pick<WorkflowAudioGenerationNode['data'], 'parameterState' | 'voice'>) {
  const state = data.parameterState
  let requiresVoiceBinding = Boolean(data.voice)
  if (!state) return { parameterState: state, requiresVoiceBinding }
  const values = { ...state.values }
  let controls: ReturnType<ReturnType<typeof createAudioParameterSchemaRegistry>['project']>['controls'] = []
  try { controls = createAudioParameterSchemaRegistry().project(state.schemaId).controls } catch { /* legacy schemas still have to remove private identities */ }
  for (const key of ['voiceResourceId', 'voiceId', 'voice', 'speaker']) {
    const value = values[key]
    if (value === undefined || value === '') continue
    const control = controls.find(control => control.key === key)
    const system = key !== 'voiceResourceId' && (control?.kind === 'select' && control.options.some(option => option.value === value && !String(value).startsWith('__')) ||
      key === 'voiceId' && state.schemaId === 'bailian_speech_v1' && Object.values(BAILIAN_SYSTEM_VOICES).some(options => options.some(option => option.value === value)))
    if (!system) { delete values[key]; requiresVoiceBinding = true }
  }
  return { parameterState: { ...state, values }, requiresVoiceBinding }
}
