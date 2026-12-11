import type {
  ExecutionSurface,
  MediaKind,
  ProviderGenerationAdapter,
  ProviderGenerationAdapterRegistration,
  ProviderGenerationSurfaceRuntime,
  ProviderRuntimeBindingIdentity,
} from './ProviderGenerationContracts'

export type {
  ExecutionSurface,
  ProviderGenerationAdapter,
  ProviderGenerationAdapterRegistration,
  ProviderGenerationSurfaceRuntime,
} from './ProviderGenerationContracts'

const adapterKey = (adapterId: string, contractVersion: 1): string => `${adapterId}@${contractVersion}`

const assertIdentifier = (value: string, label: string): void => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)) {
    throw new TypeError(`${label} is invalid.`)
  }
}

const assertSurfaces = (surfaces: readonly ExecutionSurface[]): void => {
  if (
    surfaces.length === 0 ||
    surfaces.length > 2 ||
    new Set(surfaces).size !== surfaces.length ||
    surfaces.some((surface) => surface !== 'chat' && surface !== 'canvas')
  ) {
    throw new TypeError('Provider generation adapter surfaces are invalid.')
  }
}

/**
 * Main-owned registrations of the adapters that are actually composed into the
 * process. Capability definitions are metadata; this registry is the runtime
 * source of truth used to make a model selectable.
 */
export class ProviderGenerationAdapterRegistry {
  readonly #registrations = new Map<string, ProviderGenerationAdapterRegistration>()
  readonly #activeRuntimes = new Map<string, Map<ExecutionSurface, object>>()

  constructor(registrations: readonly ProviderGenerationAdapterRegistration[] = []) {
    for (const registration of registrations) this.register(registration)
  }

  register(registration: ProviderGenerationAdapterRegistration): void {
    if (!registration || typeof registration !== 'object') {
      throw new TypeError('Provider generation adapter registration is required.')
    }
    assertIdentifier(registration.adapterId, 'Provider generation adapter id')
    assertIdentifier(registration.runtimeRegistrationKey, 'Provider generation runtime registration key')
    assertSurfaces(registration.supportedSurfaces)
    if (
      !registration.adapter ||
      registration.adapter.adapterId !== registration.adapterId ||
      registration.adapter.contractVersion !== registration.contractVersion ||
      registration.adapter.mediaKind !== registration.mediaKind
    ) {
      throw new TypeError('Provider generation adapter registration does not match its runtime adapter.')
    }
    const key = adapterKey(registration.adapterId, registration.contractVersion)
    if (this.#registrations.has(key)) {
      throw new TypeError(`A provider generation adapter is already registered for ${key}.`)
    }
    if (
      [...this.#registrations.values()].some(
        (candidate) => candidate.runtimeRegistrationKey === registration.runtimeRegistrationKey,
      )
    ) {
      throw new TypeError(
        `A provider generation adapter is already registered for ${registration.runtimeRegistrationKey}.`,
      )
    }
    this.#registrations.set(
      key,
      Object.freeze({
        ...registration,
        supportedSurfaces: Object.freeze([...registration.supportedSurfaces]),
      }),
    )
  }

  list(): readonly ProviderGenerationAdapterRegistration[] {
    return Object.freeze(
      [...this.#registrations.values()].sort((left, right) =>
        adapterKey(left.adapterId, left.contractVersion).localeCompare(
          adapterKey(right.adapterId, right.contractVersion),
        ),
      ),
    )
  }

  get(adapterId: string, contractVersion: 1): ProviderGenerationAdapterRegistration | undefined {
    return this.#registrations.get(adapterKey(adapterId, contractVersion))
  }

  /**
   * Runtime composition calls this only after the concrete executor/gateway
   * that owns the adapter's codec, transport, and materialization path has
   * registered successfully. Merely defining a capability never activates it.
   */
  activateRuntime(
    runtimeRegistrationKey: string,
    activation: ProviderGenerationSurfaceRuntime,
  ): ProviderGenerationAdapterRegistration {
    const registration = [...this.#registrations.values()].find(
      (candidate) => candidate.runtimeRegistrationKey === runtimeRegistrationKey,
    )
    if (!registration) {
      throw new TypeError(`Provider generation runtime registration ${runtimeRegistrationKey} is unavailable.`)
    }
    if (!registration.supportedSurfaces.includes(activation.surface)) {
      throw new TypeError(
        `Provider generation runtime ${runtimeRegistrationKey} does not support ${activation.surface}.`,
      )
    }
    if (!activation.runtime || typeof activation.runtime !== 'object') {
      throw new TypeError('A concrete Main runtime instance is required for adapter activation.')
    }
    registration.adapter.assertRuntimeActivation(activation.surface, activation.runtime)
    const key = adapterKey(registration.adapterId, registration.contractVersion)
    const active = this.#activeRuntimes.get(key) ?? new Map<ExecutionSurface, object>()
    const existing = active.get(activation.surface)
    if (existing && existing !== activation.runtime) {
      throw new TypeError(
        `Provider generation runtime ${runtimeRegistrationKey} is already active for ${activation.surface}.`,
      )
    }
    active.set(activation.surface, activation.runtime)
    this.#activeRuntimes.set(key, active)
    return registration
  }

  isRuntimeActive(adapterId: string, contractVersion: 1, surface?: ExecutionSurface): boolean {
    const active = this.#activeRuntimes.get(adapterKey(adapterId, contractVersion))
    return surface === undefined ? Boolean(active?.size) : active?.has(surface) === true
  }

  getActive(
    adapterId: string,
    contractVersion: 1,
    surface?: ExecutionSurface,
  ): ProviderGenerationAdapterRegistration | undefined {
    const registration = this.get(adapterId, contractVersion)
    return registration && this.isRuntimeActive(adapterId, contractVersion, surface) ? registration : undefined
  }

  getActiveRuntime(adapterId: string, contractVersion: 1, surface: ExecutionSurface): object | undefined {
    return this.#activeRuntimes.get(adapterKey(adapterId, contractVersion))?.get(surface)
  }

  activateAllForTest(): void {
    for (const registration of this.#registrations.values()) {
      for (const surface of registration.supportedSurfaces) {
        this.activateRuntime(registration.runtimeRegistrationKey, {
          surface,
          runtime: Object.freeze({ adapterId: registration.adapterId, surface }),
        })
      }
    }
  }

  require(
    adapterId: string,
    contractVersion: 1,
    expectedMediaKind: MediaKind,
    surface: ExecutionSurface,
  ): ProviderGenerationAdapterRegistration {
    const registration = this.getActive(adapterId, contractVersion, surface)
    if (
      !registration ||
      registration.mediaKind !== expectedMediaKind ||
      !registration.supportedSurfaces.includes(surface)
    ) {
      throw Object.assign(new Error('The selected provider runtime adapter is unavailable.'), {
        code: 'model_runtime_unavailable',
      })
    }
    return registration
  }

  assertRuntimeBinding(
    binding: ProviderRuntimeBindingIdentity,
    surface: ExecutionSurface,
  ): ProviderGenerationAdapterRegistration {
    const registration = this.require(binding.adapterId, binding.contractVersion, binding.mediaKind, surface)
    registration.adapter.assertRuntimeBinding(binding)
    return registration
  }
}

export const createRuntimeBindingGenerationAdapter = (
  input: Readonly<{
    adapterId: string
    contractVersion: 1
    mediaKind: MediaKind
    activationRequirements?: Readonly<Partial<Record<ExecutionSurface, readonly string[]>>>
  }>,
): ProviderGenerationAdapter => {
  assertIdentifier(input.adapterId, 'Provider generation adapter id')
  const activationRequirements = Object.freeze(
    Object.fromEntries(
      Object.entries(input.activationRequirements ?? {}).map(([surface, methods]) => [
        surface,
        Object.freeze([...(methods ?? [])]),
      ]),
    ) as Partial<Record<ExecutionSurface, readonly string[]>>,
  )
  return Object.freeze({
    ...input,
    assertRuntimeBinding(binding) {
      if (
        binding.adapterId !== input.adapterId ||
        binding.contractVersion !== input.contractVersion ||
        binding.mediaKind !== input.mediaKind
      ) {
        throw Object.assign(new Error('Provider runtime binding does not match the composed adapter.'), {
          code: 'model_runtime_binding_changed',
        })
      }
    },
    assertRuntimeActivation(surface, runtime) {
      const methods = activationRequirements[surface] ?? []
      if (methods.some((method) => typeof (runtime as Record<string, unknown>)[method] !== 'function')) {
        throw new TypeError(
          `Provider runtime ${input.adapterId} does not expose the required ${surface} execution contract.`,
        )
      }
    },
  })
}
