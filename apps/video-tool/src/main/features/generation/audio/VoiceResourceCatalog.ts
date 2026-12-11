import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import { audioBindingFingerprint } from './AudioBindingScope'
import { MINIMAX_SYSTEM_VOICES } from './MiniMaxSystemVoices'
import { VOLCENGINE_TTS_SYSTEM_VOICES } from './VolcengineSystemVoices'
import { BAILIAN_SYSTEM_VOICES } from './BailianSystemVoices'
import { GOOGLE_TTS_VOICES } from './GoogleAudioAdapter'

export const voiceServiceScope = (binding: MainOnlyResolvedProviderRuntimeBinding): string =>
  binding.adapterId.startsWith('minimax.speech') ? 'minimax.speech' :
  binding.adapterId.startsWith('volcengine.seed-') ? 'volcengine.tts' :
  binding.adapterId === 'bailian.minimax-speech' ? 'bailian.minimax-speech' :
  binding.adapterId.startsWith('bailian.') ? `bailian.tts:${binding.upstreamModel}` :
  binding.adapterId === 'google.tts' ? (['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'].includes(binding.upstreamModel) ? 'google.tts:3.8' : 'google.tts:' + binding.upstreamModel) :
  binding.adapterId === 'kling.video' ? 'kling.video' : binding.adapterId
export const voiceBindingScope = (binding: MainOnlyResolvedProviderRuntimeBinding): string =>
  `${audioBindingFingerprint(binding)}:${voiceServiceScope(binding)}`
export const systemVoiceOptions = (adapterId: string, model?: string): readonly Readonly<{ value: string; label: string }>[] =>
  adapterId.startsWith('minimax.speech') || adapterId === 'bailian.minimax-speech' ? MINIMAX_SYSTEM_VOICES :
  adapterId.startsWith('volcengine.seed-') ? VOLCENGINE_TTS_SYSTEM_VOICES :
  adapterId.startsWith('bailian.') ? BAILIAN_SYSTEM_VOICES[model ?? ''] ?? [] :
  adapterId === 'google.tts' ? GOOGLE_TTS_VOICES.map(value => ({ value, label: value })) : []

const scopes = new Map<string, readonly VoiceResourceDto[]>()
const active = new Map<string, string>()
const projectionKey = (connectionId: string, adapterId: string, model?: string): string =>
  `${connectionId}:${adapterId === 'google.tts' ? (['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'].includes(model ?? '') ? 'google.tts:3.8' : 'google.tts:' + model) : adapterId === 'bailian.minimax-speech' ? 'bailian.minimax-speech' : adapterId.startsWith('bailian.') ? `bailian.tts:${model ?? ''}` : adapterId.startsWith('volcengine.seed-') ? 'volcengine.tts' : adapterId.startsWith('minimax.speech') ? 'minimax.speech' : adapterId}`
export const publishScopedVoiceResources = (binding: MainOnlyResolvedProviderRuntimeBinding, resources: readonly VoiceResourceDto[]): void => {
  const scope = voiceBindingScope(binding)
  scopes.set(scope, Object.freeze(resources.map(resource => Object.freeze({ ...resource }))))
  active.set(projectionKey(binding.providerConnectionId, binding.adapterId, binding.upstreamModel), scope)
}
// Compatibility for isolated catalogue clients. Production publishes only fingerprinted bindings.
const legacy = new Map<string, readonly VoiceResourceDto[]>()
export const publishVoiceResources = (connectionId: string, resources: readonly VoiceResourceDto[]): void => {
  legacy.set(connectionId, Object.freeze(resources.map(resource => Object.freeze({ ...resource }))))
}
export const serviceVoiceOptions = (adapterId: string, connectionId?: string, model?: string): readonly Readonly<{ value: string; label: string; kind: VoiceResourceDto['kind'] }>[] => {
  const scope = connectionId ? active.get(projectionKey(connectionId, adapterId, model)) : undefined
  const resources = scope ? scopes.get(scope) : connectionId ? legacy.get(connectionId) : undefined
  if (!resources) return systemVoiceOptions(adapterId, model).map(voice => ({ ...voice, kind: 'system' as const }))
  return resources.filter(voice => voice.enabled && voice.state === 'ready').map(voice => ({ value: voice.voiceId, label: voice.label, kind: voice.kind }))
}
export const minimaxVoiceOptions = (connectionId?: string) => serviceVoiceOptions('minimax.speech', connectionId)
export const seedAudioVoiceOptions = (connectionId?: string) => [
  { value: '__none__', label: '由提示词 / 参考音频决定' },
  ...serviceVoiceOptions('volcengine.seed-audio', connectionId),
]
/** Rechecked against current credentials/root immediately before provider execution. */
export const assertVoiceResourceScope = (binding: MainOnlyResolvedProviderRuntimeBinding, voiceId: unknown): void => {
  if (voiceId === undefined || voiceId === '__none__') return
  if (typeof voiceId !== 'string') throw new TypeError('Voice identity is invalid.')
  const resources = scopes.get(voiceBindingScope(binding))
  if (resources) {
    if (!resources.some(voice => voice.voiceId === voiceId && voice.enabled && voice.state === 'ready'))
      throw new TypeError('Voice is unavailable for this service and credential scope.')
    return
  }
  if (!systemVoiceOptions(binding.adapterId, binding.upstreamModel).some(voice => voice.value === voiceId))
    throw new TypeError('Custom voice requires synchronization for this credential scope.')
}
