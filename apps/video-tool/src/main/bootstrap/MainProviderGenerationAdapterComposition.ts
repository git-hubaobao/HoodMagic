import {
  createRuntimeBindingGenerationAdapter,
  type ProviderGenerationAdapterRegistration,
  ProviderGenerationAdapterRegistry,
} from '../media/runtime/ProviderGenerationAdapterRegistry'

type AdapterComposition = Readonly<{
  adapterId: string
  mediaKind: ProviderGenerationAdapterRegistration['mediaKind']
  supportedSurfaces: ProviderGenerationAdapterRegistration['supportedSurfaces']
  registrationKey: string
  activationRequirements: Readonly<Partial<Record<'chat' | 'canvas', readonly string[]>>>
}>

const activeAdapterCompositions: readonly AdapterComposition[] = Object.freeze([
  ...['bailian.images', 'kling.images', 'kling.image-expand', 'kling.subject-completion', ].map((adapterId): AdapterComposition => ({
    adapterId, mediaKind: 'image', supportedSurfaces: ['chat', 'canvas'],
    registrationKey: `main.runtime.${adapterId}.v1`,
    activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] },
  })),
  ...['google.video', 'kling.video', ].map((adapterId): AdapterComposition => ({
    adapterId, mediaKind: 'video', supportedSurfaces: ['chat', 'canvas'],
    registrationKey: `main.runtime.${adapterId}.v1`,
    activationRequirements: { chat: ['createTask'], canvas: ['start', 'getNodeView'] },
  })),
  ...['google.tts', 'google.lyria', 'kling.text-to-audio', 'kling.video-to-audio', 'bailian.minimax-speech'].map((adapterId): AdapterComposition => ({
    adapterId, mediaKind: 'audio', supportedSurfaces: ['chat', 'canvas'],
    registrationKey: `main.runtime.${adapterId}.v1`,
    activationRequirements: { chat: ['submit', 'messages', 'draft'], canvas: ['start', 'getNodeView'] },
  })),
  ...['google.gemini-text', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope', 'minimax.responses', 'minimax.anthropic', ].map((adapterId): AdapterComposition => ({
    adapterId, mediaKind: 'text', supportedSurfaces: ['canvas'],
    registrationKey: `main.runtime.${adapterId}.v1`,
    activationRequirements: { canvas: ['generate'] },
  })),
  { adapterId: 'google.gemini-interactions', mediaKind: 'image', supportedSurfaces: ['chat', 'canvas'], registrationKey: 'main.image.google-gemini-interactions.v1', activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] } },
  ...['minimax.h3', 'bailian.wan'].map((adapterId): AdapterComposition => ({ adapterId, mediaKind: 'video', supportedSurfaces: ['chat', 'canvas'], registrationKey: `main.video.${adapterId.replace('.', '-')}.v1`, activationRequirements: { chat: ['createTask'], canvas: ['start', 'getNodeView'] } })),
  { adapterId: 'minimax.speech', mediaKind: 'audio', supportedSurfaces: ['chat', 'canvas'], registrationKey: 'main.audio.minimax-speech.v1', activationRequirements: { chat: ['submit', 'messages', 'draft'], canvas: ['start', 'getNodeView'] } },
  ...['minimax.music', 'bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music', 'volcengine.seed-tts'].map((adapterId): AdapterComposition => ({
    adapterId,
    mediaKind: 'audio',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: `main.audio.${adapterId.replace('.', '-')}.v1`,
    activationRequirements: { chat: ['submit', 'messages', 'draft'], canvas: ['start', 'getNodeView'] },
  })),
  ...['bailian', 'deepseek'].map((provider): AdapterComposition => ({ adapterId: `${provider}.chat-completions`, mediaKind: 'text', supportedSurfaces: ['canvas'], registrationKey: `main.workflow.text.${provider}-chat-completions.v1`, activationRequirements: { canvas: ['generate'] } })),
  {
    adapterId: 'google.gemini-images', mediaKind: 'image', supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.image.google-gemini-images.v1',
    activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] },
  },
  {
    adapterId: 'openai.chat-completions',
    mediaKind: 'text',
    supportedSurfaces: ['canvas'],
    registrationKey: 'main.workflow.text.openai-chat-completions.v1',
    activationRequirements: { canvas: ['generate'] },
  },
  {
    adapterId: 'openai.images',
    mediaKind: 'image',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.image.openai-images.v1',
    activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] },
  },
  {
    adapterId: 'minimax.chat-completions',
    mediaKind: 'text',
    supportedSurfaces: ['canvas'],
    registrationKey: 'main.workflow.text.minimax-chat-completions.v1',
    activationRequirements: { canvas: ['generate'] },
  },
  {
    adapterId: 'minimax.images',
    mediaKind: 'image',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.image.minimax-images.v1',
    activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] },
  },
  {
    adapterId: 'volcengine.ark-chat-completions',
    mediaKind: 'text',
    supportedSurfaces: ['canvas'],
    registrationKey: 'main.workflow.text.volcengine-ark-chat-completions.v1',
    activationRequirements: { canvas: ['generate'] },
  },
  {
    adapterId: 'volcengine.ark-images',
    mediaKind: 'image',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.image.volcengine-ark-images.v1',
    activationRequirements: { chat: ['prepare', 'execute'], canvas: ['start', 'getNodeView'] },
  },
  {
    adapterId: 'volcengine.seedance',
    mediaKind: 'video',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.video.volcengine-seedance.v1',
    activationRequirements: { chat: ['createTask'], canvas: ['start', 'getNodeView'] },
  },
  {
    adapterId: 'volcengine.seed-audio',
    mediaKind: 'audio',
    supportedSurfaces: ['chat', 'canvas'],
    registrationKey: 'main.audio.volcengine-seed-audio.v1',
    activationRequirements: { chat: ['submit', 'messages', 'draft'], canvas: ['start', 'getNodeView'] },
  },
])

/**
 * Constructs the registrations owned by the live Main-process composition.
 *
 * Each registry object is shared with the media execution paths below this
 * root. Capability metadata is deliberately not allowed to create these
 * registrations on its own.
 */
export const createMainProviderGenerationAdapterRegistry = (): ProviderGenerationAdapterRegistry =>
  new ProviderGenerationAdapterRegistry(
    activeAdapterCompositions.map((composition) =>
      Object.freeze({
        adapterId: composition.adapterId,
        contractVersion: 1 as const,
        mediaKind: composition.mediaKind,
        supportedSurfaces: Object.freeze([...composition.supportedSurfaces]),
        runtimeRegistrationKey: composition.registrationKey,
        adapter: createRuntimeBindingGenerationAdapter({
          adapterId: composition.adapterId,
          contractVersion: 1,
          mediaKind: composition.mediaKind,
          activationRequirements: composition.activationRequirements,
        }),
      }),
    ),
  )
