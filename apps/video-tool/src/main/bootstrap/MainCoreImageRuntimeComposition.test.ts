import { describe, expect, it, vi } from 'vitest'

import { createMainProviderGenerationAdapterRegistry } from './MainProviderGenerationAdapterComposition'
import {
  activateImageProviderRuntimes,
  IMAGE_PROVIDER_RUNTIME_REGISTRATION_KEYS,
} from './MainCoreImageRuntimeComposition'

describe('activateImageProviderRuntimes', () => {
  it('activates every reviewed image adapter for the concrete Chat and Canvas runtimes', () => {
    const registry = createMainProviderGenerationAdapterRegistry()
    const chatRuntime = Object.freeze({
      prepare: vi.fn(),
      execute: vi.fn(),
    })
    const canvasRuntime = Object.freeze({
      start: vi.fn(),
      getNodeView: vi.fn(),
    })

    activateImageProviderRuntimes(registry, 'chat', chatRuntime)
    activateImageProviderRuntimes(registry, 'canvas', canvasRuntime)

    for (const registrationKey of IMAGE_PROVIDER_RUNTIME_REGISTRATION_KEYS) {
      const registration = registry.list().find((candidate) => candidate.runtimeRegistrationKey === registrationKey)
      if (!registration) throw new Error(`Missing image registration ${registrationKey}.`)
      expect(registry.isRuntimeActive(registration.adapterId, 1, 'chat')).toBe(true)
      expect(registry.isRuntimeActive(registration.adapterId, 1, 'canvas')).toBe(true)
    }
  })
})
