import { describe, expect, it } from 'vitest'

import { builtInAdapterDefinitions } from '../registry/builtInProviderDefinitions'
import { createBuiltInProviderGenerationAdapterRegistrations } from './builtInProviderGenerationAdapters'
import { ProviderGenerationAdapterRegistry } from './ProviderGenerationAdapterRegistry'
import { ProviderProtocolAvailabilityMatrix } from './ProviderProtocolAvailabilityMatrix'

describe('ProviderProtocolAvailabilityMatrix text protocol support', () => {
  it('exposes Responses for the implemented OpenAI and Ark text runtimes and keeps them Canvas-bound', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateRuntime('main.runtime.openai.chat-completions.v1', {
      surface: 'canvas',
      runtime: Object.freeze({ kind: 'text-runtime' }),
    })
    runtimes.activateRuntime('main.runtime.volcengine.ark-chat-completions.v1', {
      surface: 'canvas',
      runtime: Object.freeze({ kind: 'text-runtime' }),
    })
    const matrix = new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes)

    expect(matrix.require('openai.chat-completions', 1)).toMatchObject({
      supportedProtocols: ['chat-completions', 'responses'],
      surfaces: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
    })
    expect(matrix.supportsProtocol('openai.chat-completions', 1, 'responses')).toBe(true)
    expect(matrix.supportsProtocol('volcengine.ark-chat-completions', 1, 'responses')).toBe(true)
    expect(matrix.supportsProtocol('minimax.chat-completions', 1, 'responses')).toBe(false)
  })

  it('does not report a protocol as executable before the concrete runtime is active', () => {
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    const matrix = new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes)

    expect(matrix.require('openai.chat-completions', 1)).toMatchObject({
      supportedProtocols: ['chat-completions', 'responses'],
      generationRuntimeRegistered: false,
    })
    expect(matrix.supportsProtocol('openai.chat-completions', 1, 'responses')).toBe(false)
  })
})
