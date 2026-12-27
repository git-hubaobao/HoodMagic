import { isBailianAudioBaseUrl, isBailianImageBaseUrl, isVolcengineSpeechBaseUrl } from '@hoodmagic/video-core'
import type { ProviderCapabilityRegistry } from '../registry/ProviderCapabilityRegistry'

export type MainOnlyProviderTransportBindingInput = Readonly<{
  adapterId: string
  contractVersion: 1
  endpointSchemaId: string
  endpointConfig: Readonly<Record<string, string | number | boolean>>
  credentialSchemaId: string
  credentials: Readonly<Record<string, string>>
}>

export type MainOnlyResolvedProviderTransport = Readonly<{
  endpoint: string
  headers: Readonly<Record<string, string>>
  endpointResolverId: string
  authenticationStrategyId: string
}>

export type ProviderEndpointResolver = Readonly<{
  id: string
  resolve(endpointConfig: MainOnlyProviderTransportBindingInput['endpointConfig']): URL
}>

export type ProviderAuthenticationStrategy = Readonly<{
  id: string
  credentialSchemaIds: readonly string[]
  compile(credentials: MainOnlyProviderTransportBindingInput['credentials']): Readonly<Record<string, string>>
}>

const assertIdentifier = (value: string, label: string): void => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)) {
    throw new TypeError(`${label} is invalid.`)
  }
}

const requiredBearerCredential = (
  credentials: MainOnlyProviderTransportBindingInput['credentials'],
): Readonly<Record<string, string>> => {
  const apiKey = credentials.apiKey
  if (
    typeof apiKey !== 'string' ||
    !apiKey.trim() ||
    apiKey.trim() !== apiKey ||
    apiKey.length > 16_384 ||
    /[\r\n]/u.test(apiKey)
  ) {
    throw new TypeError('Provider API key is invalid.')
  }
  return Object.freeze({ Authorization: `Bearer ${apiKey}` })
}

const requiredApiKeyCredential = (
  credentials: MainOnlyProviderTransportBindingInput['credentials'],
): Readonly<Record<string, string>> => {
  const apiKey = credentials.apiKey
  if (
    typeof apiKey !== 'string' ||
    !apiKey.trim() ||
    apiKey.trim() !== apiKey ||
    apiKey.length > 16_384 ||
    /[\r\n]/u.test(apiKey)
  ) {
    throw new TypeError('Provider API key is invalid.')
  }
  return Object.freeze({ 'X-Api-Key': apiKey })
}

const customHttpsEndpoint = (endpointConfig: MainOnlyProviderTransportBindingInput['endpointConfig']): URL => {
  const value = endpointConfig.baseUrl
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || value.length > 2_048) {
    throw new TypeError('Custom provider endpoint is invalid.')
  }
  let endpoint: URL
  try {
    endpoint = new URL(value)
  } catch {
    throw new TypeError('Custom provider endpoint is invalid.')
  }
  if (
    endpoint.protocol !== 'https:' ||
    !endpoint.hostname ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new TypeError('Custom provider endpoint is invalid.')
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/u, '') || '/'
  return endpoint
}

const bailianImageEndpoint = (config: MainOnlyProviderTransportBindingInput['endpointConfig']): URL => {
  const endpoint = customHttpsEndpoint(config)
  if (!isBailianImageBaseUrl(endpoint)) {
    throw new TypeError('Bailian image service root is invalid.')
  }
  return endpoint
}

const klingOfficialEndpoint = (config: MainOnlyProviderTransportBindingInput['endpointConfig']): URL => {
  const endpoint = customHttpsEndpoint(config)
  if (endpoint.hostname !== 'api-beijing.klingai.com' || endpoint.port || endpoint.pathname !== '/') {
    throw new TypeError('Kling official service root is invalid.')
  }
  return endpoint
}

const fixedEndpoint =
  (value: string) =>
  (endpointConfig: MainOnlyProviderTransportBindingInput['endpointConfig']): URL => {
    if (Object.keys(endpointConfig).length !== 0) throw new TypeError('Fixed provider endpoint cannot be overridden.')
    return new URL(value)
  }

const regionalVolcengineArkEndpoint = (
  endpointConfig: MainOnlyProviderTransportBindingInput['endpointConfig'],
): URL => {
  if (endpointConfig.region !== 'cn-beijing' || Object.keys(endpointConfig).length !== 1) {
    throw new TypeError('Volcengine Ark region is invalid.')
  }
  return new URL('https://ark.cn-beijing.volces.com')
}

export class ProviderEndpointResolverRegistry {
  readonly #resolvers = new Map<string, ProviderEndpointResolver>()

  constructor(resolvers: readonly ProviderEndpointResolver[]) {
    for (const resolver of resolvers) this.register(resolver)
  }

  register(resolver: ProviderEndpointResolver): void {
    assertIdentifier(resolver.id, 'Provider endpoint resolver id')
    if (typeof resolver.resolve !== 'function' || this.#resolvers.has(resolver.id)) {
      throw new TypeError('Provider endpoint resolver registration is invalid.')
    }
    this.#resolvers.set(resolver.id, Object.freeze({ ...resolver }))
  }

  get(id: string): ProviderEndpointResolver | undefined {
    return this.#resolvers.get(id)
  }

  require(id: string): ProviderEndpointResolver {
    const resolver = this.get(id)
    if (!resolver) throw new TypeError('Provider endpoint resolver is unavailable.')
    return resolver
  }

  list(): readonly ProviderEndpointResolver[] {
    return Object.freeze([...this.#resolvers.values()].sort((left, right) => left.id.localeCompare(right.id)))
  }
}

export class ProviderAuthenticationStrategyRegistry {
  readonly #strategies = new Map<string, ProviderAuthenticationStrategy>()
  readonly #strategyIdByCredentialSchemaId = new Map<string, string>()

  constructor(strategies: readonly ProviderAuthenticationStrategy[]) {
    for (const strategy of strategies) this.register(strategy)
  }

  register(strategy: ProviderAuthenticationStrategy): void {
    assertIdentifier(strategy.id, 'Provider authentication strategy id')
    if (
      typeof strategy.compile !== 'function' ||
      strategy.credentialSchemaIds.length === 0 ||
      this.#strategies.has(strategy.id)
    ) {
      throw new TypeError('Provider authentication strategy registration is invalid.')
    }
    for (const credentialSchemaId of strategy.credentialSchemaIds) {
      assertIdentifier(credentialSchemaId, 'Provider credential schema id')
      if (this.#strategyIdByCredentialSchemaId.has(credentialSchemaId)) {
        throw new TypeError(`Provider credential schema ${credentialSchemaId} already has an authentication strategy.`)
      }
    }
    const frozen = Object.freeze({
      ...strategy,
      credentialSchemaIds: Object.freeze([...strategy.credentialSchemaIds]),
    })
    this.#strategies.set(frozen.id, frozen)
    for (const credentialSchemaId of frozen.credentialSchemaIds) {
      this.#strategyIdByCredentialSchemaId.set(credentialSchemaId, frozen.id)
    }
  }

  get(id: string): ProviderAuthenticationStrategy | undefined {
    return this.#strategies.get(id)
  }

  requireForCredentialSchema(credentialSchemaId: string): ProviderAuthenticationStrategy {
    const id = this.#strategyIdByCredentialSchemaId.get(credentialSchemaId)
    if (!id) throw new TypeError('Provider authentication strategy is unavailable.')
    const strategy = this.#strategies.get(id)
    if (!strategy) throw new TypeError('Provider authentication strategy is unavailable.')
    return strategy
  }

  list(): readonly ProviderAuthenticationStrategy[] {
    return Object.freeze([...this.#strategies.values()].sort((left, right) => left.id.localeCompare(right.id)))
  }
}

/**
 * Resolves endpoint and authorization only in Main. The renderer receives
 * neither this value nor the source endpoint/credential configuration.
 */
export class ProviderTransportBindingResolver {
  constructor(
    private readonly registry: ProviderCapabilityRegistry,
    readonly endpointResolvers: ProviderEndpointResolverRegistry,
    readonly authenticationStrategies: ProviderAuthenticationStrategyRegistry,
  ) {
    this.assertRegistryIntegrity()
  }

  resolve(input: MainOnlyProviderTransportBindingInput): MainOnlyResolvedProviderTransport {
    const adapter = this.registry.adapters.get(input.adapterId, input.contractVersion)
    if (
      !adapter ||
      !adapter.endpointSchemaIds.includes(input.endpointSchemaId) ||
      !adapter.credentialSchemaIds.includes(input.credentialSchemaId)
    ) {
      throw new TypeError('Provider transport binding does not match the adapter contract.')
    }
    const endpointSchema = this.registry.endpointSchemas.get(input.endpointSchemaId)
    if (!endpointSchema) throw new TypeError('Provider endpoint schema is unavailable.')
    const endpointResolver = this.endpointResolvers.require(endpointSchema.resolverId)
    const authenticationStrategy = this.authenticationStrategies.requireForCredentialSchema(input.credentialSchemaId)
    const endpoint = endpointResolver.resolve(input.endpointConfig)
    if (
      !(endpoint instanceof URL) ||
      endpoint.protocol !== 'https:' ||
      !endpoint.hostname ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new TypeError('Resolved provider endpoint is invalid.')
    }
    if (input.adapterId.startsWith('moyu.') || input.adapterId === 'hoodmagic.seedance') {
      throw new TypeError('model_protocol_retired')
    }
    const headers = authenticationStrategy.compile(input.credentials)
    if (
      !headers ||
      typeof headers !== 'object' ||
      Array.isArray(headers) ||
      Object.entries(headers).some(
        ([name, value]) =>
          !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u.test(name) ||
          typeof value !== 'string' ||
          !value.trim() ||
          /[\r\n]/u.test(value),
      )
    ) {
      throw new TypeError('Resolved provider authentication headers are invalid.')
    }
    return Object.freeze({
      endpoint: endpoint.toString(),
      headers: Object.freeze({ ...headers }),
      endpointResolverId: endpointResolver.id,
      authenticationStrategyId: authenticationStrategy.id,
    })
  }

  private assertRegistryIntegrity(): void {
    for (const schema of this.registry.endpointSchemas.list()) {
      this.endpointResolvers.require(schema.resolverId)
    }
    for (const schema of this.registry.credentialSchemas.list()) {
      this.authenticationStrategies.requireForCredentialSchema(schema.id)
    }
    for (const adapter of this.registry.adapters.list()) {
      for (const endpointSchemaId of adapter.endpointSchemaIds) {
        const endpointSchema = this.registry.endpointSchemas.get(endpointSchemaId)
        if (!endpointSchema) throw new TypeError('Provider endpoint schema is unavailable.')
        this.endpointResolvers.require(endpointSchema.resolverId)
      }
      for (const credentialSchemaId of adapter.credentialSchemaIds) {
        this.authenticationStrategies.requireForCredentialSchema(credentialSchemaId)
      }
    }
  }
}

export const createBuiltInProviderTransportBindingResolver = (
  registry: ProviderCapabilityRegistry,
): ProviderTransportBindingResolver =>
  new ProviderTransportBindingResolver(
    registry,
    new ProviderEndpointResolverRegistry([
      { id: 'resolver.bailian-hosted-speech.custom-base-url.v1', resolve: (config) => {
        const endpoint = customHttpsEndpoint(config)
        if (endpoint.hostname !== 'dashscope.aliyuncs.com' || endpoint.port || endpoint.pathname !== '/')
          throw new TypeError('Hosted speech requires the Bailian China main-account root.')
        return endpoint
      } },
      { id: 'resolver.kling.custom-base-url.v1', resolve: klingOfficialEndpoint },
      { id: 'resolver.bailian-image.custom-base-url.v1', resolve: bailianImageEndpoint },
      { id: 'resolver.bailian-wan.custom-base-url.v1', resolve: customHttpsEndpoint },
      { id: 'resolver.bailian-audio.custom-base-url.v1', resolve: (config) => {
        const endpoint = customHttpsEndpoint(config)
        if (!isBailianAudioBaseUrl(endpoint)) throw new TypeError('Bailian audio service root is invalid.')
        return endpoint
      } },
      { id: 'resolver.volcengine-seed-tts-url.custom-base-url.v1', resolve: (config) => {
        const endpoint = customHttpsEndpoint(config)
        if (!isVolcengineSpeechBaseUrl(endpoint)) throw new TypeError('Volcengine TTS service root is invalid.')
        return endpoint
      } },
      { id: 'resolver.google-gemini.custom-base-url.v1', resolve: customHttpsEndpoint },
      {
        id: 'resolver.openai-compatible.custom-base-url.v1',
        resolve: customHttpsEndpoint,
      },
      {
        id: 'resolver.volcengine-ark.region.v1',
        resolve: regionalVolcengineArkEndpoint,
      },
      {
        id: 'resolver.minimax-h3.custom-base-url.v1',
        resolve: customHttpsEndpoint,
      },
      {
        id: 'resolver.volcengine-seed-audio.fixed-official.v1',
        resolve: fixedEndpoint('https://openspeech.bytedance.com'),
      },
      {
        id: 'resolver.volcengine-seedance-url.custom-base-url.v1',
        resolve: customHttpsEndpoint,
      },
      {
        id: 'resolver.volcengine-seed-audio-url.custom-base-url.v1',
        resolve: customHttpsEndpoint,
      },
    ]),
    new ProviderAuthenticationStrategyRegistry([
      {
        id: 'auth.google-api-key.v1', credentialSchemaIds: ['credential.google-api-key.v1'],
        compile: (credentials) => ({ 'x-goog-api-key': requiredApiKeyCredential(credentials)['X-Api-Key']! }),
      },
      {
        id: 'auth.bearer.v1',
        credentialSchemaIds: [
          'credential.openai-bearer.v1',
          'credential.volcengine-ark.v1',
          'credential.minimax-bearer.v1',
        ],
        compile: requiredBearerCredential,
      },
      {
        id: 'auth.x-api-key.v1',
        credentialSchemaIds: ['credential.volcengine-seed-audio.v1'],
        compile: requiredApiKeyCredential,
      },
    ]),
  )
