/**
 * Dependency-neutral Main runtime contracts. Registry metadata, catalog
 * storage, and concrete adapter registration all depend on these types, so
 * this module must not import any of those layers.
 */
export type MediaKind = 'text' | 'image' | 'video' | 'audio'

export type ExecutionSurface = 'chat' | 'canvas'

export type ProviderRuntimeBindingIdentity = Readonly<{
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
}>

export type ProviderGenerationAdapter = Readonly<{
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  assertRuntimeBinding(binding: ProviderRuntimeBindingIdentity): void
  assertRuntimeActivation(surface: ExecutionSurface, runtime: object): void
}>

export type ProviderGenerationAdapterRegistration = Readonly<{
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  supportedSurfaces: readonly ExecutionSurface[]
  runtimeRegistrationKey: string
  adapter: ProviderGenerationAdapter
}>

export type ProviderGenerationSurfaceRuntime = Readonly<{
  surface: ExecutionSurface
  runtime: object
}>

export type ProtocolSurfaceAvailability =
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'not_applicable' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type ModelSurfaceAvailability = Readonly<{
  chat: ProtocolSurfaceAvailability
  canvas: ProtocolSurfaceAvailability
}>
