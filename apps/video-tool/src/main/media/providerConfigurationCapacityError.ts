import { ProviderConfigurationV5MigrationError } from '@hoodmagic/storage'

/** A parser-owned capacity reason is safe to expose; arbitrary error text is not. */
export const providerConfigurationCapacityErrorCode = (error: unknown):
  'provider_profile_capacity_exceeded' | 'media_model_capacity_exceeded' | undefined =>
  error instanceof ProviderConfigurationV5MigrationError && (
    error.reasonCode === 'provider_profile_capacity_exceeded' || error.reasonCode === 'media_model_capacity_exceeded'
  ) ? error.reasonCode : undefined
