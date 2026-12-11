import type { ProviderModelDiscoveryCandidate } from './ProviderModelDiscoveryAdapterRegistry'

type Directory = NonNullable<ProviderModelDiscoveryCandidate['directory']>
const KNOWN_CAPABILITIES = new Set([
  'Reasoning',
  'VU',
  'IG',
  'VG',
  'ASR',
  'TTS',
  'ME',
  'Realtime-Omni',
  'Multimodal-Omni',
  'Realtime-Text-to-Speech',
  'TG',
  'TR',
  'Realtime-ASR',
  'Realtime-Audio-Translate',
  '3D-generation',
  'Realtime-Chatting',
])
const MODALITIES = new Map<string, 'Text' | 'Image' | 'Audio' | 'Video'>([
  ['text', 'Text'],
  ['image', 'Image'],
  ['audio', 'Audio'],
  ['video', 'Video'],
] as const)

/** Official directory evidence is descriptive, not proof of a generation endpoint.
 * Unknown vendor fields/values are deliberately not projected to Renderer.
 */
export const classifyBailianDirectoryModel = (model: Record<string, unknown>): Directory => {
  const read = (key: string, alternative: string): readonly string[] => {
    const value = model[key] ?? model[alternative]
    return Array.isArray(value) && value.length <= 32 && value.every((item) => typeof item === 'string')
      ? (value as string[])
      : []
  }
  const capabilities = [...new Set(read('capabilities', 'capability').filter((value) => KNOWN_CAPABILITIES.has(value)))]
  const metadata =
    model.inference_metadata && typeof model.inference_metadata === 'object' && !Array.isArray(model.inference_metadata)
      ? (model.inference_metadata as Record<string, unknown>)
      : {}
  const modalities = (key: string): Directory['requestModalities'] => [
    ...new Set(
      (Array.isArray(metadata[key]) && metadata[key].length <= 4 ? metadata[key] : [])
        .filter((value): value is string => typeof value === 'string')
        .map((value) => MODALITIES.get(value.toLowerCase()))
        .filter((value): value is 'Text' | 'Image' | 'Audio' | 'Video' => value !== undefined),
    ),
  ]
  const requestModalities = modalities('request_modality')
  const responseModalities = modalities('response_modality')
  const has = (value: string) => capabilities.includes(value)
  const isAudioUnderstanding =
    (has('ASR') || has('Realtime-ASR') || has('Realtime-Audio-Translate')) &&
    !has('TTS') &&
    !has('Realtime-Text-to-Speech')
  const audioOutput = has('TTS') || has('Realtime-Text-to-Speech') || responseModalities.includes('Audio')
  const mediaKind: Directory['mediaKind'] = isAudioUnderstanding
    ? 'unclassified'
    : has('VG') || responseModalities.includes('Video')
      ? 'video'
      : has('IG') || responseModalities.includes('Image')
        ? 'image'
        : audioOutput
          ? 'audio'
          : has('TG') || responseModalities.includes('Text')
            ? 'text'
            : 'unclassified'
  return {
    mediaKind,
    ...(isAudioUnderstanding
      ? { audioCategory: 'audio_understanding' as const }
      : mediaKind === 'audio'
        ? {
            audioCategory:
              has('TTS') || has('Realtime-Text-to-Speech') ? ('speech' as const) : ('audio_output' as const),
          }
        : {}),
    capabilities,
    requestModalities,
    responseModalities,
  }
}
