import type { OpenAiLlmProtocol } from '../openAiLlm'
import type { AdapterDefinition } from '../registry/ProviderCapabilityRegistry.types'
import type { ProviderGenerationAdapterRegistry } from './ProviderGenerationAdapterRegistry'
import type {
  ExecutionSurface,
  MediaKind,
  ProtocolSurfaceAvailability,
  ProviderGenerationAdapterRegistration,
} from './ProviderGenerationContracts'

export type { ProtocolSurfaceAvailability } from './ProviderGenerationContracts'

export type ProtocolAvailability = Readonly<{
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  supportedProtocols: readonly OpenAiLlmProtocol[]
  generationRuntimeRegistered: boolean
  surfaces: Readonly<{
    chat: ProtocolSurfaceAvailability
    canvas: ProtocolSurfaceAvailability
  }>
  reasonCodes: readonly string[]
}>

const adapterKey = (adapterId: string, contractVersion: 1): string => `${adapterId}@${contractVersion}`

const requiredSurfaces = (mediaKind: MediaKind): readonly ExecutionSurface[] =>
  mediaKind === 'text' ? ['canvas'] : ['chat', 'canvas']

const supportedProtocolsFor = (adapterId: string, mediaKind: MediaKind): readonly OpenAiLlmProtocol[] =>
  mediaKind !== 'text'
    ? Object.freeze([])
    : adapterId === 'minimax.responses' || adapterId === 'bailian.responses' ? Object.freeze(['responses'] as const)
    : adapterId === 'openai.chat-completions' || adapterId === 'volcengine.ark-chat-completions'
      ? Object.freeze(['chat-completions', 'responses'] as const)
      : Object.freeze(['chat-completions'] as const)

const statusForSurface = (
  mediaKind: MediaKind,
  registration: ProviderGenerationAdapterRegistration | undefined,
  activeForSurface: ProviderGenerationAdapterRegistration | undefined,
  surface: ExecutionSurface,
): ProtocolSurfaceAvailability => {
  if (!requiredSurfaces(mediaKind).includes(surface)) return { state: 'not_applicable' }
  if (!registration) return { state: 'unavailable', reasonCode: 'adapter_runtime_missing' }
  if (!registration.supportedSurfaces.includes(surface)) {
    return { state: 'unavailable', reasonCode: 'adapter_surface_unavailable' }
  }
  if (!activeForSurface) return { state: 'unavailable', reasonCode: 'adapter_runtime_not_initialized' }
  return { state: 'ready' }
}

/**
 * Derives protocol availability from instantiated Main runtime adapters. It is
 * deliberately unable to consume static executor declarations.
 */
export class ProviderProtocolAvailabilityMatrix {
  readonly #definitions = new Map<string, AdapterDefinition>()
  readonly runtimeAdapters: ProviderGenerationAdapterRegistry

  constructor(definitions: readonly AdapterDefinition[], runtimeAdapters: ProviderGenerationAdapterRegistry) {
    const definitionsByKey = new Map(
      definitions.map((definition) => [adapterKey(definition.adapterId, definition.contractVersion), definition]),
    )
    for (const registration of runtimeAdapters.list()) {
      const definition = definitionsByKey.get(adapterKey(registration.adapterId, registration.contractVersion))
      if (!definition) {
        throw new TypeError(`Provider runtime adapter ${registration.adapterId} has no capability definition.`)
      }
      if (definition.mediaKind !== registration.mediaKind) {
        throw new TypeError(`Provider runtime adapter ${registration.adapterId} has an invalid media kind.`)
      }
    }

    for (const definition of definitions) {
      this.#definitions.set(adapterKey(definition.adapterId, definition.contractVersion), definition)
    }
    this.runtimeAdapters = runtimeAdapters
  }

  get(adapterId: string, contractVersion: 1): ProtocolAvailability | undefined {
    const definition = this.#definitions.get(adapterKey(adapterId, contractVersion))
    if (!definition) return undefined
    const registration = this.runtimeAdapters.get(adapterId, contractVersion)
    const activeChatRegistration = this.runtimeAdapters.getActive(adapterId, contractVersion, 'chat')
    const activeCanvasRegistration = this.runtimeAdapters.getActive(adapterId, contractVersion, 'canvas')
    const generationRuntimeRegistered = requiredSurfaces(definition.mediaKind).every((surface) =>
      this.runtimeAdapters.isRuntimeActive(adapterId, contractVersion, surface),
    )
    const reasonCode =
      registration === undefined
        ? 'adapter_runtime_missing'
        : !generationRuntimeRegistered
          ? 'adapter_runtime_not_initialized'
          : undefined
    return Object.freeze({
      adapterId: definition.adapterId,
      contractVersion: definition.contractVersion,
      mediaKind: definition.mediaKind,
      supportedProtocols: supportedProtocolsFor(definition.adapterId, definition.mediaKind),
      generationRuntimeRegistered,
      surfaces: Object.freeze({
        chat: statusForSurface(definition.mediaKind, registration, activeChatRegistration, 'chat'),
        canvas: statusForSurface(definition.mediaKind, registration, activeCanvasRegistration, 'canvas'),
      }),
      reasonCodes: Object.freeze(reasonCode === undefined ? [] : [reasonCode]),
    })
  }

  require(adapterId: string, contractVersion: 1): ProtocolAvailability {
    const availability = this.get(adapterId, contractVersion)
    if (!availability) throw new TypeError('Provider protocol availability is not registered.')
    return availability
  }

  supportsProtocol(adapterId: string, contractVersion: 1, protocol: OpenAiLlmProtocol): boolean {
    const availability = this.get(adapterId, contractVersion)
    return Boolean(availability?.supportedProtocols.includes(protocol) && availability.generationRuntimeRegistered)
  }
}
