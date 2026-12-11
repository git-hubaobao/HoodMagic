import type { ProviderGenerationAdapterRegistration } from './ProviderGenerationAdapterRegistry'
import { createRuntimeBindingGenerationAdapter } from './ProviderGenerationAdapterRegistry'

const registration = (
  adapterId: string,
  mediaKind: ProviderGenerationAdapterRegistration['mediaKind'],
  supportedSurfaces: ProviderGenerationAdapterRegistration['supportedSurfaces'],
): ProviderGenerationAdapterRegistration =>
  Object.freeze({
    adapterId,
    contractVersion: 1,
    mediaKind,
    supportedSurfaces: Object.freeze([...supportedSurfaces]),
    runtimeRegistrationKey: `main.runtime.${adapterId}.v1`,
    adapter: createRuntimeBindingGenerationAdapter({ adapterId, contractVersion: 1, mediaKind }),
  })

/**
 * These are Main runtime adapter instances, not capability markers. Individual
 * media compositions assert their resolved Main binding against the shared
 * instance before dispatching their existing typed codec.
 */
export const createBuiltInProviderGenerationAdapterRegistrations =
  (): readonly ProviderGenerationAdapterRegistration[] =>
    Object.freeze([
      registration('google.gemini-text', 'text', ['canvas']),
      registration('bailian.responses', 'text', ['canvas']),
      registration('bailian.anthropic', 'text', ['canvas']),
      registration('bailian.dashscope', 'text', ['canvas']),
      registration('minimax.responses', 'text', ['canvas']),
      registration('minimax.anthropic', 'text', ['canvas']),
      registration('kling.images', 'image', ['chat', 'canvas']),
      registration('kling.image-expand', 'image', ['chat', 'canvas']),
      registration('kling.subject-completion', 'image', ['chat', 'canvas']),
      registration('bailian.minimax-speech', 'audio', ['chat', 'canvas']),
      registration('google.tts', 'audio', ['chat', 'canvas']),
      registration('google.lyria', 'audio', ['chat', 'canvas']),
      registration('kling.text-to-audio', 'audio', ['chat', 'canvas']),
      registration('kling.video-to-audio', 'audio', ['chat', 'canvas']),
      registration('bailian.images', 'image', ['chat', 'canvas']),
      registration('kling.video', 'video', ['chat', 'canvas']),
      registration('google.video', 'video', ['chat', 'canvas']),
      // Stable persisted identity for the Canvas text gateway. Its Main-owned
      // capabilities select the independent Chat Completions or Responses codec.
      registration('openai.chat-completions', 'text', ['canvas']),
      registration('openai.images', 'image', ['chat', 'canvas']),
      registration('google.gemini-images', 'image', ['chat', 'canvas']),
      registration('google.gemini-interactions', 'image', ['chat', 'canvas']),
      registration('minimax.chat-completions', 'text', ['canvas']),
      registration('bailian.chat-completions', 'text', ['canvas']),
      registration('deepseek.chat-completions', 'text', ['canvas']),
      registration('minimax.images', 'image', ['chat', 'canvas']),
      registration('volcengine.ark-chat-completions', 'text', ['canvas']),
      registration('volcengine.ark-images', 'image', ['chat', 'canvas']),
      registration('minimax.h3', 'video', ['chat', 'canvas']),
      registration('bailian.wan', 'video', ['chat', 'canvas']),
      registration('bailian.speech-synthesizer', 'audio', ['chat', 'canvas']),
      registration('bailian.qwen-audio', 'audio', ['chat', 'canvas']),
      registration('bailian.fun-music', 'audio', ['chat', 'canvas']),
      registration('minimax.music', 'audio', ['chat', 'canvas']),
      registration('volcengine.seed-tts', 'audio', ['chat', 'canvas']),
      registration('minimax.speech', 'audio', ['chat', 'canvas']),
      registration('volcengine.seedance', 'video', ['chat', 'canvas']),
      registration('volcengine.seed-audio', 'audio', ['chat', 'canvas']),
    ])
