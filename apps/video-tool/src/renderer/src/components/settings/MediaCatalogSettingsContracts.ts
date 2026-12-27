import type { InterfaceLanguage } from '@hoodmagic/storage'

import type { ProviderCapabilityManifestPublicDto, VideoToolApi } from '../../../../shared/video'
import type { NotificationCallbacks } from '../../app/NotificationOwnership'

export type MediaCatalogSettingsProps = Readonly<{
  api: VideoToolApi
  language: InterfaceLanguage
  section: 'providers' | 'models'
  onToast(message: string, eventId?: string, kind?: 'info' | 'success'): void
  onError(message: string): void
  captureNotificationOperation?: () => NotificationCallbacks
  onOpenNetworkSettings?(): void
  onSectionChange?(section: 'providers' | 'models'): void
}>

export type ProviderCapabilityManifest = ProviderCapabilityManifestPublicDto
export type ProviderDefinition = ProviderCapabilityManifest['providerDefinitions'][number]
export type ProviderConnectionSlot = ProviderDefinition['connectionSlots'][number]
export type EndpointSchema = ProviderCapabilityManifest['endpointSchemas'][number]
export type CredentialSchema = ProviderCapabilityManifest['credentialSchemas'][number]
export type CapabilitySchema = ProviderCapabilityManifest['capabilitySchemas'][number]
export type AdapterDefinition = ProviderCapabilityManifest['adapters'][number]
export type ModelPreset = ProviderCapabilityManifest['modelPresets'][number]
